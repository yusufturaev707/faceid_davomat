"""Davomat — Telegram bot va Mini App uchun umumiy biznes-logika.

Ikki kirish nuqtasi bir xil qoidalar bilan ishlaydi:
  - `endpoints/davomat_bot.py`     — bot serveri (`X-API-Key` + `telegram_id`).
  - `endpoints/davomat_miniapp.py` — Telegram Mini App (imzolangan `initData`).

Endpointlar faqat autentifikatsiya va HTTP qatlamini bajaradi: foydalanuvchini
(`DavomatBot`) aniqlaydi va shu moduldagi funksiyalarni chaqiradi. Region
kesimi, smena/sessiya tegishliligi, `StudentLog` invariantlari va chetlatish
qoidalari faqat shu yerda — ikki kanal o'rtasida tafovut paydo bo'lmasligi uchun.

Logikani buzmaslik uchun davomatga qo'shish ham `bulk_create_student_logs`
da ishlatilgan invariantlarga amal qiladi (StudentLog.student_id unique,
first_* faqat birinchi martagina to'ldiriladi).
"""

from __future__ import annotations

import base64
import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Literal

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.crud.test_session import STATE_KEY_ACTIVE
from app.models.cheating_log import CheatingLog
from app.models.davomat_bot import DavomatBot
from app.models.reason import Reason
from app.models.reason_type import ReasonType
from app.models.region import Region
from app.models.session_state import SessionState
from app.models.smena import Smena
from app.models.student import Student
from app.models.student_blacklist import StudentBlacklist
from app.models.student_log import StudentLog
from app.models.test_session import TestSession
from app.models.test_session_smena import TestSessionSmena
from app.models.zone import Zone
from app.schemas.davomat_bot import (
    BotCertAttendanceResponse,
    BotCertLookupResponse,
    BotCheatResponse,
    BotFaceVerifyResponse,
    BotFindByJshshirResponse,
    BotFindForCheatResponse,
    BotMarkAttendanceResponse,
    BotReadySessionResponse,
    BotReasonInfo,
    BotReasonTypeInfo,
    BotRegionInfo,
    BotRemoveAttendanceResponse,
    BotRoleInfo,
    BotSmenaInfo,
    BotStudentSlot,
    BotUserResponse,
)

logger = logging.getLogger("faceid.services.davomat_bot")


# ============================================================
# Profil, sessiyalar, region kesimi
# ============================================================


def bot_to_user_response(bot: DavomatBot) -> BotUserResponse:
    """`DavomatBot` ORM ni javob schemasiga aylantirish."""
    role_info = None
    if bot.role_ref:
        role_info = BotRoleInfo(
            id=int(bot.role_ref.id),
            name=bot.role_ref.name or "",
            key=int(bot.role_ref.key or 0),
        )
    regions: list[BotRegionInfo] = []
    for r in bot.regions:
        if r.region:
            regions.append(
                BotRegionInfo(
                    id=int(r.region.id),
                    name=r.region.name or "",
                    number=int(r.region.number or 0),
                )
            )
    return BotUserResponse(
        id=bot.id,
        fio=bot.fio,
        telegram_id=int(bot.telegram_id),
        is_active=bool(bot.is_active),
        role=role_info,
        regions=regions,
        allowed_region_ids=sorted(bot.allowed_region_ids),
    )


def list_ready_sessions(db: Session) -> list[BotReadySessionResponse]:
    """Holat `key=4` (ACTIVE / "Tayyor") bo'lgan test sessiyalarni qaytarish."""
    rows = (
        db.execute(
            select(TestSession)
            .join(SessionState, SessionState.id == TestSession.test_state_id)
            .where(SessionState.key == STATE_KEY_ACTIVE)
            .order_by(TestSession.id.desc())
        )
        .scalars()
        .all()
    )

    result: list[BotReadySessionResponse] = []
    for session in rows:
        smenas: list[BotSmenaInfo] = []
        sorted_smenas = sorted(
            session.smenas,
            key=lambda s: (s.day, (s.smena.number if s.smena else 0)),
        )
        for s in sorted_smenas:
            if not s.is_active or not s.smena:
                continue
            smenas.append(
                BotSmenaInfo(
                    id=int(s.id),
                    smena_id=int(s.smena.id),
                    smena_number=int(s.smena.number or 0),
                    smena_name=s.smena.name or "",
                    day=s.day,
                )
            )
        result.append(
            BotReadySessionResponse(
                id=int(session.id),
                name=session.name,
                test_name=session.test.name if session.test else "",
                start_date=session.start_date,
                finish_date=session.finish_date,
                smenas=smenas,
            )
        )
    return result


def resolve_filter_regions(bot: DavomatBot, region_id: int | None) -> set[int]:
    """Bot foydalanuvchisining ruxsat etilgan regionlari kesimida `region_id`
    filtrini qo'llash.

    - `region_id` berilmagan bo'lsa: barcha biriktirilgan regionlar (eski xulq).
    - `region_id` berilgan va biriktirilgan ro'yxatda bor: faqat shu region.
    - `region_id` berilgan, lekin biriktirilmagan: HTTP 403 (xavfsizlik).

    Bot 2+ regionga biriktirilgan foydalanuvchi region tanlaganda har bir
    so'rovda shu `region_id` ni yuboradi — backend faqat shu region kesimida
    statistika/excel/qidiruv qaytaradi.
    """
    allowed = bot.allowed_region_ids
    if not allowed:
        raise HTTPException(
            status_code=400, detail="Foydalanuvchiga region biriktirilmagan"
        )
    if region_id is None:
        return allowed
    rid = int(region_id)
    if rid not in allowed:
        raise HTTPException(
            status_code=403,
            detail="Tanlangan region sizga biriktirilmagan",
        )
    return {rid}


def ensure_region_assigned(bot: DavomatBot, region_id: int | None) -> int | None:
    """Bot region_id ni yuborgan bo'lsa, biriktirilgan ekanini tekshirish.

    Qaytadi: tasdiqlangan `region_id` yoki `None` (region_id yuborilmagan
    bo'lsa).
    """
    if region_id is None:
        return None
    rid = int(region_id)
    if rid not in bot.allowed_region_ids:
        raise HTTPException(
            status_code=403,
            detail="Tanlangan region sizga biriktirilmagan",
        )
    return rid


# ============================================================
# Face ID + DB validatsiya
# ============================================================


# Kirillcha lotincha lookalike: foydalanuvchi Telegram klaviaturasini almashtirib
# ketsa, "AD" o'rniga "АД" (Cyrillic) kiritishi mumkin. Ko'z bilan bir xil
# bo'lsa-da, URL'ga URL-encoded %D0%90%D0%94 sifatida ketadi va GTSP topa
# olmaydi. Pasport seriyalarida faqat lotin harflari ishlatilgani uchun
# Cyrillic→Latin lookalike map xavfsiz.
_CYRILLIC_TO_LATIN: dict[str, str] = {
    "А": "A",
    "В": "B",
    "С": "C",
    "Е": "E",
    "Н": "H",
    "К": "K",
    "М": "M",
    "О": "O",
    "Р": "P",
    "Т": "T",
    "Х": "X",
    "У": "Y",
    "а": "A",
    "в": "B",
    "с": "C",
    "е": "E",
    "н": "H",
    "к": "K",
    "м": "M",
    "о": "O",
    "р": "P",
    "т": "T",
    "х": "X",
    "у": "Y",
    # Faqat ko'rinishidan bir xil bo'lganlari mapped; qolganlari (Б, Г, Д ...)
    # pasport seriyalarida uchramaydi, lekin Д ni D ga mapping berib ketamiz
    # — chunki Cyrillic Д Latin D ga juda yaqin ishlatiladi.
    "Д": "D",
    "д": "D",
}


def normalize_ps_ser(value: str) -> str:
    """Kirillcha lookalikelarni lotin harflariga aylantiramiz va uppercase qilamiz."""
    out = []
    for ch in (value or "").strip():
        out.append(_CYRILLIC_TO_LATIN.get(ch, ch))
    return "".join(out).upper()


def _call_gtsp(ps_value: str, imei_value: str) -> tuple[dict | None, str | None]:
    """GTSP API ni chaqirish. (data, err) qaytaradi.

    Xato bo'lganda err — odam o'qiy oladigan, foydalanuvchiga ko'rsatish
    mumkin bo'lgan matn. Diagnostika uchun chaqiruv parametrlari (ps_value
    va imei tail) INFO darajasida log qilinadi.
    """
    if not settings.API_GTSP:
        return None, "API_GTSP sozlamasi topilmadi"

    url = settings.API_GTSP.format(imei_value, ps_value)
    imei_tail = imei_value[-4:] if imei_value else "(empty)"
    logger.info("GTSP request: ps=%s, imei=***%s", ps_value, imei_tail)

    try:
        with httpx.Client(timeout=30, verify=False) as client:
            resp = client.get(url)
            resp.raise_for_status()
            result = resp.json()
    except httpx.HTTPStatusError as e:
        logger.error(
            "GTSP HTTP xatolik: status=%s ps=%s imei_tail=%s",
            e.response.status_code,
            ps_value,
            imei_tail,
        )
        return None, f"GTSP HTTP {e.response.status_code}"
    except Exception as e:
        logger.error(
            "GTSP ulanish xatolik: %s (ps=%s, imei_tail=%s)",
            e,
            ps_value,
            imei_tail,
        )
        return None, "GTSP API ga ulanib bo'lmadi"

    if result.get("status") != 1:
        msg = (result.get("data") or {}).get("message") or "Noma'lum xatolik"
        logger.warning(
            "GTSP status != 1: ps=%s imei_tail=%s msg=%s",
            ps_value,
            imei_tail,
            msg,
        )
        return None, f"GTSP: {msg}"

    data = result.get("data") or {}
    if not data.get("photo"):
        logger.warning(
            "GTSP javobida rasm yo'q: ps=%s imei_tail=%s keys=%s",
            ps_value,
            imei_tail,
            list(data.keys()),
        )
        return None, "GTSP javobida rasm yo'q"
    return data, None


def _build_slot(
    student: Student,
    tss: TestSessionSmena,
    zone: Zone,
    smena: Smena,
    region: Region,
) -> BotStudentSlot:
    fio = " ".join(
        p for p in [student.last_name, student.first_name, student.middle_name] if p
    ).strip()
    return BotStudentSlot(
        student_id=int(student.id),
        fio=fio,
        jshshir=student.imei,
        region_name=region.name if region else None,
        zone_name=zone.name if zone else None,
        test_day=tss.day.isoformat() if (tss and tss.day) else None,
        smena_number=int(tss.number or 0) if tss else None,
        smena_name=smena.name if smena else None,
        gr_n=int(student.gr_n or 0),
        sp_n=int(student.sp_n or 0),
        subject_name=student.subject_name,
        is_applied=bool(student.is_applied),
        is_entered=bool(student.is_entered),
    )


def _lookup_student_in_session(
    db: Session,
    *,
    jshshir: str,
    test_session_id: int,
    session_smena_id: int | None = None,
    region_id: int | None = None,
):
    """Talabani test sessiyasida (yoki aniq smenada/regionda) qidirish.

    `region_id` berilsa, faqat shu region kesimida — foydalanuvchi region
    tanlagan bo'lsa, boshqa regiondagi talaba topilmaydi (xuddi "smenada
    yo'q" kabi xulq).

    Qaytaradi: (student, tss, zone, smena, region) yoki None.
    """
    stmt = (
        select(Student, TestSessionSmena, Zone, Smena, Region)
        .join(TestSessionSmena, TestSessionSmena.id == Student.session_smena_id)
        .join(Zone, Zone.id == Student.zone_id)
        .join(Smena, Smena.id == TestSessionSmena.test_smena_id)
        .join(Region, Region.id == Zone.region_id)
        .where(
            Student.imei == jshshir,
            TestSessionSmena.test_session_id == test_session_id,
        )
    )
    if session_smena_id is not None:
        stmt = stmt.where(Student.session_smena_id == session_smena_id)
    if region_id is not None:
        stmt = stmt.where(Region.id == int(region_id))
    return db.execute(stmt).first()


def _find_smena_student(
    db: Session,
    *,
    session_id: int,
    session_smena_id: int,
    region_filter: int | None,
    jshshir: str,
) -> tuple[BotFaceVerifyResponse | None, tuple | None]:
    """Face ID'dan oldingi DB validatsiyasi — GTSP va baza rejimlari uchun umumiy.

    Qaytaradi: (rad javobi, None) — `error` (smena sessiyaga tegishli emas),
    `wrong_slot`, `not_in_session`, `applied`; yoki
    (None, (student, tss, zone, smena, region)) — talabgor shu smenada va
    tanlangan regionda, yuz solishtirishga o'tish mumkin.
    """
    current_tss = db.get(TestSessionSmena, session_smena_id)
    if current_tss is None or int(current_tss.test_session_id) != int(session_id):
        return (
            BotFaceVerifyResponse(
                status="error",
                message="Tanlangan smena yoki sessiya noto'g'ri",
            ),
            None,
        )

    matched = _lookup_student_in_session(
        db,
        jshshir=jshshir,
        test_session_id=int(session_id),
        session_smena_id=int(session_smena_id),
        region_id=region_filter,
    )
    if matched is None:
        # Shu sessiyaning boshqa smenasida (yoki regionda) bormi? Aslida
        # "boshqa smena/region" — foydalanuvchiga tushunarli xabar berish
        # uchun region filtrini olib tashlaymiz.
        other = _lookup_student_in_session(
            db,
            jshshir=jshshir,
            test_session_id=int(session_id),
        )
        if other is not None:
            return (
                BotFaceVerifyResponse(
                    status="wrong_slot",
                    message=(
                        "Talabgor shu test sessiyasida bor, lekin boshqa kun / smena / binoda."
                        " Davomatga qo'shib bo'lmaydi."
                    ),
                    slot=_build_slot(*other),
                ),
                None,
            )
        # Hech qaerda yo'q — verify ham qilmaymiz: foydalanuvchi xatosi.
        return (
            BotFaceVerifyResponse(
                status="not_in_session",
                message="Bu JShShIR tanlangan test sessiyasida topilmadi.",
            ),
            None,
        )

    stu = matched[0]
    if stu.is_applied:
        return (
            BotFaceVerifyResponse(
                status="applied",
                message=stu.desc_apply
                or "Talabgor to'lovni qaytarish uchun ariza bergan. Testga kirita olmaymiz",
                slot=_build_slot(*matched),
            ),
            None,
        )
    return None, matched


def face_verify(
    db: Session,
    bot: DavomatBot,
    *,
    session_id: int,
    session_smena_id: int,
    region_id: int | None,
    ps_ser: str,
    ps_num: str,
    jshshir: str,
    selfie_b64: str,
) -> BotFaceVerifyResponse:
    """Face ID + DB validatsiya.

    Algoritm:
      1) Tanlangan region foydalanuvchiga biriktirilganligi tekshiriladi.
      2) jshshir tanlangan smenada bormi (Student + TestSessionSmena join).
         - Topilmasa, shu test sessiyasining boshqa smenasida bormi tekshiriladi.
           Topilsa → `wrong_slot` (slot to'ldiriladi).
           Topilmasa → `not_in_session`.
         - Topilsa va `is_applied=True` → `applied`.
      3) GTSP API chaqiriladi (ps_ser+ps_num+jshshir).
         Javob bo'lmasa → `wrong_passport`.
      4) `compare_two_faces` orqali yuz solishtiriladi.
         Yuz topilmasa → `no_face`. Aks holda → `in_smena` + verify natijasi.

    `can_attend=True` faqat: status=`in_smena`, verified=True, is_applied=False,
    is_entered=False.
    """
    region_filter = ensure_region_assigned(bot, region_id)
    ps_value, imei_value = _passport_values(bot, ps_ser, ps_num, jshshir)

    logger.info(
        "Bot face-verify: telegram_id=%s, ps=%s, session=%s, smena=%s",
        bot.telegram_id,
        ps_value,
        session_id,
        session_smena_id,
    )

    # ── 1-2) Smena/sessiya va talabgor validatsiyasi ───────────────────
    rejected, matched = _find_smena_student(
        db,
        session_id=session_id,
        session_smena_id=session_smena_id,
        region_filter=region_filter,
        jshshir=imei_value,
    )
    if rejected is not None:
        return rejected
    stu = matched[0]
    current_slot = _build_slot(*matched)
    already_entered = bool(stu.is_entered)

    # DB ga boshqa murojaat yo'q — GTSP (30s gacha) va inference davomida
    # pool ulanishini band qilib turmaslik uchun o'qish tranzaksiyasini yopamiz.
    db.rollback()

    # ── 3-4) GTSP + yuz solishtirish ────────────────────────────────────
    match = match_passport_face(ps_value, imei_value, selfie_b64)
    if match.status != "ok":
        return BotFaceVerifyResponse(
            status=match.status,
            message=match.message,
            slot=current_slot,
        )

    return BotFaceVerifyResponse(
        status="in_smena",
        verified=match.verified,
        score=match.score,
        threshold=match.threshold,
        can_attend=match.verified and not already_entered,
        fio=match.gtsp_fio or current_slot.fio,
        photo_b64=match.photo_b64,
        selfie_b64=selfie_b64,
        message=match.message,
        slot=current_slot,
    )


@dataclass(frozen=True)
class PassportFaceMatch:
    """GTSP pasport rasmi bilan selfie solishtiruvi — DB'ga tegmaydi.

    `status`: `ok` (solishtirildi, natija `verified`/`score` da) |
    `wrong_passport` (GTSP rasm qaytarmadi) | `no_face` | `error`.
    `score`/`threshold` — 0..100 foiz (`BotFaceVerifyResponse` bilan bir xil).
    """

    status: Literal["ok", "wrong_passport", "no_face", "error"]
    message: str
    verified: bool = False
    score: int = 0
    threshold: int = 0
    gtsp_fio: str = ""
    photo_b64: str | None = None


def _passport_values(
    bot: DavomatBot, ps_ser: str, ps_num: str, jshshir: str
) -> tuple[str, str]:
    """(GTSP uchun `ps_ser+ps_num`, JShShIR) — normalizatsiya qilingan."""
    # Cyrillic harflarni Latin'ga normalizatsiya qilamiz — Telegram klaviaturasi
    # АД (Cyrillic) yuborib qo'ysa, GTSP topa olmaydi.
    ps_ser_norm = normalize_ps_ser(ps_ser)
    ps_num_norm = (ps_num or "").strip()

    if ps_ser_norm != (ps_ser or "").strip().upper():
        logger.info(
            "ps_ser normalized: %r → %r (telegram_id=%s)",
            ps_ser,
            ps_ser_norm,
            bot.telegram_id,
        )
    return f"{ps_ser_norm}{ps_num_norm}", (jshshir or "").strip()


def match_passport_face(
    ps_value: str, imei_value: str, selfie_b64: str
) -> PassportFaceMatch:
    """GTSP'dan pasport rasmini olib, selfie bilan solishtiradi.

    GTSP 30s gacha kutishi mumkin — chaqiruvchi DB tranzaksiyasini oldindan
    yopgan bo'lishi kerak.
    """
    from app.services.face_service import compare_two_faces

    data, err = _call_gtsp(ps_value, imei_value)
    if err is not None or not data:
        # Foydalanuvchiga GTSP'dan kelgan asl xato xabarini ham ko'rsatamiz —
        # shunda u nima notog'ri ekanini bilib oladi (masalan, JShShIR
        # pasport bilan mos kelmasligi va h.k.).
        detail = err or "Noma'lum xatolik"
        return PassportFaceMatch(
            status="wrong_passport",
            message=(
                "Pasport ma'lumotlari xato kiritildi yoki GTSP'da topilmadi.\n"
                f"Tafsilot: {detail}"
            ),
        )

    photo_b64 = data.get("photo")

    try:
        verify_resp, _ps_bgr, _lv_bgr = compare_two_faces(photo_b64, selfie_b64)
    except HTTPException as e:
        return PassportFaceMatch(status="no_face", message=str(e.detail))
    except Exception as e:
        logger.error("compare_two_faces xatolik: %s", e)
        return PassportFaceMatch(
            status="error", message=f"Yuz solishtirishda xatolik: {e}"
        )

    sname = data.get("sname") or ""
    fname = data.get("fname") or ""
    mname = data.get("mname") or ""

    # 0..1 oraliqdagi cosine score'ni foydalanuvchi/StudentLog uchun 0..100
    # foiz integer ga yaxlitlaymiz. Threshold ham bir xil shkala uchun
    # foizga konvertatsiya qilinadi.
    return PassportFaceMatch(
        status="ok",
        message=verify_resp.message,
        verified=bool(verify_resp.verified),
        score=max(0, min(100, round(float(verify_resp.score) * 100))),
        threshold=max(0, min(100, round(float(verify_resp.thresh_score) * 100))),
        gtsp_fio=" ".join(p for p in [sname, fname, mname] if p).strip(),
        photo_b64=photo_b64,
    )


def face_check(
    bot: DavomatBot,
    *,
    ps_ser: str,
    ps_num: str,
    jshshir: str,
    selfie_b64: str,
) -> PassportFaceMatch:
    """Faqat shaxsni tekshirish — test sessiyasi, smena va davomatga bog'lanmagan.

    Pasport (GTSP) rasmi selfie bilan solishtiriladi; talabgor bazada
    qidirilmaydi, hech narsa yozilmaydi va davomat chiptasi berilmaydi.
    GTSP'ga har murojaat audit uchun log qilinadi.
    """
    ps_value, imei_value = _passport_values(bot, ps_ser, ps_num, jshshir)
    logger.info(
        "Face-check (testsiz): telegram_id=%s, ps=%s, imei=***%s",
        bot.telegram_id,
        ps_value,
        imei_value[-4:],
    )
    return match_passport_face(ps_value, imei_value, selfie_b64)


def _load_stored_face(db: Session, student_id: int) -> tuple[bytes | None, bytes | None]:
    """Talabgorning bazadagi (embedding, ps_img) jufti — sessiyaga yuklangan rasm."""
    from app.models.student_ps_data import StudentPsData

    row = db.execute(
        select(StudentPsData.embedding, StudentPsData.ps_img)
        .where(StudentPsData.student_id == student_id)
        .order_by(StudentPsData.embedding.is_(None), StudentPsData.id)
        .limit(1)
    ).first()
    if row is None:
        return None, None
    return row.embedding, row.ps_img


def face_verify_db(
    db: Session,
    bot: DavomatBot,
    *,
    session_id: int,
    session_smena_id: int,
    region_id: int | None,
    jshshir: str,
    selfie_b64: str,
) -> BotFaceVerifyResponse:
    """«Baza + test» — faqat JShShIR: selfie bazadagi rasm bilan solishtiriladi.

    `face_verify` bilan bir xil DB validatsiyasi (smena, region, ariza) va bir
    xil javob/`can_attend` qoidasi — farqi faqat rasm manbaida: GTSP o'rniga
    test sessiyasiga yuklangan rasm (`student_ps_data`, avvalo saqlangan
    embedding). Pasport seriya/raqami kerak emas, GTSP chaqirilmaydi.
    Bazada rasm yoki undagi yuz yo'q bo'lsa → `no_photo`.
    """
    from app.services.face_service import compare_face_with_stored

    region_filter = ensure_region_assigned(bot, region_id)
    imei_value = (jshshir or "").strip()

    logger.info(
        "Bot face-verify-db: telegram_id=%s, imei=***%s, session=%s, smena=%s",
        bot.telegram_id,
        imei_value[-4:],
        session_id,
        session_smena_id,
    )

    rejected, matched = _find_smena_student(
        db,
        session_id=session_id,
        session_smena_id=session_smena_id,
        region_filter=region_filter,
        jshshir=imei_value,
    )
    if rejected is not None:
        return rejected

    stu = matched[0]
    current_slot = _build_slot(*matched)
    already_entered = bool(stu.is_entered)
    embedding, ps_img = _load_stored_face(db, int(stu.id))

    # Inference davomida pool ulanishini band qilib turmaymiz.
    db.rollback()

    photo_b64 = base64.b64encode(ps_img).decode("ascii") if ps_img else None
    no_photo_hint = "«GTSP + test» orqali pasport bilan tekshiring."
    if not embedding and not ps_img:
        return BotFaceVerifyResponse(
            status="no_photo",
            message=f"Bazada talabgorning rasmi yo'q. {no_photo_hint}",
            fio=current_slot.fio,
            slot=current_slot,
        )

    try:
        match = compare_face_with_stored(selfie_b64, embedding=embedding, ps_img=ps_img)
    except HTTPException as e:
        return BotFaceVerifyResponse(
            status="no_face", message=str(e.detail), slot=current_slot
        )
    except Exception as e:
        logger.error("compare_face_with_stored xatolik: %s", e)
        return BotFaceVerifyResponse(
            status="error",
            message=f"Yuz solishtirishda xatolik: {e}",
            slot=current_slot,
        )

    if not match.ref_detection:
        return BotFaceVerifyResponse(
            status="no_photo",
            message=f"Bazadagi rasmda yuz aniqlanmadi. {no_photo_hint}",
            fio=current_slot.fio,
            photo_b64=photo_b64,
            slot=current_slot,
        )
    if not match.lv_detection:
        return BotFaceVerifyResponse(
            status="no_face",
            message="Selfida yuz aniqlanmadi.",
            slot=current_slot,
        )

    # 0..1 → 0..100 foiz — `match_passport_face` bilan bir xil shkala.
    return BotFaceVerifyResponse(
        status="in_smena",
        verified=match.verified,
        score=max(0, min(100, round(float(match.score) * 100))),
        threshold=max(0, min(100, round(float(match.threshold) * 100))),
        can_attend=match.verified and not already_entered,
        fio=current_slot.fio,
        photo_b64=photo_b64,
        selfie_b64=selfie_b64,
        message=match.message,
        slot=current_slot,
    )


# ============================================================
# Davomatga qo'shish
# ============================================================


def b64_to_bytes(val: str | None) -> bytes | None:
    """Base64 (sof yoki data URI) → bytes. Yaroqsiz qiymatda `None`."""
    if not val:
        return None
    try:
        if "," in val and val.index(",") < 80:
            val = val.split(",", 1)[1]
        return base64.b64decode(val)
    except Exception:
        return None


def mark_attendance(
    db: Session,
    bot: DavomatBot,
    *,
    student_id: int,
    session_smena_id: int,
    region_id: int | None,
    selfie_b64: str | None,
    verify_score: int,
    is_cert: bool = False,
) -> BotMarkAttendanceResponse:
    """Tasdiqlangan talabani davomatga qo'shish.

    `is_cert=True` — yuz tekshiruvisiz, JShShIR bo'yicha qo'shish
    (`cert_attendance`): `Student.is_cert=True` ham yoziladi.

    - `Student.is_entered=True` qiladi.
    - `StudentLog` ni UPSERT qiladi (`student_id` unique):
        - mavjud bo'lmasa — `first_captured`/`last_captured`= selfie bytes,
          `first_enter_time`/`last_enter_time`= hozirgi vaqt.
        - mavjud bo'lsa — `last_captured`/`last_enter_time` yangilanadi
          (first_* tegilmaydi).
    - `is_applied=True` bo'lsa — kirita olmaymiz, xato qaytaradi.
    """
    region_filter = ensure_region_assigned(bot, region_id)

    student = db.get(Student, student_id)
    if not student:
        return BotMarkAttendanceResponse(
            status="not_found", message="Talabgor topilmadi"
        )

    if int(student.session_smena_id) != int(session_smena_id):
        return BotMarkAttendanceResponse(
            status="not_found",
            student_id=student.id,
            message="Talabgor tanlangan smenaga tegishli emas",
        )

    # Talabgor tanlangan regionga tegishli ekanini tekshirish
    if region_filter is not None:
        zone = db.get(Zone, student.zone_id) if student.zone_id else None
        if zone is None or int(zone.region_id) != region_filter:
            return BotMarkAttendanceResponse(
                status="not_found",
                student_id=student.id,
                message="Talabgor tanlangan region kesimida emas",
            )

    if student.is_applied:
        return BotMarkAttendanceResponse(
            status="applied",
            student_id=student.id,
            message=student.desc_apply or "Talabgor arizali",
        )

    if student.is_entered:
        # Idempotent — log faqat last_* ni yangilaydi.
        log = db.execute(
            select(StudentLog).where(StudentLog.student_id == student.id)
        ).scalar()
        return BotMarkAttendanceResponse(
            status="already_entered",
            student_id=student.id,
            log_id=int(log.id) if log else None,
            message="Talabgor allaqachon davomatga qo'shilgan",
        )

    selfie_bytes = b64_to_bytes(selfie_b64)
    now = datetime.now(timezone.utc)
    # Bot identification — `score`ga 0-100 foiz yoziladi, `max_score=0`
    # bo'lib qoladi (desktop client test bali bilan ishlatadigan field
    # bilan to'qnash kelmaslik uchun atayin teglamayapmiz).
    verify_score = int(verify_score or 0)

    try:
        log = db.execute(
            select(StudentLog).where(StudentLog.student_id == student.id)
        ).scalar()
        if log is None:
            log = StudentLog(
                student_id=student.id,
                first_captured=selfie_bytes,
                last_captured=selfie_bytes,
                first_enter_time=now,
                last_enter_time=now,
                score=verify_score,
                max_score=0,
                is_check_hand=True,
            )
            db.add(log)
        else:
            if log.first_captured is None and selfie_bytes is not None:
                log.first_captured = selfie_bytes
            if selfie_bytes is not None:
                log.last_captured = selfie_bytes
            if log.first_enter_time is None:
                log.first_enter_time = now
            log.last_enter_time = now
            log.is_check_hand = True
            # Score'ni eng yuqori qiymat bilan yangilab boramiz —
            # `bulk_create_student_logs` invariantiga mos.
            if verify_score > (log.score or 0):
                log.score = verify_score

        student.is_entered = True
        if is_cert:
            student.is_cert = True
        db.flush()
        db.commit()
        db.refresh(log)
    except Exception as e:
        db.rollback()
        logger.exception("mark-attendance failed: student_id=%s", student_id)
        return BotMarkAttendanceResponse(
            status="error",
            student_id=student.id,
            message=f"Davomatga qo'shishda xatolik: {e}",
        )

    logger.info(
        "Bot mark-attendance OK: telegram_id=%s, student_id=%s, log_id=%s, cert=%s",
        bot.telegram_id,
        student.id,
        log.id,
        is_cert,
    )
    # Desktop sinxronizatsiyasi bilan bir xil: kirgan nomzodning kompyuteri
    # Proctoring'da bron qilinadi (commit'dan keyin, fon task'ida).
    from app.services.proctoring_booking import enqueue_seat_booking

    enqueue_seat_booking(db, [student.id])
    return BotMarkAttendanceResponse(
        status="ok",
        student_id=student.id,
        log_id=int(log.id),
        message="Talabgor davomatga qo'shildi",
    )


# ============================================================
# JShShIR + rasm — yuz tekshiruvisiz davomat (`Student.is_cert`)
# ============================================================
#
# Bazadagi rasm nomzodniki bo'lmasa (ota-onasi yoki boshqa odamning rasmi)
# «Baza + test» ham, «GTSP + test» ham uni o'tkazmaydi yoki noto'g'ri odamni
# tasdiqlaydi. Operator JShShIR kiritadi, nomzodni suratga oladi va o'zi
# tasdiqlab qo'shadi — desktop «JShShIR» oynasidagi qo'lda qo'shishning Mini App
# ko'rinishi. Yuz solishtirilmaydi; o'rniga: smena/region/ariza qoidalari
# `face_verify` bilan bir xil, suratda yuz bo'lishi shart (dalil),
# `StudentLog` ga surat yoziladi va `Student.is_cert=True` — admin ularni
# alohida ko'radi va filtrlaydi.


def cert_lookup(
    db: Session,
    bot: DavomatBot,
    *,
    session_id: int,
    session_smena_id: int,
    region_id: int | None,
    jshshir: str,
) -> BotCertLookupResponse:
    """1-qadam: talabgorni tanlangan smenada topish + bazadagi rasmi."""
    region_filter = ensure_region_assigned(bot, region_id)
    jshshir = (jshshir or "").strip()

    rejected, matched = _find_smena_student(
        db,
        session_id=session_id,
        session_smena_id=session_smena_id,
        region_filter=region_filter,
        jshshir=jshshir,
    )
    if rejected is not None:
        return BotCertLookupResponse(
            status=rejected.status,
            message=rejected.message,
            fio=rejected.slot.fio if rejected.slot else None,
            slot=rejected.slot,
        )

    stu = matched[0]
    slot = _build_slot(*matched)
    _embedding, ps_img = _load_stored_face(db, int(stu.id))
    already_entered = bool(stu.is_entered)
    return BotCertLookupResponse(
        status="in_smena",
        can_attend=not already_entered,
        fio=slot.fio,
        photo_b64=base64.b64encode(ps_img).decode("ascii") if ps_img else None,
        message=(
            "Talabgor allaqachon davomatga qo'shilgan"
            if already_entered
            else "Talabgor shu smenada. Uni suratga olib, davomatga qo'shing."
        ),
        slot=slot,
    )


def _selfie_face_error(selfie_b64: str) -> str | None:
    """Suratda yuz bormi — `None` (bor) yoki operatorga ko'rsatiladigan xabar.

    Faqat yuz BOR-YO'QLIGI: bir nechta yuz rad etilmaydi (imtihon zalida orqada
    odamlar tushib qolishi tabiiy), solishtirish ham yo'q.
    """
    from app.services.face_service import detect_faces
    from app.services.image_decoder import decode_base64_image

    try:
        img_bgr, _ = decode_base64_image(selfie_b64)
    except HTTPException as e:
        return str(e.detail)
    if not detect_faces(img_bgr):
        return "Suratda yuz aniqlanmadi. Nomzod yuzi to'liq ko'rinadigan qilib qayta suratga oling."
    return None


def cert_attendance(
    db: Session,
    bot: DavomatBot,
    *,
    student_id: int,
    session_smena_id: int,
    region_id: int | None,
    jshshir: str,
    selfie_b64: str,
) -> BotCertAttendanceResponse:
    """2-qadam: suratga olingan nomzodni yuz tekshiruvisiz davomatga qo'shish.

    Klientga ishonilmaydi: talabgor JShShIR'i so'rovdagi bilan mos bo'lishi,
    smena/region/ariza/«allaqachon kirgan» qoidalari esa `mark_attendance`
    da qayta tekshiriladi. Qimmat yuz detektsiyasi arzon tekshiruvlardan keyin.
    """
    ensure_region_assigned(bot, region_id)

    student = db.get(Student, student_id)
    if student is None or (student.imei or "") != (jshshir or "").strip():
        return BotCertAttendanceResponse(
            status="not_found",
            message="Talabgor topilmadi yoki JShShIR mos emas",
        )
    if int(student.session_smena_id) != int(session_smena_id):
        return BotCertAttendanceResponse(
            status="not_found",
            student_id=student.id,
            message="Talabgor tanlangan smenaga tegishli emas",
        )
    if student.is_entered:
        return BotCertAttendanceResponse(
            status="already_entered",
            student_id=student.id,
            message="Talabgor allaqachon davomatga qo'shilgan",
        )

    # Detektsiya davomida pool ulanishini band qilib turmaymiz.
    db.rollback()
    try:
        face_error = _selfie_face_error(selfie_b64)
    except Exception as e:
        logger.error("cert-attendance yuz detektsiyasi xatoligi: %s", e)
        return BotCertAttendanceResponse(
            status="error",
            student_id=student_id,
            message=f"Suratni tekshirishda xatolik: {e}",
        )
    if face_error:
        return BotCertAttendanceResponse(
            status="no_face", student_id=student_id, message=face_error
        )

    logger.info(
        "Bot cert-attendance: telegram_id=%s, student_id=%s, smena=%s",
        bot.telegram_id,
        student_id,
        session_smena_id,
    )
    result = mark_attendance(
        db,
        bot,
        student_id=student_id,
        session_smena_id=session_smena_id,
        region_id=region_id,
        selfie_b64=selfie_b64,
        verify_score=0,
        is_cert=True,
    )
    return BotCertAttendanceResponse(**result.model_dump())


# ============================================================
# Davomatdan olib tashlash (Find by JShShIR + Remove)
# ============================================================


def _list_students_in_smena_by_jshshir(
    db: Session,
    *,
    jshshir: str,
    session_smena_id: int,
    only_entered: bool,
    region_id: int | None = None,
) -> list[tuple[Student, TestSessionSmena, Zone, Smena, Region]]:
    """JShShIR bo'yicha tanlangan smenadagi talabgorlarni qaytaradi.

    Bir JShShIR bilan bitta smenada bir nechta yozuv bo'lishi mumkin
    (turli fan/guruh kombinatsiyalarda) — shuning uchun list qaytaramiz.

    `region_id` berilsa, faqat shu region kesimida.
    """
    stmt = (
        select(Student, TestSessionSmena, Zone, Smena, Region)
        .join(TestSessionSmena, TestSessionSmena.id == Student.session_smena_id)
        .join(Zone, Zone.id == Student.zone_id)
        .join(Smena, Smena.id == TestSessionSmena.test_smena_id)
        .join(Region, Region.id == Zone.region_id)
        .where(
            Student.imei == jshshir,
            Student.session_smena_id == session_smena_id,
        )
        .order_by(Student.gr_n, Student.sp_n, Student.id)
    )
    if only_entered:
        stmt = stmt.where(Student.is_entered.is_(True))
    if region_id is not None:
        stmt = stmt.where(Region.id == int(region_id))
    return list(db.execute(stmt).all())


def find_by_jshshir(
    db: Session,
    bot: DavomatBot,
    *,
    session_smena_id: int,
    region_id: int | None,
    jshshir: str,
    only_entered: bool,
) -> BotFindByJshshirResponse:
    """Davomatdan olib tashlash flow uchun talabgorlarni topish.

    Faqat tanlangan smenada va (default) `is_entered=True` bo'lganlarni
    qaytaradi. Bir JShShIR bilan bir nechta yozuv chiqsa, foydalanuvchi
    qaysi birini olib tashlashni tanlaydi.
    """
    region_filter = ensure_region_assigned(bot, region_id)

    jshshir = (jshshir or "").strip()
    rows = _list_students_in_smena_by_jshshir(
        db,
        jshshir=jshshir,
        session_smena_id=session_smena_id,
        only_entered=only_entered,
        region_id=region_filter,
    )

    if not rows:
        # Talabgor smenada umuman yo'qmi yoki bor-u davomatga qo'shilmaganmi —
        # foydalanuvchiga ko'rsatadigan farqlash uchun yana bir tekshiruv.
        if only_entered:
            any_rows = _list_students_in_smena_by_jshshir(
                db,
                jshshir=jshshir,
                session_smena_id=session_smena_id,
                only_entered=False,
                region_id=region_filter,
            )
            if any_rows:
                return BotFindByJshshirResponse(
                    status="not_found",
                    message=(
                        "Bu JShShIR shu smenada bor, lekin davomatga qo'shilmagan."
                    ),
                )
        return BotFindByJshshirResponse(
            status="not_found",
            message="Bu JShShIR tanlangan smenada topilmadi.",
        )

    matches = [
        _build_slot(stu, tss, zone, smena, region)
        for stu, tss, zone, smena, region in rows
    ]
    return BotFindByJshshirResponse(status="ok", matches=matches)


def remove_attendance(
    db: Session,
    bot: DavomatBot,
    *,
    student_id: int,
    session_smena_id: int,
    region_id: int | None,
) -> BotRemoveAttendanceResponse:
    """Tasdiqlangan talabgorni davomatdan olib tashlash.

    Faqat `Student.is_entered` `True → False` ga o'zgartiriladi (unga bog'liq
    `is_cert` ham tushadi — u joriy davomatni tavsiflaydi). StudentLog
    yozuvi tegilmaydi — tarixiy ma'lumotlar (first_captured, score, ...) saqlanadi.
    Talabgor keyinroq qayta qo'shilsa, `last_captured`/`last_enter_time` yangilanadi.
    """
    region_filter = ensure_region_assigned(bot, region_id)

    student = db.get(Student, student_id)
    if not student:
        return BotRemoveAttendanceResponse(
            status="not_found", message="Talabgor topilmadi"
        )

    if int(student.session_smena_id) != int(session_smena_id):
        return BotRemoveAttendanceResponse(
            status="not_found",
            student_id=student.id,
            message="Talabgor tanlangan smenaga tegishli emas",
        )

    if region_filter is not None:
        zone = db.get(Zone, student.zone_id) if student.zone_id else None
        if zone is None or int(zone.region_id) != region_filter:
            return BotRemoveAttendanceResponse(
                status="not_found",
                student_id=student.id,
                message="Talabgor tanlangan region kesimida emas",
            )

    if not student.is_entered:
        return BotRemoveAttendanceResponse(
            status="not_entered",
            student_id=student.id,
            message="Talabgor davomatga qo'shilmagan — olib tashlash kerak emas",
        )

    try:
        student.is_entered = False
        student.is_cert = False
        db.commit()
    except Exception as e:
        db.rollback()
        logger.exception("remove-attendance failed: student_id=%s", student_id)
        return BotRemoveAttendanceResponse(
            status="error",
            student_id=student.id,
            message=f"Olib tashlashda xatolik: {e}",
        )

    logger.info(
        "Bot remove-attendance OK: telegram_id=%s, student_id=%s",
        bot.telegram_id,
        student.id,
    )
    return BotRemoveAttendanceResponse(
        status="ok",
        student_id=student.id,
        message="Talabgor davomatdan olib tashlandi",
    )


# ============================================================
# Chetlatish (cheating) — turlar/sabablar lookup va kiritish
# ============================================================


def list_reason_types(db: Session) -> list[BotReasonTypeInfo]:
    """Aktiv chetlatish turlarini qaytarish."""
    rows = (
        db.execute(
            select(ReasonType)
            .where(ReasonType.is_active.is_(True))
            .order_by(ReasonType.key)
        )
        .scalars()
        .all()
    )
    return [
        BotReasonTypeInfo(id=int(r.id), name=r.name, key=int(r.key or 0))
        for r in rows
    ]


def list_reasons(db: Session, reason_type_id: int | None) -> list[BotReasonInfo]:
    """Aktiv sabablarni qaytarish.

    `reason_type_id` berilsa — faqat shu turga tegishli sabablar; aks holda
    barcha aktiv sabablar.
    """
    stmt = select(Reason).where(Reason.is_active.is_(True))
    if reason_type_id is not None:
        stmt = stmt.where(Reason.reason_type_id == reason_type_id)
    stmt = stmt.order_by(Reason.key)
    rows = db.execute(stmt).scalars().all()
    return [
        BotReasonInfo(
            id=int(r.id),
            reason_type_id=int(r.reason_type_id) if r.reason_type_id else None,
            name=r.name,
            key=int(r.key or 0),
        )
        for r in rows
    ]


def _list_students_in_session_by_jshshir(
    db: Session,
    *,
    jshshir: str,
    test_session_id: int,
    exclude_cheating: bool = True,
    region_id: int | None = None,
) -> list[tuple[Student, TestSessionSmena, Zone, Smena, Region]]:
    """JShShIR bo'yicha butun test sessiyasidagi talabgorlarni qaytaradi.

    `exclude_cheating=True` bo'lsa allaqachon chetlatilganlar (is_cheating=True)
    chiqarib tashlanadi. `region_id` berilsa, faqat shu region kesimida.
    """
    stmt = (
        select(Student, TestSessionSmena, Zone, Smena, Region)
        .join(TestSessionSmena, TestSessionSmena.id == Student.session_smena_id)
        .join(Zone, Zone.id == Student.zone_id)
        .join(Smena, Smena.id == TestSessionSmena.test_smena_id)
        .join(Region, Region.id == Zone.region_id)
        .where(
            Student.imei == jshshir,
            TestSessionSmena.test_session_id == test_session_id,
        )
        .order_by(
            TestSessionSmena.day,
            TestSessionSmena.number,
            Student.gr_n,
            Student.sp_n,
            Student.id,
        )
    )
    if exclude_cheating:
        stmt = stmt.where(Student.is_cheating.is_(False))
    if region_id is not None:
        stmt = stmt.where(Region.id == int(region_id))
    return list(db.execute(stmt).all())


def find_for_cheat(
    db: Session,
    bot: DavomatBot,
    *,
    session_id: int,
    region_id: int | None,
    jshshir: str,
) -> BotFindForCheatResponse:
    """JShShIR bo'yicha tanlangan test sessiyasida talabgorlarni topish
    (chetlatish flow).

    Bir JShShIR sessiyada bir nechta yozuvga ega bo'lishi mumkin (turli
    smenalar/fanlar). Bir nechta bo'lsa, foydalanuvchi tanlaydi.
    """
    region_filter = ensure_region_assigned(bot, region_id)

    jshshir = (jshshir or "").strip()

    rows = _list_students_in_session_by_jshshir(
        db,
        jshshir=jshshir,
        test_session_id=int(session_id),
        exclude_cheating=True,
        region_id=region_filter,
    )
    if rows:
        matches = [
            _build_slot(stu, tss, zone, smena, region)
            for stu, tss, zone, smena, region in rows
        ]
        return BotFindForCheatResponse(status="ok", matches=matches)

    # Topilmadi — chetlatilgan yoki umuman yo'qmi farqlash uchun
    any_rows = _list_students_in_session_by_jshshir(
        db,
        jshshir=jshshir,
        test_session_id=int(session_id),
        exclude_cheating=False,
        region_id=region_filter,
    )
    if any_rows:
        # Hammasi allaqachon chetlatilgan
        return BotFindForCheatResponse(
            status="already_cheating",
            message="Bu talabgor allaqachon chetlatilgan.",
        )
    return BotFindForCheatResponse(
        status="not_found",
        message="Bu JShShIR tanlangan test sessiyasida topilmadi.",
    )


def create_cheating(
    db: Session,
    bot: DavomatBot,
    *,
    student_id: int,
    session_id: int,
    region_id: int | None,
    reason_id: int,
    user_id: int,
) -> BotCheatResponse:
    """Talabgorni chetlatish (rasmsiz).

    Desktop bulk endpoint bilan bir xil semantika:
      - `CheatingLog` yaratadi: `student_id` (UNIQUE), `reason_id`, `user_id`
        (bot kanalida — API key egasi; Mini App'da — sozlangan xizmat
        foydalanuvchisi). `image_path=None` — rasmsiz.
      - `Student.is_cheating=True`, `Student.is_blacklist=True`,
        `Student.is_entered=True` (chetlatilgan ham binoga kelgan deb
        hisoblanadi — statistikada Keldi'da turishi uchun).
      - `StudentBlacklist`ga (imei, description=reason.name) insert qilinadi
        (imei UNIQUE — faqat birinchi martagina, idempotent).

    `student_id` allaqachon chetlatilgan bo'lsa, `already_cheating`
    qaytariladi (idempotent — yangi yozuv qo'shilmaydi).
    """
    region_filter = ensure_region_assigned(bot, region_id)

    student = db.get(Student, student_id)
    if not student:
        return BotCheatResponse(status="not_found", message="Talabgor topilmadi")

    # Talabgorning shu sessiyaga tegishliligini tekshirish — ID-spoof himoyasi.
    tss = db.get(TestSessionSmena, student.session_smena_id)
    if tss is None or int(tss.test_session_id) != int(session_id):
        return BotCheatResponse(
            status="wrong_session",
            student_id=student.id,
            message="Talabgor tanlangan test sessiyasiga tegishli emas",
        )

    if region_filter is not None:
        zone = db.get(Zone, student.zone_id) if student.zone_id else None
        if zone is None or int(zone.region_id) != region_filter:
            return BotCheatResponse(
                status="wrong_session",
                student_id=student.id,
                message="Talabgor tanlangan region kesimida emas",
            )

    reason = db.get(Reason, reason_id)
    if reason is None or not reason.is_active:
        return BotCheatResponse(
            status="invalid_reason",
            student_id=student.id,
            message="Tanlangan sabab topilmadi yoki aktiv emas",
        )

    if student.is_cheating:
        # Mavjud yozuvni qaytaramiz (idempotent)
        existing = db.execute(
            select(CheatingLog).where(CheatingLog.student_id == student.id)
        ).scalar()
        return BotCheatResponse(
            status="already_cheating",
            student_id=student.id,
            log_id=int(existing.id) if existing else None,
            message="Talabgor allaqachon chetlatilgan",
        )

    try:
        log = CheatingLog(
            student_id=student.id,
            reason_id=int(reason.id),
            user_id=int(user_id),
            image_path=None,
        )
        db.add(log)
        student.is_cheating = True
        student.is_blacklist = True
        # Chetlatilgan ham binoga kelgan deb hisoblanadi — statistikada
        # Keldi'da turishi uchun is_entered=True qilamiz.
        if not student.is_entered:
            student.is_entered = True

        # StudentBlacklist — imei UNIQUE; faqat birinchi martagina insert
        # qilinadi (keyingi chetlatishlarda tegilmaydi). Imei student'dan
        # olinadi — klient bu yerda alohida JShShIR yubormaydi.
        imei = student.imei
        if imei:
            exists_bl = db.execute(
                select(StudentBlacklist.id).where(StudentBlacklist.imei == imei)
            ).scalar()
            if exists_bl is None:
                db.add(
                    StudentBlacklist(
                        imei=imei,
                        description=reason.name,
                    )
                )

        db.flush()
        db.commit()
        db.refresh(log)
    except Exception as e:
        db.rollback()
        logger.exception(
            "create_cheating failed: student_id=%s reason_id=%s",
            student_id,
            reason_id,
        )
        return BotCheatResponse(
            status="error",
            student_id=student.id,
            message=f"Chetlatishda xatolik: {e}",
        )

    logger.info(
        "Chetlatish OK: telegram_id=%s, student_id=%s, reason_id=%s, log_id=%s",
        bot.telegram_id,
        student.id,
        reason.id,
        log.id,
    )
    return BotCheatResponse(
        status="ok",
        student_id=student.id,
        log_id=int(log.id),
        message="Talabgor chetlatildi",
    )
