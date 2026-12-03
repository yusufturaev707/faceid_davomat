"""To'lovni qaytarish arizalari: tashqi API → `students.is_applied` / `desc_apply`.

Manba — talabgorlar yuklanadigan URL'ning o'zi (`API_CEFR`, `API_MS`,
`API_MS_PEDU`), faqat yo'lda `/index` o'rniga `/cancel-task-items`:
`.../stat/national-face/cancel-task-items?e_date={}&page={}`. Javob MS bilan
bir xil konvert va sahifalash (`data.items`, `data._meta.pageCount`); shu kuni
ariza bo'lmasa `{"status": 0, "message": "Ma'lumot topilmadi"}` — bu xato emas.

Moslashtirish: arizadagi `task_id` = `Student.s_code`, faqat SHU sessiyaning
SHU kunidagi (`TestSessionSmena.day == e_date`) qatorlari — loader bir xil
(`s_code`, JShShIR) juftligini boshqa kunda alohida qator qilib yozadi.

Qoidalar:
- Arizali qator: `is_applied=True`, `desc_apply` — ariza turi va holati
  o'qishga qulay bitta satrda (`format_apply_desc`). Desktop, admin va Mini
  App shu matnni ko'rsatadi; frontend uni `parseApplyDesc` bilan bo'laklaydi.
- Allaqachon KIRGAN (`is_entered=True`) nomzodga tegilmaydi — u imtihonda
  qatnashgan; arizali deb belgilansa desktop keyingi yuklab olishda uni
  ko'rmay qoladi (`get_students_by_session_and_zone` arizalilarni bermaydi).
  Ular hisobotda alohida.
- Faqat qo'yiladi, olib tashlanmaydi: ro'yxatda endi yo'q nomzodning
  bayrog'i qoladi (admin qo'lda belgilaganlari ham). Kun API xatosi bilan
  tugasa, o'sha kunga umuman tegilmaydi — avval hamma sahifa o'qiladi.
- Talabgorlarni yuklash bilan ALOQASI YO'Q: loader avvalgidek ishlaydi va bu
  modulni chaqirmaydi. Biriktirish faqat admin tugmasi bilan, talabgorlar
  yuklangandan keyin (`blocked_reason`). Qayta yuklangan sessiyada qatorlar
  yangidan yoziladi — arizalarni qayta biriktirish kerak.

Jarayon Celery'da (`tasks.sync_applications`, `storage` navbati): kun ichida
sahifalar ko'p bo'lishi mumkin. Progress va oxirgi natija Redis'da.
"""

from __future__ import annotations

import json
import logging
import re
import time
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Callable

import httpx
import redis
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.config import settings
from app.models.student import Student
from app.models.test_session import TestSession
from app.models.test_session_smena import TestSessionSmena
from app.services.student_loader import _API_SETTINGS, _clean_s_code, _safe_int

logger = logging.getLogger(__name__)

# Arizalar API'si bor test turlari (Test.key). IIV va OTM-DTM'da yo'q.
SUPPORTED_KEYS: tuple[str, ...] = ("cefr", "ms", "ms-peducation")

HTTP_TIMEOUT = 60.0
_HTTP_ATTEMPTS = 3  # tarmoq uzilishi / 5xx — qisqa kutib qayta urinish
_HTTP_BACKOFF = (2.0, 5.0)
# Bir kun uchun sahifa chegarasi (20 tadan → 100k ariza). Undan ko'pi —
# API `pageCount` ni noto'g'ri qaytargani: cheksiz aylanmaymiz.
MAX_PAGES = 5000

_IN_CHUNK = 1000  # `s_code IN (...)` bo'lagi
_ITEMS_MAX = 300  # hisobotdagi ro'yxatlar (Redis payload cheklovi)

_PROGRESS_KEY = "applications_sync:{session_id}"
_PROGRESS_TTL = 7 * 24 * 3600  # oxirgi natija modalda bir hafta ko'rinadi
_LOCK_KEY = "applications_sync_lock:{session_id}"
LOCK_TTL = 2 * 3600
# "queued" shu vaqtdan eski bo'lsa — worker uni olmagan, qayta yuborish mumkin.
QUEUED_STALE_SECONDS = 120

DESC_MAX_LEN = 255  # `students.desc_apply` VARCHAR(255)
_DESC_TYPE_LABEL = "Ariza turi"
_DESC_STATUS_LABEL = "Holati"
_DESC_SEPARATOR = " · "
_DESC_STATUS_MAX = 80
DESC_FALLBACK = "To'lovni qaytarish uchun ariza bergan"

_INDEX_SEGMENT = re.compile(r"/index(?=[/?#]|$)")
_WS = re.compile(r"\s+")
# `status: 0` dagi "ma'lumot yo'q" xabarlari — bu kun arizasiz, xato emas.
_EMPTY_MARKERS = ("topilmadi", "mavjud emas", "not found")


class ApplicationsSyncError(Exception):
    def __init__(self, message: str):
        self.message = message
        super().__init__(message)


# ─── Manba ───────────────────────────────────────────────────────────


def cancel_items_url(index_url: str) -> str:
    """`.../index?e_date={}&page={}` → `.../cancel-task-items?e_date={}&page={}`.

    Faqat yo'l bo'lagi `/index` almashtiriladi (oxirgisi) — host yoki
    `/index-api` kabi qismlarga tegilmaydi.
    """
    matches = list(_INDEX_SEGMENT.finditer(index_url))
    if not matches:
        raise ApplicationsSyncError(
            "Yuklash URL'ida `/index` qismi topilmadi — arizalar manzilini "
            "(`/cancel-task-items`) aniqlab bo'lmadi"
        )
    m = matches[-1]
    return f"{index_url[:m.start()]}/cancel-task-items{index_url[m.end():]}"


@dataclass
class SourceInfo:
    test_key: str
    test_name: str | None
    supported: bool
    configured: bool
    env_name: str | None
    message: str
    url_template: str = field(default="", repr=False)

    def public(self) -> dict:
        return {
            "test_key": self.test_key,
            "test_name": self.test_name,
            "supported": self.supported,
            "configured": self.configured,
            "env_name": self.env_name,
            "message": self.message,
        }


def resolve_source(session: TestSession) -> SourceInfo:
    """Sessiya testi uchun arizalar manbasi (xato ko'tarmaydi — UI'ga sabab)."""
    test = session.test
    key = (test.key or "").strip().lower() if test else ""
    name = test.name if test else None
    if key not in SUPPORTED_KEYS:
        return SourceInfo(
            key, name, False, False, None,
            "Bu test turi uchun arizalar API'si yo'q — faqat CEFR, MS va MS-PEDU "
            "testlarida ishlaydi",
        )
    env_name = _API_SETTINGS[key]
    index_url = (getattr(settings, env_name, "") or "").strip()
    if not index_url:
        return SourceInfo(key, name, True, False, env_name, f"{env_name} .env da sozlanmagan")
    try:
        url = cancel_items_url(index_url)
    except ApplicationsSyncError as e:
        return SourceInfo(key, name, True, False, env_name, f"{env_name}: {e.message}")
    return SourceInfo(key, name, True, True, env_name, "", url)


# ─── desc_apply matni ────────────────────────────────────────────────


def _clean_text(val) -> str:
    if val is None:
        return ""
    return _WS.sub(" ", str(val)).strip()


def _cap_first(text: str) -> str:
    return text[:1].upper() + text[1:] if text else text


def _clip(text: str, limit: int) -> str:
    if limit <= 0:
        return ""
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def format_apply_desc(applicant_type, status) -> str:
    """Ariza turi va holati → bitta o'qiladigan satr (≤255 belgi).

    `Ariza turi: <applicant_type> · Holati: <status>` — desktop jadvali va
    xabar oynasida shu holicha o'qiladi; admin va Mini App uni
    `parseApplyDesc` (frontend) bilan "Ariza turi" / "Holati" ga ajratadi.
    FORMATNI O'ZGARTIRSANGIZ — `frontend/src/utils/applyDesc.ts` ham.
    """
    kind = _clean_text(applicant_type)
    state = _clip(_cap_first(_clean_text(status)), _DESC_STATUS_MAX)
    if not kind and not state:
        return DESC_FALLBACK
    status_part = f"{_DESC_STATUS_LABEL}: {state}" if state else ""
    if not kind:
        return status_part
    type_prefix = f"{_DESC_TYPE_LABEL}: "
    tail = f"{_DESC_SEPARATOR}{status_part}" if status_part else ""
    room = DESC_MAX_LEN - len(type_prefix) - len(tail)
    return f"{type_prefix}{_clip(kind, room)}{tail}"


# ─── Tashqi API ──────────────────────────────────────────────────────


@dataclass
class _Application:
    app_id: int
    desc: str


@dataclass
class DayFetch:
    applications: dict[int, _Application]
    api_total: int = 0  # `_meta.totalCount`
    received: int = 0  # API'dan kelgan qatorlar (dublikat/yaroqsiz bilan)
    invalid: int = 0  # task_id yo'q/yaroqsiz
    pages: int = 0


def _is_empty_message(message: str) -> bool:
    low = message.lower()
    return any(marker in low for marker in _EMPTY_MARKERS)


def _get_json(client: httpx.Client, url: str) -> dict:
    """GET + JSON. Tarmoq xatosi va 5xx — qayta urinish; 4xx — darhol xato.

    HTTP status xato bo'lsa ham tanada `status` maydonli JSON kelsa (ba'zi
    API'lar "topilmadi" ni 404 bilan qaytaradi) — u qaytariladi, ma'nosini
    `_parse_page` hal qiladi.
    """
    last_error = ""
    for attempt in range(_HTTP_ATTEMPTS):
        if attempt:
            time.sleep(_HTTP_BACKOFF[min(attempt - 1, len(_HTTP_BACKOFF) - 1)])
        try:
            resp = client.get(url)
        except httpx.TimeoutException:
            last_error = f"javob kutish vaqti tugadi ({int(HTTP_TIMEOUT)} s)"
            continue
        except httpx.HTTPError as e:
            last_error = f"ulanib bo'lmadi ({type(e).__name__})"
            continue
        try:
            body = resp.json()
        except ValueError:
            body = None
        if isinstance(body, dict) and ("status" in body or "data" in body) and resp.status_code < 500:
            return body
        if resp.status_code >= 500:
            last_error = f"server xatosi HTTP {resp.status_code}"
            continue
        if resp.is_error:
            raise ApplicationsSyncError(f"Arizalar API'si HTTP {resp.status_code} qaytardi")
        raise ApplicationsSyncError("Arizalar API'si kutilmagan javob qaytardi (JSON emas)")
    raise ApplicationsSyncError(f"Arizalar API'si: {last_error}")


def _parse_page(body: dict) -> tuple[list, int, int]:
    """Konvertdan (items, pageCount, totalCount). "Topilmadi" → bo'sh."""
    status = body.get("status")
    if status is not None and _safe_int(status) != 1:
        message = _clean_text(body.get("message"))
        if _is_empty_message(message):
            return [], 0, 0
        raise ApplicationsSyncError(
            f"Arizalar API'si xatolik qaytardi: {message or 'sabab ko‘rsatilmagan'}"
        )
    data = body.get("data")
    if data is None:
        return [], 0, 0
    if not isinstance(data, dict):
        raise ApplicationsSyncError("Arizalar API'si javobida `data` noto'g'ri formatda")
    items = data.get("items") or []
    if not isinstance(items, list):
        raise ApplicationsSyncError("Arizalar API'si javobida `items` ro'yxat emas")
    meta = data.get("_meta") if isinstance(data.get("_meta"), dict) else {}
    page_count = _safe_int(meta.get("pageCount")) or 1
    total = _safe_int(meta.get("totalCount")) or 0
    return items, max(page_count, 1), max(total, 0)


def fetch_day_applications(
    client: httpx.Client,
    url_template: str,
    day: str,
    on_page: Callable[[int, int], None] | None = None,
) -> DayFetch:
    """Bir kunning BARCHA sahifalari. Bitta `task_id` ikki marta kelsa —
    eng so'nggi ariza (`id` kattasi) olinadi."""
    result = DayFetch(applications={})
    page, page_count = 1, 1
    while page <= page_count:
        body = _get_json(client, url_template.format(day, page))
        items, pc, total = _parse_page(body)
        if page == 1:
            result.api_total = total
        if not items:
            break
        page_count = max(page_count, pc)
        if page_count > MAX_PAGES:
            raise ApplicationsSyncError(
                f"Arizalar API'si {page_count} sahifa qaytardi (chegara {MAX_PAGES})"
            )
        result.pages = page
        for item in items:
            result.received += 1
            if not isinstance(item, dict):
                result.invalid += 1
                continue
            task_id = _clean_s_code(item.get("task_id"))
            if not task_id:
                result.invalid += 1
                continue
            app_id = _safe_int(item.get("id")) or 0
            prev = result.applications.get(task_id)
            if prev is None or app_id >= prev.app_id:
                result.applications[task_id] = _Application(
                    app_id, format_apply_desc(item.get("applicant_type"), item.get("status"))
                )
        if on_page:
            on_page(page, page_count)
        page += 1
    return result


# ─── DB ──────────────────────────────────────────────────────────────


@dataclass
class DayApply:
    applied_new: int = 0
    updated: int = 0
    unchanged: int = 0
    entered: int = 0
    not_found: int = 0
    entered_items: list[dict] = field(default_factory=list)
    not_found_items: list[dict] = field(default_factory=list)


def _fio(row) -> str:
    return " ".join(p for p in (row.last_name, row.first_name, row.middle_name) if p)


def apply_day_applications(
    db: Session, session_id: int, day: date, applications: dict[int, _Application]
) -> DayApply:
    """Kun arizalarini shu sessiya+kun qatorlariga yozadi va commit qiladi."""
    stats = DayApply()
    if not applications:
        return stats

    matched: set[int] = set()
    to_update: dict[str, list[int]] = defaultdict(list)
    task_ids = sorted(applications)
    for i in range(0, len(task_ids), _IN_CHUNK):
        chunk = task_ids[i:i + _IN_CHUNK]
        rows = db.execute(
            select(
                Student.id, Student.s_code, Student.is_applied, Student.desc_apply,
                Student.is_entered, Student.last_name, Student.first_name,
                Student.middle_name, Student.imei,
            )
            .join(TestSessionSmena, TestSessionSmena.id == Student.session_smena_id)
            .where(
                TestSessionSmena.test_session_id == session_id,
                TestSessionSmena.day == day,
                Student.s_code.in_(chunk),
            )
            .order_by(Student.id)
        ).all()
        for row in rows:
            task_id = int(row.s_code)
            matched.add(task_id)
            desc = applications[task_id].desc
            if row.is_entered:
                stats.entered += 1
                if len(stats.entered_items) < _ITEMS_MAX:
                    stats.entered_items.append({
                        "student_id": int(row.id),
                        "fio": _fio(row),
                        "imei": row.imei,
                        "task_id": task_id,
                        "day": day.isoformat(),
                        "desc": desc,
                    })
            elif row.is_applied and row.desc_apply == desc:
                stats.unchanged += 1
            else:
                if row.is_applied:
                    stats.updated += 1
                else:
                    stats.applied_new += 1
                to_update[desc].append(int(row.id))

    for task_id in task_ids:
        if task_id in matched:
            continue
        stats.not_found += 1
        if len(stats.not_found_items) < _ITEMS_MAX:
            stats.not_found_items.append({
                "task_id": task_id, "day": day.isoformat(),
                "desc": applications[task_id].desc,
            })

    try:
        # desc qiymatlari sanoqli (holat × tur) — har biriga bitta UPDATE.
        for desc, ids in to_update.items():
            for i in range(0, len(ids), _IN_CHUNK):
                db.execute(
                    update(Student)
                    .where(Student.id.in_(ids[i:i + _IN_CHUNK]))
                    .values(is_applied=True, desc_apply=desc)
                    .execution_options(synchronize_session=False)
                )
        db.commit()
    except Exception:
        db.rollback()
        raise
    return stats


def session_has_students(db: Session, session_id: int) -> bool:
    """Sessiyada kamida bitta talabgor bormi (EXISTS — `ix_students_smena_zone`)."""
    return bool(
        db.scalar(
            select(
                select(Student.id)
                .join(TestSessionSmena, TestSessionSmena.id == Student.session_smena_id)
                .where(TestSessionSmena.test_session_id == session_id)
                .exists()
            )
        )
    )


def blocked_reason(
    source: SourceInfo, *, students_loaded: bool, students_loading: bool
) -> str:
    """Biriktirishni hozir boshlab bo'lmasa — sababi (UI va 409 uchun); bo'lsa ""."""
    if not source.supported or not source.configured:
        return source.message
    if students_loading:
        return "Talabgorlar yuklanmoqda — yuklash tugagach arizalarni biriktiring"
    if not students_loaded:
        return (
            "Avval talabgorlarni yuklab oling — arizalar yuklangan talabgorlarga "
            "biriktiriladi"
        )
    return ""


def count_session_applied(db: Session, session_id: int) -> int:
    return int(
        db.scalar(
            select(func.count(Student.id))
            .join(TestSessionSmena, TestSessionSmena.id == Student.session_smena_id)
            .where(
                TestSessionSmena.test_session_id == session_id,
                Student.is_applied.is_(True),
            )
        ) or 0
    )


# ─── Redis: progress va lock ─────────────────────────────────────────


def _get_redis() -> redis.Redis | None:
    try:
        return redis.Redis.from_url(settings.REDIS_URL, decode_responses=True)
    except Exception:
        logger.warning("Redis ulanish xatosi (arizalar)")
        return None


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_sync_progress(session_id: int) -> dict | None:
    r = _get_redis()
    if r is None:
        return None
    try:
        raw = r.get(_PROGRESS_KEY.format(session_id=session_id))
        return json.loads(raw) if raw else None
    except (redis.RedisError, ValueError):
        logger.warning("Session #%d: arizalar progressini o'qib bo'lmadi", session_id)
        return None


def save_sync_progress(session_id: int, data: dict) -> None:
    r = _get_redis()
    if r is None:
        return
    try:
        r.set(
            _PROGRESS_KEY.format(session_id=session_id),
            json.dumps(data, ensure_ascii=False),
            ex=_PROGRESS_TTL,
        )
    except redis.RedisError:
        logger.warning("Session #%d: arizalar progressini yozib bo'lmadi", session_id)


def is_sync_running(session_id: int) -> bool:
    """Navbatda yoki ishlayapti — qayta yuborish mumkin emas.

    `processing` faqat lock tirik bo'lsa hisoblanadi (worker yiqilsa lock
    TTL bilan bo'shaydi); `queued` — `QUEUED_STALE_SECONDS` ichida.
    """
    progress = get_sync_progress(session_id) or {}
    status = progress.get("status")
    if status == "processing":
        r = _get_redis()
        try:
            return bool(r and r.exists(_LOCK_KEY.format(session_id=session_id)))
        except redis.RedisError:
            return True
    if status == "queued":
        try:
            queued_at = datetime.fromisoformat(progress.get("queued_at") or "")
        except ValueError:
            return False
        return (datetime.now(timezone.utc) - queued_at).total_seconds() < QUEUED_STALE_SECONDS
    return False


def mark_sync_queued(
    session_id: int, *, triggered_by: str | None, source: SourceInfo
) -> dict:
    """Navbatga qo'yildi — oldingi natija yangisi bilan almashadi."""
    data = {
        "status": "queued",
        "message": "Navbatga qo'yildi — Celery worker kutilmoqda",
        "triggered_by": triggered_by,
        "test_key": source.test_key,
        "queued_at": _now_iso(),
        "started_at": None,
    }
    save_sync_progress(session_id, data)
    return data


def acquire_lock(session_id: int, token: str) -> bool:
    r = _get_redis()
    if r is None:
        return True  # Redis yo'q — himoyasiz bo'lsa ham ishni to'xtatmaymiz
    try:
        return bool(r.set(_LOCK_KEY.format(session_id=session_id), token, nx=True, ex=LOCK_TTL))
    except redis.RedisError:
        return True


def release_lock(session_id: int, token: str) -> None:
    r = _get_redis()
    if r is None:
        return
    key = _LOCK_KEY.format(session_id=session_id)
    try:
        if r.get(key) == token:
            r.delete(key)
    except redis.RedisError:
        logger.warning("Session #%d: arizalar lock'ini bo'shatib bo'lmadi", session_id)


# ─── Asosiy oqim ─────────────────────────────────────────────────────

_TOTAL_FIELDS = (
    "api_total", "received", "applications", "applied_new",
    "updated", "unchanged", "entered", "not_found",
)


def _empty_day(day: str) -> dict:
    return {
        "day": day, "status": "pending", "message": "",
        "pages_done": 0, "pages_total": 0,
        **{k: 0 for k in _TOTAL_FIELDS},
    }


def sync_session_applications(
    db: Session,
    session_id: int,
    *,
    triggered_by: str | None = None,
    client: httpx.Client | None = None,
) -> dict:
    """Sessiyaning barcha kunlari bo'yicha arizalarni yozadi; yakuniy holatni qaytaradi.

    Bir kun xato bersa qolgan kunlar davom etadi (natija `error`, kun jadvalda
    xabari bilan). Konfiguratsiya xatosi — `ApplicationsSyncError`.
    """
    session = db.get(TestSession, session_id)
    if session is None:
        raise ApplicationsSyncError("Sessiya topilmadi")
    source = resolve_source(session)
    if not source.configured:
        raise ApplicationsSyncError(source.message)

    days = sorted({sm.day for sm in session.smenas})
    if not days:
        raise ApplicationsSyncError("Sessiyada smenalar yo'q — kunlarni aniqlab bo'lmadi")
    # Tranzaksiyani yopamiz: oldinda daqiqalab HTTP — ulanish "idle in
    # transaction" bo'lib turmasin. Har kun o'z tranzaksiyasida yoziladi.
    db.rollback()

    previous = get_sync_progress(session_id) or {}
    state: dict = {
        "status": "processing",
        "message": "Arizalar olinmoqda...",
        "triggered_by": triggered_by,
        "test_key": source.test_key,
        "queued_at": previous.get("queued_at"),
        "started_at": _now_iso(),
        "finished_at": None,
        "current_day": None,
        "days": [_empty_day(d.isoformat()) for d in days],
        "totals": {k: 0 for k in _TOTAL_FIELDS},
        "applied_total": None,
        "entered_items": [],
        "not_found_items": [],
    }
    save_sync_progress(session_id, state)

    own_client = client is None
    http = client or httpx.Client(timeout=HTTP_TIMEOUT, follow_redirects=True)
    failed_days = 0
    try:
        for day, day_state in zip(days, state["days"]):
            day_str = day.isoformat()
            state["current_day"] = day_str
            day_state["status"] = "processing"
            save_sync_progress(session_id, state)

            def on_page(done: int, total: int, ds=day_state) -> None:
                ds["pages_done"], ds["pages_total"] = done, total
                save_sync_progress(session_id, state)

            try:
                fetched = fetch_day_applications(http, source.url_template, day_str, on_page)
                applied = apply_day_applications(db, session_id, day, fetched.applications)
            except ApplicationsSyncError as e:
                failed_days += 1
                day_state.update(status="error", message=e.message)
                logger.warning("Session #%d kun %s: arizalar — %s", session_id, day_str, e.message)
                save_sync_progress(session_id, state)
                continue
            except Exception as e:  # noqa: BLE001 — bitta kun butun oqimni yiqitmasin
                failed_days += 1
                day_state.update(status="error", message=f"Kutilmagan xatolik: {e}")
                logger.exception("Session #%d kun %s: arizalar", session_id, day_str)
                save_sync_progress(session_id, state)
                continue

            day_state.update(
                status="completed",
                api_total=fetched.api_total,
                received=fetched.received,
                applications=len(fetched.applications),
                applied_new=applied.applied_new,
                updated=applied.updated,
                unchanged=applied.unchanged,
                entered=applied.entered,
                not_found=applied.not_found,
                message=(
                    f"API {fetched.api_total} ta dedi, {fetched.received} ta keldi — "
                    "ro'yxat o'qish paytida o'zgargan bo'lishi mumkin, qayta yangilang"
                    if fetched.received < fetched.api_total
                    else ""
                ),
            )
            if not day_state["pages_total"]:
                day_state["pages_done"] = day_state["pages_total"] = fetched.pages
            for k in _TOTAL_FIELDS:
                state["totals"][k] += day_state[k]
            room = _ITEMS_MAX - len(state["entered_items"])
            state["entered_items"].extend(applied.entered_items[:max(room, 0)])
            room = _ITEMS_MAX - len(state["not_found_items"])
            state["not_found_items"].extend(applied.not_found_items[:max(room, 0)])
            save_sync_progress(session_id, state)
    finally:
        if own_client:
            http.close()

    try:
        state["applied_total"] = count_session_applied(db, session_id)
    except Exception:  # noqa: BLE001
        db.rollback()
        logger.exception("Session #%d: arizalilar sonini olib bo'lmadi", session_id)

    t = state["totals"]
    state["current_day"] = None
    state["finished_at"] = _now_iso()
    if failed_days:
        state["status"] = "error"
        state["message"] = (
            f"{len(days)} kundan {failed_days} tasi xato bilan tugadi — o'sha kunlarga "
            "tegilmadi. Qolgan kunlar yozildi."
        )
    else:
        state["status"] = "completed"
        state["message"] = (
            f"{t['applications']} ta ariza: {t['applied_new']} ta yangi belgilandi, "
            f"{t['updated']} ta yangilandi"
        )
    save_sync_progress(session_id, state)
    logger.info(
        "Session #%d arizalar (%s): %s — %s",
        session_id, triggered_by or "-", state["status"], json.dumps(t),
    )
    return state


def mark_sync_failed(session_id: int, message: str) -> None:
    """Oqim boshlanmasdan yiqildi (konfiguratsiya, sessiya yo'q)."""
    data = get_sync_progress(session_id) or {}
    data.update(status="error", message=message, finished_at=_now_iso(), current_day=None)
    save_sync_progress(session_id, data)
