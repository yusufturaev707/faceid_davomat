"""Tashqi API'dan (CEFR/MS/MS-PEDU/IIV/OTM-DTM) studentlarni stream pattern bilan yuklash.

Asosiy printsiplar:
- Sahifalar yuklanishi BILAN birga DB'ga yoziladi (xotirada to'planmaydi).
- `bulk_insert_mappings` orqali Student va StudentPsData ko'p qatorni 1 ta
  INSERT bilan kiritadi → 100k qator uchun 200k round-trip o'rniga ~400 ta.
- Progress Redis'ga yoziladi — frontend polling qiladi.
- Celery task (`app.tasks.student_loader_task`) ichidan chaqiriladi.
"""

import base64
import json
import logging
from dataclasses import dataclass
from datetime import date, datetime
import httpx
import redis
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.models.gender import Gender
from app.models.region import Region
from app.models.student import Student
from app.models.student_blacklist import StudentBlacklist
from app.models.student_ps_data import StudentPsData
from app.models.test_session import TestSession
from app.models.test_session_smena import TestSessionSmena
from app.models.zone import Zone

logger = logging.getLogger(__name__)

# Test.key → URL qaysi Settings maydonidan olinadi. "ms-peducation" — MS bilan
# bir xil API (javob, sahifalash, maydonlar), faqat URL'da national-face o'rniga
# peducation-face; shuning uchun parser va fetch sozlamalari MS'niki.
_API_SETTINGS: dict[str, str] = {
    "cefr": "API_CEFR",
    "ms": "API_MS",
    "ms-peducation": "API_MS_PEDU",
    "iiv": "API_IIV",
    "otm-dtm": "API_OTM_STUDENTS",
}

_SUPPORTED_KEYS = set(_API_SETTINGS)

# Bitta DB commit ichidagi qator soni. 500-1000 oraliq optimal — kattaroq qiymat
# tranzaksiyani uzaytiradi va lock'larni ushlab turadi.
INSERT_BATCH_SIZE = 500

# Bitta sahifa uchun HTTP timeout — 100k og'ir rasmli sahifalar uchun 30s kam.
HTTP_TIMEOUT = 120.0

# Redis progress kalit. Sessiya-daraja: "...:{id}". Kun-daraja: "...:{id}:{day}".
# Kun bo'yicha parallel yuklashda har kun o'z kalitiga yozadi; UI uchun
# sessiya progressi shu kun-kalitlaridan jamlanadi (get_student_load_progress).
_PROGRESS_KEY = "student_load_progress:{session_id}"
_DAY_PROGRESS_KEY = "student_load_progress:{session_id}:{day}"
_PROGRESS_TTL = 21600  # 6 soat — uzoq (700k) yuklash davomida TTL tugamasin

# Kun muvaffaqiyatli yuklanganini belgilovchi marker (resumable qayta yuklash
# shu kunlarni o'tkazib yuboradi).
_DAY_DONE_KEY = "student_load_done:{session_id}:{day}"
_DAY_DONE_TTL = 21600

# Bekor qilish flagi — endpoint yozadi, loader har sahifada tekshiradi.
_CANCEL_KEY = "student_load_cancel:{session_id}"
_CANCEL_TTL = 21600

# UI'da (alert) ko'rsatiladigan insert bo'lmagan studentlar ro'yxatining
# maksimal hajmi — Redis payload cheksiz o'smasligi uchun cheklov.
_FAILED_ITEMS_MAX = 500

# UI'da ko'rsatiladigan o'tkazib yuborilgan (skip) studentlar ro'yxati cheklovi.
_SKIPPED_ITEMS_MAX = 500


class StudentLoadError(Exception):
    def __init__(self, message: str):
        self.message = message
        super().__init__(message)


class StudentLoadCancelled(StudentLoadError):
    """Foydalanuvchi yuklashni bekor qildi — xato emas, boshqariladigan to'xtash."""


# ─── Redis progress ──────────────────────────────────────────────────


def _get_redis() -> redis.Redis | None:
    try:
        return redis.Redis.from_url(settings.REDIS_URL, decode_responses=True)
    except Exception:
        logger.warning("Redis ulanish xatosi")
        return None


def _set_progress(
    r: redis.Redis | None,
    session_id: int,
    *,
    current: int,
    total: int,
    pages_done: int,
    pages_total: int,
    skipped: int,
    status: str,
    message: str = "",
    failed_items: list[dict] | None = None,
    skipped_items: list[dict] | None = None,
    day: str | None = None,
) -> None:
    """Progressni Redis'ga yozish.

    `day` berilsa — kun-daraja kalitiga (`...:{id}:{day}`) yoziladi, aks holda
    sessiya-daraja kalitiga. UI kun-kalitlarini jamlab ko'rsatadi.

    Percent = (current+skipped)/total — har bir API-record tomondan-tomonga
    yo bog'langan, yo skip qilingan bo'lganligi uchun bu eng aniq foiz.
    Total noma'lum bo'lsa pages_done/pages_total fallback. Hech qanday
    holatda 100%'dan oshmaydi (cumulative counterlar bois sakramaydi ham).

    `failed_items` — DB'ga insert bo'lmagan studentlar (imie + sabab).
    `skipped_items` — parsing/smena/dublikat bois o'tkazib yuborilganlar
    (imie + sabab). UI ikkalasini alohida panellar sifatida ko'rsatadi.
    """
    if r is None:
        return
    try:
        key = (
            _DAY_PROGRESS_KEY.format(session_id=session_id, day=day)
            if day
            else _PROGRESS_KEY.format(session_id=session_id)
        )
        if total > 0:
            percent = round((current + skipped) / total * 100, 1)
        elif pages_total > 0:
            percent = round(pages_done / pages_total * 100, 1)
        else:
            percent = 0
        percent = min(percent, 100.0)
        data = {
            "current": current,
            "total": total,
            "pages_done": pages_done,
            "pages_total": pages_total,
            "skipped": skipped,
            "status": status,
            "message": message,
            "percent": percent,
        }
        if failed_items is not None:
            data["failed_items"] = failed_items
        if skipped_items is not None:
            data["skipped_items"] = skipped_items
        r.set(key, json.dumps(data), ex=_PROGRESS_TTL)
    except redis.ConnectionError:
        pass


def get_student_load_progress(session_id: int) -> dict | None:
    """Sessiya progressi. Kun-daraja kalitlari bo'lsa — ularni jamlab qaytaradi
    (kun bo'yicha parallel yuklash); aks holda sessiya-daraja kalitini."""
    r = _get_redis()
    if r is None:
        return None
    try:
        day_pattern = f"student_load_progress:{session_id}:*"
        day_keys = r.keys(day_pattern)
        if day_keys:
            return _aggregate_day_progress(r, day_keys)
        key = _PROGRESS_KEY.format(session_id=session_id)
        data = r.get(key)
        if data:
            return json.loads(data)
    except redis.ConnectionError:
        logger.warning("Redis ulanish xatosi — progress olinmadi")
    return None


def _aggregate_day_progress(r: redis.Redis, day_keys: list) -> dict:
    """Kun-daraja progress kalitlarini bitta sessiya ko'rinishiga jamlaydi.

    Status birlashtirish: birorta "processing" bo'lsa — processing; birorta
    "error" — error (qisman); hammasi "completed" — completed; "cancelled" bor
    bo'lsa — cancelled. Percent = (current+skipped)/total.
    """
    days = []
    for k in day_keys:
        raw = r.get(k)
        if raw:
            try:
                days.append(json.loads(raw))
            except ValueError:
                pass
    if not days:
        return {
            "current": 0, "total": 0, "pages_done": 0, "pages_total": 0,
            "skipped": 0, "percent": 0, "status": "idle", "message": "",
        }

    agg = {k: 0 for k in ("current", "total", "pages_done", "pages_total", "skipped")}
    failed_items: list[dict] = []
    skipped_items: list[dict] = []
    statuses = []
    done_days = 0
    for d in days:
        for k in agg:
            agg[k] += int(d.get(k, 0) or 0)
        statuses.append(d.get("status", ""))
        if d.get("status") == "completed":
            done_days += 1
        failed_items.extend(d.get("failed_items", []) or [])
        skipped_items.extend(d.get("skipped_items", []) or [])

    # Ustuvorlik: birorta kun hali ishlayotgan bo'lsa — "processing" (cancel/error
    # bo'lsa ham polling to'xtamasin, barcha kunlar tugaguncha kutamiz).
    if "processing" in statuses or "queued" in statuses:
        status = "processing"
    elif "cancelled" in statuses:
        status = "cancelled"
    elif "error" in statuses:
        status = "error"
    elif all(s == "completed" for s in statuses):
        status = "completed"
    else:
        status = "processing"

    total = agg["total"]
    if total > 0:
        percent = min(round((agg["current"] + agg["skipped"]) / total * 100, 1), 100.0)
    elif agg["pages_total"] > 0:
        percent = min(round(agg["pages_done"] / agg["pages_total"] * 100, 1), 100.0)
    else:
        percent = 0

    msg = f"{done_days}/{len(days)} kun · {agg['current']} talaba yuklandi"
    if agg["skipped"]:
        msg += f" · {agg['skipped']} o'tkazildi"

    return {
        "current": agg["current"],
        "total": total,
        "pages_done": agg["pages_done"],
        "pages_total": agg["pages_total"],
        "skipped": agg["skipped"],
        "status": status,
        "message": msg,
        "percent": percent,
        "failed_items": failed_items[:_FAILED_ITEMS_MAX],
        "skipped_items": skipped_items[:_FAILED_ITEMS_MAX],
    }


def _day_done_key(session_id: int, day: str) -> str:
    return _DAY_DONE_KEY.format(session_id=session_id, day=day)


def mark_day_done(session_id: int, day: str) -> None:
    """Kun muvaffaqiyatli yuklanganini belgilash (resumable qayta yuklash uchun)."""
    r = _get_redis()
    if r is None:
        return
    try:
        r.set(_day_done_key(session_id, day), "1", ex=_DAY_DONE_TTL)
    except redis.ConnectionError:
        pass


def is_day_done(session_id: int, day: str) -> bool:
    r = _get_redis()
    if r is None:
        return False
    try:
        return bool(r.get(_day_done_key(session_id, day)))
    except redis.ConnectionError:
        return False


def clear_session_load_keys(session_id: int) -> None:
    """Sessiya bo'yicha barcha yuklash kalitlarini (progress/done/cancel) tozalash.
    Yangi to'liq yuklash boshlashdan oldin chaqiriladi."""
    r = _get_redis()
    if r is None:
        return
    try:
        patterns = [
            f"student_load_progress:{session_id}",
            f"student_load_progress:{session_id}:*",
            f"student_load_done:{session_id}:*",
        ]
        to_del = []
        for p in patterns:
            if p.endswith("*"):
                to_del.extend(r.keys(p))
            else:
                to_del.append(p)
        if to_del:
            r.delete(*to_del)
    except redis.ConnectionError:
        pass


def mark_progress_queued(
    session_id: int, message: str = "Navbatda — ishga tushmoqda..."
) -> None:
    """Yuklash navbatga qo'yilganda darhol "processing" progress yozish.

    Endpoint task'ni `.delay()` qilgach chaqiradi — worker task'ni olgunicha
    frontend "idle" emas, "processing" ko'radi (cheksiz spinner oldini oladi).
    """
    _set_progress(
        _get_redis(), session_id,
        current=0, total=0, pages_done=0, pages_total=0,
        skipped=0, status="processing", message=message,
    )


def mark_progress_error(session_id: int, message: str) -> None:
    """Yuklash xatosini Redis'ga "error" sifatida yozish.

    Loader o'zining ichki try/except'idan OLDIN xato bersa (masalan API
    sozlanmagan, zona/smena yo'q), progress umuman yozilmay qolardi va frontend
    "idle"da abadiy aylanardi. Task except handlerlari shu funksiyani chaqiradi —
    natija (xato sababi) foydalanuvchiga ko'rsatiladi.
    """
    _set_progress(
        _get_redis(), session_id,
        current=0, total=0, pages_done=0, pages_total=0,
        skipped=0, status="error", message=message,
    )


# ─── Bekor qilish (cancel) ──────────────────────────────────────────


def request_student_load_cancel(session_id: int) -> bool:
    """Yuklashni bekor qilish so'rovini Redis'ga yozish.

    Endpoint chaqiradi. Loader har sahifa chegarasida flag'ni tekshirib,
    o'zi toza to'xtaydi (state rollback + yarim yuklanganlarni tozalash
    task handler'da bajariladi).

    Returns:
        True — flag yozildi; False — Redis mavjud emas.
    """
    r = _get_redis()
    if r is None:
        return False
    try:
        r.set(_CANCEL_KEY.format(session_id=session_id), "1", ex=_CANCEL_TTL)
        return True
    except redis.ConnectionError:
        return False


def _clear_cancel_flag(r: redis.Redis | None, session_id: int) -> None:
    """Eski (stale) cancel flag'ni o'chirish — har yuklash boshida chaqiriladi."""
    if r is None:
        return
    try:
        r.delete(_CANCEL_KEY.format(session_id=session_id))
    except redis.ConnectionError:
        pass


def _check_cancelled(r: redis.Redis | None, session_id: int) -> None:
    """Cancel flag qo'yilgan bo'lsa StudentLoadCancelled ko'taradi."""
    if r is None:
        return
    try:
        if r.get(_CANCEL_KEY.format(session_id=session_id)):
            raise StudentLoadCancelled("Yuklash foydalanuvchi tomonidan bekor qilindi")
    except redis.ConnectionError:
        pass


def mark_progress_cancelled(session_id: int, message: str) -> None:
    """Bekor qilish yakunini Redis'ga "cancelled" sifatida yozish (task chaqiradi)."""
    _set_progress(
        _get_redis(), session_id,
        current=0, total=0, pages_done=0, pages_total=0,
        skipped=0, status="cancelled", message=message,
    )


# ─── Yordamchi parserlar ────────────────────────────────────────────


def _b64_to_bytes(val) -> bytes | None:
    """base64 string (yoki data URI) → bytes. Xato bo'lsa None."""
    if not val:
        return None
    if isinstance(val, (bytes, bytearray)):
        return bytes(val)
    if not isinstance(val, str):
        return None
    try:
        if "," in val and val.index(",") < 80:
            val = val.split(",", 1)[1]
        return base64.b64decode(val)
    except Exception:
        return None


def _safe_int(val) -> int | None:
    """Qiymatni butun songa keltirish (bool'ni rad etadi), bo'lmasa None."""
    if isinstance(val, bool):
        return None
    if isinstance(val, int):
        return val
    if isinstance(val, float):
        return int(val)
    if isinstance(val, str):
        s = val.strip()
        if s.lstrip("-").isdigit():
            return int(s)
    return None


def _clean_imei(val) -> str | None:
    """JShShIR (PINFL) ni tozalash: bo'sh/None → None.

    `str(None)` → "None" bo'lib bazaga yozilmasligi va bo'shliqli qiymat
    dublikat kalitini buzmasligi uchun.
    """
    if val is None or isinstance(val, bool):
        return None
    s = str(val).strip()[:14]
    return s or None


def _clean_s_code(val) -> int:
    """Tashqi platformadagi nomzod ID si → `s_code`; yo'q/yaroqsiz bo'lsa 0.

    Manbada `null`, bo'sh satr yoki son bo'lmagan qiymat kelsa `int()`
    butun sahifani (va kunni) yiqitardi.
    """
    n = _safe_int(val)
    return n if n and n > 0 else 0


def _dedup_key(student_data: dict, day: str) -> tuple[int, str, str] | None:
    """Dublikat kaliti — (`s_code`, JShShIR) juftligi + imtihon kuni.

    `s_code` — manbadagi task_id (IIV: request_id, OTM: id), manbada takrorsiz.
    Juftlik boshqa kunda kelsa — dublikat emas, ikkalasi ham yoziladi.
    `s_code` 0 yoki JShShIR yo'q bo'lsa dublikatga tekshirilmaydi (None).
    """
    s_code = student_data.get("s_code")
    imei = student_data.get("imei")
    if s_code and imei:
        return (s_code, imei, day)
    return None


def _raw_pinfl(raw: dict) -> str:
    """Xom API item'idan JSHSHIR/PINFLni topish (turli API'lar uchun universal).

    Kalitlar API'ga qarab: `imie` (OTM-DTM/CEFR), `pinfl` (IIV), `imei`.
    Skip qilingan studentni log'da identifikatsiya qilish uchun ishlatiladi.
    """
    for key in ("imie", "pinfl", "imei"):
        val = raw.get(key)
        if val:
            return str(val)[:14]
    return "-"


def _build_region_zone_map(db: Session) -> dict[int, int]:
    """Region.number → Region ichidagi birinchi aktiv Zone.id mapping.

    Faqat AKTIV region va AKTIV zonalar. Nofaol (`Region.is_active=False`)
    regionlar bu xaritaga tushmaydi — natijada ularning studentlari yuklashda
    hech bir zonaga bog'lanmaydi va o'tkazib yuboriladi.

    Bitta query — N+1'ni oldini oladi.
    """
    rows = db.execute(
        select(Region.number, Zone.id, Zone.region_id)
        .join(Zone, Zone.region_id == Region.id)
        .where(Zone.is_active.is_(True), Region.is_active.is_(True))
        .order_by(Region.number, Zone.id)
    ).all()
    zone_map: dict[int, int] = {}
    for region_number, zone_id, _ in rows:
        # Birinchi (eng kichik id) zonani saqlaymiz
        if region_number not in zone_map:
            zone_map[region_number] = zone_id
    return zone_map


def _build_building_zone_map(db: Session) -> dict[tuple[int, int], int]:
    """(Region.number, Zone.building_id) → Zone.id mapping.

    Tashqi API'dagi student ikki maydon bilan bog'lanadi: `region_number` =
    `Region.number` va `zone_id` = `Zone.building_id`. Bino faqat O'Z REGIONI
    ichida qidiriladi — bazada bir xil `building_id`ga ega eski/dublikat
    zonalar (boshqa regionlarda) mavjud bo'lganda ularga adashib ulanish
    oldini oladi. Bir region ichida ham dublikat bo'lsa: aktiv zona ustuvor,
    keyin eng kichik id — tanlov deterministik.

    Faqat AKTIV regionlar hisobga olinadi — nofaol (`Region.is_active=False`)
    region binolari xaritaga tushmaydi, natijada ularning studentlari
    yuklanmaydi (fallback ham ishlamaydi, chunki region_zone_map ham nofaol
    regionni chiqarib tashlagan).
    """
    rows = db.execute(
        select(Region.number, Zone.building_id, Zone.id)
        .join(Region, Region.id == Zone.region_id)
        .where(Zone.building_id.isnot(None), Region.is_active.is_(True))
        .order_by(Zone.is_active.desc(), Zone.id)
    ).all()
    result: dict[tuple[int, int], int] = {}
    for region_number, building_id, zone_id in rows:
        key = (int(region_number), int(building_id))
        if key not in result:
            result[key] = int(zone_id)
    return result


def _build_smena_map(db: Session, session_id: int) -> dict[tuple[int, str], int]:
    """(smena.number, day_str) → TestSessionSmena.id mapping."""
    smenas = (
        db.execute(
            select(TestSessionSmena).where(
                TestSessionSmena.test_session_id == session_id
            )
        )
        .scalars()
        .all()
    )
    result: dict[tuple[int, str], int] = {}
    for sm in smenas:
        if sm.smena:
            result[(sm.smena.number, str(sm.day))] = sm.id
    return result


# ─── Tashqi API parserlar ───────────────────────────────────────────


def _parse_cefr(
    item: dict, zone_map: dict[int, int], building_map: dict[tuple[int, int], int]
) -> tuple[dict, dict] | None:
    region_number = item.get("dtm_id", 0)
    zone_id = zone_map.get(region_number)
    if not zone_id:
        return None

    e_date_str = item.get("e_date", "")
    try:
        e_date = datetime.strptime(e_date_str, "%Y-%m-%d").date()
    except (ValueError, TypeError):
        e_date = date.today()

    student = {
        "zone_id": zone_id,
        "last_name": str(item.get("lname", "")).strip().upper(),
        "first_name": str(item.get("fname", "")).strip().upper(),
        "middle_name": str(item.get("mname", "")).strip().upper() or None,
        "imei": _clean_imei(item.get("imie")),
        "gr_n": int(item.get("group", 0)),
        "sp_n": 0,
        "s_code": _clean_s_code(item.get("task_id")),
        "e_date": e_date,
        "subject_id": 1,
        "subject_name": "CEFR",
        "lang_id": item.get("lang_id", 1),
        "level_id": item.get("level_id", 8),
        "_smena_number": int(item.get("smen", 1)),
        "_day": e_date_str,
    }
    ps_data = {
        "ps_ser": str(item.get("psser", "")).strip().upper(),
        "ps_num": str(item.get("psnum", "")).strip(),
        "phone": str(item.get("phone", ""))[:13] or None,
        "ps_img": _b64_to_bytes(item.get("data")),
    }
    return student, ps_data


def _parse_ms(
    item: dict, zone_map: dict[int, int], building_map: dict[tuple[int, int], int]
) -> tuple[dict, dict] | None:
    region_number = item.get("test_region_id", 0)
    zone_id = zone_map.get(region_number)
    if not zone_id:
        return None

    day_str = item.get("test_day", "")
    try:
        e_date = datetime.strptime(day_str, "%Y-%m-%d").date()
    except (ValueError, TypeError):
        e_date = date.today()

    student = {
        "zone_id": zone_id,
        "last_name": str(item.get("lname", "")).strip().upper(),
        "first_name": str(item.get("fname", "")).strip().upper(),
        "middle_name": str(item.get("mname", "")).strip().upper() or None,
        "imei": _clean_imei(item.get("imie")),
        "gr_n": int(item.get("group_number", 0)),
        "sp_n": int(item.get("seat", 0)),
        "s_code": _clean_s_code(item.get("task_id")),
        "e_date": e_date,
        "subject_id": int(item.get("exam_id", 0)),
        "subject_name": item.get("exam_name"),
        "lang_id": 0,
        "level_id": 0,
        "_smena_number": int(item.get("number_sm", 1)),
        "_day": day_str,
    }
    ps_data = {
        "ps_ser": str(item.get("psser", "")).strip().upper(),
        "ps_num": str(item.get("psnum", "")).strip(),
        "phone": None,
        "ps_img": _b64_to_bytes(item.get("image_base64")),
    }
    return student, ps_data


def _parse_iiv(
    item: dict, zone_map: dict[int, int], building_map: dict[tuple[int, int], int]
) -> tuple[dict, dict] | None:
    region_number = item.get("dtm_id", 0)
    zone_id = zone_map.get(region_number)
    if not zone_id:
        return None

    day_str = item.get("test_date", "")
    try:
        e_date = datetime.strptime(day_str, "%Y-%m-%d").date()
    except (ValueError, TypeError):
        e_date = date.today()

    student = {
        "zone_id": zone_id,
        "last_name": str(item.get("last_name", "")).strip().upper(),
        "first_name": str(item.get("first_name", "")).strip().upper(),
        "middle_name": str(item.get("parent_name", "")).strip().upper() or None,
        "imei": _clean_imei(item.get("pinfl")),
        "gr_n": int(item.get("group_number", 0)),
        "sp_n": int(item.get("seat_number", 0)),
        "s_code": _clean_s_code(item.get("request_id")),
        "e_date": e_date,
        "subject_id": int(item.get("department_id", 0)),
        "subject_name": str(item.get("department_name", "")) or None,
        "lang_id": 0,
        "level_id": 0,
        "_smena_number": int(item.get("sm_number", 1)),
        "_day": day_str,
    }
    ps_data = {
        "ps_ser": str(item.get("passport_series", "")).strip().upper(),
        "ps_num": str(item.get("passport_number", "")).strip(),
        "phone": None,
        "ps_img": _b64_to_bytes(item.get("person_image")),
    }
    return student, ps_data


def _parse_otm_dtm(
    item: dict, zone_map: dict[int, int], building_map: dict[tuple[int, int], int]
) -> tuple[dict, dict] | None:
    """OTM-DTM tashqi API item'ini Student/StudentPsData dict'lariga aylantiradi.

    Struktura::

        {id, ps_ser, ps_num, imei, last_name, first_name, middle_name, e_date,
         smen, region_number, zone_id, gr_n, sp_n, phone, gender, ps_img}

    Bino (zona) aniqlash — ikki bosqichli moslik:
    - Avval `region_number` = Region.number bo'yicha region aniqlanadi, keyin
      `zone_id` = Zone.building_id SHU REGION ichida qidiriladi. Region
      chegarasi majburiy — boshqa regiondagi bir xil building_id'li (eski/
      dublikat) zonaga ulanish mumkin emas.
    - Region ichida mos bino topilmasa `region_number` orqali region ichidagi
      birinchi aktiv zonaga fallback qilinadi (ma'lumot yo'qolib ketmasligi
      uchun).
    - `gender` (1=erkak, 2=ayol) to'g'ridan-to'g'ri ishlatiladi; bo'lmasa
      IMEI 1-raqamiga qarab aniqlanadi (processing bosqichida).
    """
    region_number = _safe_int(item.get("region_number")) or 0

    # 1) Aniq bino: (region_number, zone_id == Zone.building_id) juftligi.
    building_ext_id = _safe_int(item.get("zone_id"))
    zone_id = (
        building_map.get((region_number, building_ext_id))
        if building_ext_id
        else None
    )

    # 2) Fallback: region ichidagi birinchi aktiv zona.
    if not zone_id:
        zone_id = zone_map.get(region_number)

    if not zone_id:
        return None

    e_date_str = str(item.get("e_date", "") or "")
    try:
        e_date = datetime.strptime(e_date_str, "%Y-%m-%d").date()
    except (ValueError, TypeError):
        e_date = date.today()
        e_date_str = e_date.isoformat()

    try:
        g = int(item.get("gender"))
    except (TypeError, ValueError):
        g = 0
    gender_key = g if g in (1, 2) else None

    student = {
        "zone_id": zone_id,
        "last_name": str(item.get("last_name", "")).strip().upper(),
        "first_name": str(item.get("first_name", "")).strip().upper(),
        "middle_name": str(item.get("middle_name", "")).strip().upper() or None,
        "imei": _clean_imei(item.get("imie")),
        "gr_n": int(item.get("gr_n", 0) or 0),
        "sp_n": int(item.get("sp_n", 0) or 0),
        "s_code": _clean_s_code(item.get("id")),
        "e_date": e_date,
        "subject_id": 0,
        "subject_name": "OTM-DTM",
        "lang_id": 0,
        "level_id": 0,
        "_smena_number": int(item.get("smen", 1) or 1),
        "_day": e_date_str,
        "_gender_key": gender_key,
    }
    ps_data = {
        "ps_ser": str(item.get("ps_ser", "")).strip().upper(),
        "ps_num": str(item.get("ps_num", "")).strip(),
        "phone": str(item.get("phone", "") or "")[:13] or None,
        "ps_img": _b64_to_bytes(item.get("ps_img")),
    }
    return student, ps_data


_PARSERS = {
    "cefr": _parse_cefr,
    "ms": _parse_ms,
    "ms-peducation": _parse_ms,
    "iiv": _parse_iiv,
    "otm-dtm": _parse_otm_dtm,
}


# ─── HTTP stream (sahifalarni generator orqali oqim) ─────────────────


_TOTAL_COUNT_CANDIDATE_KEYS = ("totalCount", "total_count", "total", "count")


def _extract_total_count(source: dict) -> int:
    """Tashqi API javobidan totalCount-ga teng kalitni topish.

    CEFR/MS: `_meta.totalCount`. IIV: `count` yoki `total_count`.
    """
    for k in _TOTAL_COUNT_CANDIDATE_KEYS:
        if k in source:
            try:
                return int(source[k])
            except (TypeError, ValueError):
                continue
    return 0


def _parse_response_body(
    body: dict,
    *,
    items_key: str,
    data_wrapper: bool,
    total_pages_key: str,
) -> tuple[list[dict], int, int]:
    """API javobidan items, total_pages, total_count'ni ajratish.

    Returns: (items, total_pages, total_count)
    """
    if data_wrapper:
        # OTM konvert semantikasi: status=1 — success, status=0 — xatolik
        # sababi "message" maydonida keladi.
        if "status" in body and _safe_int(body.get("status")) != 1:
            raise StudentLoadError(
                f"Tashqi API xatolik qaytardi: "
                f"{body.get('message') or 'sabab ko‘rsatilmagan'}"
            )
        data = body.get("data", {})
        items = data.get(items_key, [])
        meta = data.get("_meta", {})
        total_pages = meta.get(total_pages_key, 1)
        total_count = _extract_total_count(meta)
    else:
        items = body.get(items_key, [])
        total_pages = body.get(total_pages_key, 1)
        total_count = _extract_total_count(body)
    return items, int(total_pages or 1), int(total_count or 0)


def _fetch_page(
    client: httpx.Client,
    url_template: str,
    date_str: str,
    page: int,
    headers: dict[str, str] | None,
    *,
    items_key: str,
    data_wrapper: bool,
    total_pages_key: str,
) -> tuple[list[dict], int, int]:
    """Bitta sahifani fetch qilish va ajratish.

    Returns: (items, total_pages, total_count)
    """
    url = url_template.format(date_str, page)
    logger.info("Fetching: %s", url)
    resp = client.get(url, headers=headers or {})
    resp.raise_for_status()
    body = resp.json()
    return _parse_response_body(
        body,
        items_key=items_key,
        data_wrapper=data_wrapper,
        total_pages_key=total_pages_key,
    )


# ─── Asosiy yuklash funktsiyasi ──────────────────────────────────────


@dataclass
class _LoadContext:
    """Yuklash uchun umumiy kontekst — bir marta quriladi, barcha kunlar ishlatadi."""
    test_key: str
    url_template: str
    headers: dict
    zone_map: dict
    building_map: dict
    smena_map: dict
    parser: object
    fetch_kwargs: dict
    gender_default_id: int | None
    gender_male_id: int | None
    gender_female_id: int | None
    blacklist_imeis: set
    smena_days: list  # sorted


def _build_load_context(db: Session, session: TestSession) -> _LoadContext:
    """Sessiya uchun yuklash kontekstini (maps, parser, gender, blacklist) quradi."""
    test_key = session.test.key.lower() if session.test else ""
    if test_key not in _SUPPORTED_KEYS:
        raise StudentLoadError(
            f"Test key '{test_key}' uchun API mavjud emas. "
            f"Faqat {', '.join(sorted(_SUPPORTED_KEYS))} qo'llab-quvvatlanadi"
        )

    env_name = _API_SETTINGS[test_key]
    url_template = getattr(settings, env_name, "")
    if not url_template:
        raise StudentLoadError(f"{env_name} .env da sozlanmagan")

    # OTM-DTM API paginatsiyasi BARQAROR emas — `sort` parametrisiz har so'rovda
    # studentlarni tasodifiy tartibda qaytaradi. `sort=id` barqaror tartib beradi.
    if test_key == "otm-dtm" and "sort=" not in url_template:
        sep = "&" if "?" in url_template else "?"
        url_template = f"{url_template}{sep}sort=id"
        logger.info("OTM-DTM URL'ga sort=id qo'shildi (barqaror paginatsiya)")

    headers: dict[str, str] = {}
    if test_key == "iiv" and settings.API_IIV_TOKEN:
        headers["Authorization"] = settings.API_IIV_TOKEN
    elif test_key == "otm-dtm" and settings.API_OTM_STUDENTS_TOKEN:
        headers["Authorization"] = settings.API_OTM_STUDENTS_TOKEN

    zone_map = _build_region_zone_map(db)
    if not zone_map:
        raise StudentLoadError("Hududlar yoki zonalar topilmadi")
    building_map = _build_building_zone_map(db)

    smena_map = _build_smena_map(db, session.id)
    if not smena_map:
        raise StudentLoadError(
            "Sessiyada smenalar topilmadi. Avval smenalarni qo'shing"
        )

    smena_days = sorted({str(sm.day) for sm in session.smenas})
    if not smena_days:
        raise StudentLoadError("Sessiyada smenalar sanasi topilmadi")

    if test_key == "iiv":
        fetch_kwargs = dict(items_key="results", data_wrapper=False, total_pages_key="total_pages")
    else:
        fetch_kwargs = dict(items_key="items", data_wrapper=True, total_pages_key="pageCount")

    gender_key_map: dict[int, int] = {
        g.key: g.id for g in db.execute(select(Gender)).scalars().all()
    }
    blacklist_imeis: set[str] = {
        row[0]
        for row in db.execute(
            select(StudentBlacklist.imei).where(StudentBlacklist.imei.isnot(None))
        )
        if row[0]
    }

    return _LoadContext(
        test_key=test_key,
        url_template=url_template,
        headers=headers,
        zone_map=zone_map,
        building_map=building_map,
        smena_map=smena_map,
        parser=_PARSERS[test_key],
        fetch_kwargs=fetch_kwargs,
        gender_default_id=gender_key_map.get(0),
        gender_male_id=gender_key_map.get(1),
        gender_female_id=gender_key_map.get(2),
        blacklist_imeis=blacklist_imeis,
        smena_days=smena_days,
    )


def load_students_for_day(
    db: Session, session: TestSession, day_str: str, ctx: _LoadContext | None = None
) -> dict:
    """BITTA kun uchun studentlarni yuklaydi — mustaqil, idempotent, resumable.

    Faqat shu kunning studentlarini o'chiradi va qaytadan yuklaydi. Progress
    kun-daraja kalitiga (`...:{id}:{day}`) yoziladi. Boshqa kunlarga ta'sir
    qilmaydi — shuning uchun kunlar parallel ishlashi va biri xato bersa
    boshqalari saqlanib qolishi mumkin.

    Returns:
        {"day", "loaded", "skipped", "failed", "status", "message"} —
        status: completed | error | cancelled. Xato/cancel'da EXCEPTION
        KO'TARMAYDI (Celery chord tugashi uchun natija sifatida qaytaradi).
    """
    ctx = ctx or _build_load_context(db, session)
    r = _get_redis()
    session_id = session.id

    total_loaded = 0
    total_skipped = 0
    total_failed = 0
    pages_done = 0
    day_pages = 1
    day_total = 0

    from collections import defaultdict
    skip_reasons: dict[str, int] = defaultdict(int)
    skipped_details: list[dict] = []
    failed_inserts: list[dict] = []
    seen_students: set[tuple[int, str, str]] = set()

    def _note_skip(pinfl: str, category: str, detail: str | None = None) -> None:
        skip_reasons[category] += 1
        if len(skipped_details) < _SKIPPED_ITEMS_MAX:
            skipped_details.append({"imie": pinfl or "-", "reason": detail or category})

    def _record_failed(items: list[dict]) -> None:
        for it in items:
            if len(failed_inserts) < _FAILED_ITEMS_MAX:
                failed_inserts.append(it)

    def _process_page_items(raw_items, student_buffer, ps_buffer):
        nonlocal total_loaded, total_skipped, total_failed
        for raw in raw_items:
            parsed = ctx.parser(raw, ctx.zone_map, ctx.building_map)
            if not parsed:
                total_skipped += 1
                pinfl = _raw_pinfl(raw)
                _note_skip(pinfl, "zona/hudud topilmadi")
                logger.info(
                    "SKIP student pinfl=%s sabab='zona/hudud topilmadi' "
                    "(region_number=%s, zone_id=%s)",
                    pinfl, raw.get("region_number"), raw.get("zone_id"),
                )
                continue

            student_data, ps_data = parsed
            smena_number = student_data.pop("_smena_number", 1)
            item_day = student_data.pop("_day", day_str)
            gender_key = student_data.pop("_gender_key", None)

            session_smena_id = ctx.smena_map.get((smena_number, item_day))
            if not session_smena_id:
                total_skipped += 1
                pinfl = student_data.get("imei") or _raw_pinfl(raw)
                _note_skip(
                    pinfl, "smena mos kelmadi",
                    f"smena mos kelmadi (kun={item_day}, smena={smena_number})",
                )
                logger.info(
                    "SKIP student pinfl=%s sabab='smena mos kelmadi' (kun=%s, smena=%s)",
                    pinfl, item_day, smena_number,
                )
                continue

            # Dublikat: shu sessiyaning shu kunida (task_id, JShShIR) juftligi
            # takrorlansa — birinchisi qoladi.
            dkey = _dedup_key(student_data, item_day)
            if dkey is not None:
                if dkey in seen_students:
                    total_skipped += 1
                    _note_skip(
                        dkey[1], "dublikat (takror yozuv)",
                        f"dublikat: task_id={dkey[0]} va JShShIR takrorlangan",
                    )
                    logger.info(
                        "SKIP student pinfl=%s task_id=%s sabab='dublikat' (kun=%s, smena=%s)",
                        dkey[1], dkey[0], item_day, smena_number,
                    )
                    continue
                seen_students.add(dkey)

            student_data["session_smena_id"] = session_smena_id
            student_data["is_image"] = bool(ps_data.get("ps_img"))

            imei_val = student_data.get("imei") or ""
            if imei_val and imei_val in ctx.blacklist_imeis:
                student_data["is_blacklist"] = True

            if gender_key == 1:
                ps_data["gender_id"] = ctx.gender_male_id
            elif gender_key == 2:
                ps_data["gender_id"] = ctx.gender_female_id
            elif imei_val and imei_val[0] in ("3", "5"):
                ps_data["gender_id"] = ctx.gender_male_id
            elif imei_val and imei_val[0] in ("4", "6"):
                ps_data["gender_id"] = ctx.gender_female_id
            else:
                ps_data["gender_id"] = ctx.gender_default_id

            student_buffer.append(student_data)
            ps_buffer.append(ps_data)

            if len(student_buffer) >= INSERT_BATCH_SIZE:
                failed = _flush_batch(db, student_buffer, ps_buffer)
                total_loaded += len(student_buffer) - len(failed)
                total_failed += len(failed)
                _record_failed(failed)
                student_buffer.clear()
                ps_buffer.clear()

    def _write(status: str, message: str, *, final: bool = False):
        _set_progress(
            r, session_id, day=day_str,
            current=total_loaded, total=day_total,
            pages_done=pages_done, pages_total=day_pages,
            skipped=total_skipped, status=status, message=message,
            failed_items=failed_inserts if final else None,
            skipped_items=skipped_details if final else None,
        )

    try:
        _check_cancelled(r, session_id)
        _write("processing", f"{day_str}: boshlanmoqda...")

        with httpx.Client(timeout=HTTP_TIMEOUT, verify=False) as client:
            # Kun uchun discovery — page 1 (keshlanadi) + total
            try:
                first_items, day_pages, day_total = _fetch_page(
                    client, ctx.url_template, day_str, 1, ctx.headers, **ctx.fetch_kwargs
                )
            except httpx.HTTPError as e:
                raise StudentLoadError(f"Tashqi API meta olishda xato ({day_str}): {e}") from e

            logger.info("Day %s discovery: total=%d pages=%d", day_str, day_total, day_pages)

            # IDEMPOTENT: faqat SHU kunning eski studentlarini o'chiramiz
            from app.crud.test_session import _delete_students_by_session_day
            _delete_students_by_session_day(db, session_id, day_str)
            db.commit()

            student_buffer: list[dict] = []
            ps_buffer: list[dict] = []

            _process_page_items(first_items, student_buffer, ps_buffer)
            pages_done = 1
            _write("processing", f"{day_str}: sahifa 1/{day_pages}")

            try:
                for page in range(2, day_pages + 1):
                    _check_cancelled(r, session_id)
                    try:
                        items, _, _ = _fetch_page(
                            client, ctx.url_template, day_str, page, ctx.headers,
                            **ctx.fetch_kwargs,
                        )
                    except httpx.HTTPError as e:
                        raise StudentLoadError(
                            f"Tashqi API xatosi ({day_str} sahifa {page}): {e}"
                        ) from e
                    _process_page_items(items, student_buffer, ps_buffer)
                    pages_done += 1
                    _write("processing", f"{day_str}: sahifa {page}/{day_pages}")
            finally:
                if student_buffer:
                    failed = _flush_batch(db, student_buffer, ps_buffer)
                    total_loaded += len(student_buffer) - len(failed)
                    total_failed += len(failed)
                    _record_failed(failed)
                    student_buffer.clear()
                    ps_buffer.clear()

        done_msg = f"{day_str}: {total_loaded} talaba yuklandi"
        if total_failed:
            done_msg += f" · {total_failed} insert bo'lmadi"
        _write("completed", done_msg, final=True)
        mark_day_done(session_id, day_str)

        logger.info(
            "Day %s tugadi (session #%d): loaded=%d skipped=%d failed=%d",
            day_str, session_id, total_loaded, total_skipped, total_failed,
        )
        if skip_reasons:
            summary = ", ".join(f"{k}: {v}" for k, v in sorted(skip_reasons.items()))
            logger.info("Day %s skip sabablari — %s", day_str, summary)

        return {
            "day": day_str, "loaded": total_loaded, "skipped": total_skipped,
            "failed": total_failed, "status": "completed", "message": done_msg,
        }

    except StudentLoadCancelled:
        db.rollback()
        _write("cancelled", f"{day_str}: bekor qilindi", final=True)
        return {"day": day_str, "loaded": total_loaded, "status": "cancelled", "message": "bekor qilindi"}
    except StudentLoadError as e:
        db.rollback()
        _write("error", f"{day_str}: {e.message}", final=True)
        return {"day": day_str, "loaded": total_loaded, "status": "error", "message": e.message}
    except Exception as e:
        db.rollback()
        logger.exception("Day %s kutilmagan xatolik (session #%d)", day_str, session_id)
        _write("error", f"{day_str}: kutilmagan xatolik: {e}", final=True)
        return {"day": day_str, "loaded": total_loaded, "status": "error", "message": str(e)}


def load_students_for_session(db: Session, session: TestSession) -> int:
    """Sessiyaning barcha kunlarini KETMA-KET yuklaydi (bitta process fallback).

    Parallel yuklash Celery coordinator + kunlik tasklar orqali amalga oshadi
    (`app.tasks.student_loader_task`). Bu funksiya bitta process'da to'liq
    yuklash kerak bo'lganda (masalan test/skript) ishlatiladi.
    """
    ctx = _build_load_context(db, session)
    r = _get_redis()
    _clear_cancel_flag(r, session.id)
    total = 0
    for day_str in ctx.smena_days:
        res = load_students_for_day(db, session, day_str, ctx=ctx)
        if res["status"] == "cancelled":
            raise StudentLoadCancelled("Yuklash bekor qilindi")
        total += res.get("loaded", 0)
    session.count_total_student = total
    db.commit()
    return total


def _flush_batch(
    db: Session,
    student_rows: list[dict],
    ps_rows: list[dict],
) -> list[dict]:
    """Buferdagi qatorlarni bulk INSERT bilan DB'ga yozish.

    Student'lar avval kiritiladi va id'lar olinadi (RETURNING),
    keyin StudentPsData'lar shu id'lar bilan yoziladi.

    Chidamlilik: bulk INSERT bitta buzuq yozuv bois yiqilsa, butun yuklash
    to'xtamaydi — batch rollback qilinib, qatorma-qator qayta uriniladi.
    Faqat haqiqatan xato bergan yozuvlar tashlab ketiladi.

    Returns:
        DB'ga yozilmagan studentlar ro'yxati: [{"imie": str, "reason": str}, ...]
    """
    if not student_rows:
        return []

    try:
        # bulk_insert_mappings — eng tez yo'l, ammo ID'larni qaytarmaydi.
        # Shuning uchun add+flush kombinatsiyasi ishlatamiz: ORM obyektlarini
        # add qilamiz, flush bilan barcha ID'lar bir vaqtda olinadi (executemany).
        students = [Student(**row) for row in student_rows]
        db.add_all(students)
        db.flush()  # ID'larni olish uchun — 1 ta executemany INSERT

        ps_objects = []
        for student, ps_row in zip(students, ps_rows):
            ps_row["student_id"] = student.id
            ps_objects.append(StudentPsData(**ps_row))

        db.add_all(ps_objects)
        db.commit()
        return []
    except Exception:
        db.rollback()
        logger.exception(
            "Batch INSERT yiqildi (%d qator) — qatorma-qator qayta urinilmoqda",
            len(student_rows),
        )

    # Batch buzildi — aybdor(lar)ni topish uchun bittalab yozamiz.
    failed: list[dict] = []
    for row, ps_row in zip(student_rows, ps_rows):
        try:
            student = Student(**row)
            db.add(student)
            db.flush()
            ps_row["student_id"] = student.id
            db.add(StudentPsData(**ps_row))
            db.commit()
        except Exception as e:
            db.rollback()
            # DB xatosining asosiy sababini qisqartirib olamiz (birinchi qator).
            reason = str(getattr(e, "orig", None) or e).split("\n")[0][:150]
            failed.append({
                "imie": str(row.get("imei") or "") or "-",
                "reason": reason,
            })
            logger.warning(
                "Student INSERT xatosi (imie=%s): %s", row.get("imei"), reason
            )
    return failed
