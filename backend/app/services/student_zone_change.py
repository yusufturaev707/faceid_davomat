"""«Hududni o'zgartirish» — boshqa binoga kelgan nomzodni operator slotiga ko'chirish.

Desktop 1x1 oynasida operator JShShIR kiritib «Hududni o'zgartirish» bosadi:
nomzodning shu test sessiyasidagi qatori operatorning sahifasidagi bino
(`zone_id`) + smena (`session_smena_id`) ga ko'chiriladi, guruhi
`CHANGED_ZONE_GROUP` (999) bo'ladi. Desktop javobdagi qatorlarni lokal bazaga
yozib, smena embeddinglarini qayta yuklaydi — nomzod realtime Face ID'da
taniladi.

Qaysi qator ko'chiriladi (`pick_rows`): bir JShShIR sessiyada bir necha
qatorda bo'lishi mumkin — bitta slotda turli fanlar, yoki turli kun/smenalar.
Slot = (session_smena_id, zone_id); bitta slotning hamma qatorlari BIRGA
ko'chadi (fanlar ajralib qolmasin). Slot ustuvorlik bilan tanlanadi: aynan shu
smena (faqat bino boshqa) → shu kun → istalgan; har darajada bitta slot
bo'lishi shart, ikkita bo'lsa qaysi imtihonga kelgani noma'lum — rad etiladi.

Rad etiladi (davomat tarixi buzilmasin): ariza bergan, chetlatilgan yoki
o'sha binoda allaqachon davomatdan o'tgan qator. Qamrov: maqsad bino
foydalanuvchi viloyatida bo'lishi shart; manba esa istalgan viloyatda —
funksiyaning ma'nosi aynan boshqa hududdan kelgan nomzodni qabul qilish.

Proctoring: ko'chirilgan qatorda `proctoring_schedule_id=None`, `sp_n=0` —
eski kompyuter raqami boshqa binoniki (yangi binoda u band bo'lishi va
`uq_students_smena_zone_pc` ga urilishi mumkin edi), bron ham eski binoning
sessiyasiga ketardi. «Kompyuterlarni biriktirish» qayta ishga tushirilsa,
nomzod yangi binoda joy oladi.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.student import Student
from app.models.test_session import TestSession
from app.models.test_session_smena import TestSessionSmena
from app.models.zone import Zone

logger = logging.getLogger("faceid.services.student_zone_change")

# Ko'chirilgan nomzodlar guruhi — guruh ekranida va ro'yxatlarda ajralib turadi.
CHANGED_ZONE_GROUP = 999

STATUS_CHANGED = "changed"
STATUS_ALREADY_HERE = "already_here"


class ZoneChangeError(Exception):
    """Ko'chirib bo'lmaydi — endpoint `status_code` + `detail` bilan qaytaradi."""

    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


@dataclass(frozen=True)
class RowView:
    """`pick_rows` uchun qatorning kerakli maydonlari (DB'siz test qilinadi)."""

    id: int
    session_smena_id: int
    zone_id: int
    day: date | None
    is_entered: bool = False
    is_cheating: bool = False
    is_applied: bool = False
    desc_apply: str | None = None

    @property
    def slot(self) -> tuple[int, int]:
        return (self.session_smena_id, self.zone_id)


@dataclass
class Decision:
    status: str  # STATUS_CHANGED | STATUS_ALREADY_HERE
    rows: list[RowView] = field(default_factory=list)

    @property
    def slot(self) -> tuple[int, int]:
        return self.rows[0].slot


def _reject_applied(rows: list[RowView]) -> None:
    applied = next((r for r in rows if r.is_applied), None)
    if applied is not None:
        reason = (applied.desc_apply or "").strip()
        raise ZoneChangeError(
            409,
            f"Talabgor ariza bergan — testga kiritilmaydi: {reason}"
            if reason
            else "Talabgor ariza bergan — testga kiritilmaydi",
        )


def pick_rows(
    rows: list[RowView],
    *,
    target_smena_id: int,
    target_zone_id: int,
    target_day: date | None,
) -> Decision:
    """Qaysi qatorlar ko'chirilishini hal qiladi (sof funksiya).

    `rows` — JShShIR'ning shu test sessiyasidagi barcha qatorlari.
    Maqsad slotda qatori bo'lsa — `already_here` (qayta urinish idempotent:
    server yozib, javob desktop'ga yetmagan bo'lsa ham ma'lumot qaytadi).
    """
    if not rows:
        raise ZoneChangeError(404, "Talabgor bu test sessiyasida topilmadi")

    target = (target_smena_id, target_zone_id)
    here = [r for r in rows if r.slot == target]
    if here:
        _reject_applied(here)
        return Decision(STATUS_ALREADY_HERE, here)

    def _single_slot(candidates: list[RowView]) -> list[RowView] | None:
        slots = {r.slot for r in candidates}
        if not slots:
            return None
        if len(slots) > 1:
            raise ZoneChangeError(
                409,
                "Talabgor bu testda bir nechta bino/smenada ro'yxatda — qaysi "
                "imtihonga kelgani aniq emas. Admin orqali hal qiling.",
            )
        return candidates

    chosen = (
        _single_slot([r for r in rows if r.session_smena_id == target_smena_id])
        or _single_slot([r for r in rows if target_day and r.day == target_day])
        or _single_slot(rows)
    )
    assert chosen  # rows bo'sh emas — oxirgi daraja albatta tanlaydi

    _reject_applied(chosen)
    if any(r.is_cheating for r in chosen):
        raise ZoneChangeError(
            409, "Talabgor chetlatilgan — hududini o'zgartirib bo'lmaydi"
        )
    if any(r.is_entered for r in chosen):
        raise ZoneChangeError(
            409,
            "Talabgor o'z binosida allaqachon davomatdan o'tgan — avval u yerda "
            "davomatdan olinsin",
        )
    return Decision(STATUS_CHANGED, chosen)


def slot_info(db: Session, session_smena_id: int, zone_id: int) -> dict:
    """Slot tavsifi — 1x1 oynasidagi `MatchedSlot` bilan bir xil kalitlar."""
    tss = db.get(TestSessionSmena, session_smena_id)
    zone = db.get(Zone, zone_id)
    smena = tss.smena if tss is not None else None
    region = zone.region if zone is not None else None
    return {
        "session_smena_id": session_smena_id,
        "zone_id": zone_id,
        "test_day": tss.day.isoformat() if (tss and tss.day) else None,
        "sm_number": smena.number if smena is not None else None,
        "region_name": region.name if region is not None else None,
        "zone_name": zone.name if zone is not None else None,
    }


@dataclass
class ZoneChangeResult:
    status: str
    student_ids: list[int]
    from_slot: dict | None
    to_slot: dict


def change_student_zone(
    db: Session,
    *,
    imei: str,
    session_smena_id: int,
    zone_id: int,
    user_id: int | None = None,
) -> ZoneChangeResult:
    """Nomzodni (`imei`) maqsad slotga ko'chiradi va commit qiladi.

    Maqsad bino foydalanuvchi qamrovida ekanini chaqiruvchi (endpoint)
    tekshiradi. Qatorlar `FOR UPDATE` bilan qulflanadi — ikki operator bir
    vaqtda bossa, ikkinchisi birinchisining natijasini (`already_here`) ko'radi.
    """
    tss = db.get(TestSessionSmena, session_smena_id)
    if tss is None:
        raise ZoneChangeError(404, "Smena topilmadi")
    zone = db.get(Zone, zone_id)
    if zone is None:
        raise ZoneChangeError(404, "Bino topilmadi")
    session = db.get(TestSession, tss.test_session_id)
    # `is_active` faqat key=4 (faol) holatda True: yuklash/embedding paytida
    # qatorlarni ko'chirish ishlayotgan Celery vazifalariga xalaqit beradi.
    if session is None or not session.is_active:
        raise ZoneChangeError(409, "Test sessiyasi faol holatda emas")
    if not tss.is_active:
        raise ZoneChangeError(409, "Tanlangan smena faol emas")

    students = db.execute(
        select(Student, TestSessionSmena.day)
        .join(TestSessionSmena, TestSessionSmena.id == Student.session_smena_id)
        .where(
            Student.imei == imei,
            TestSessionSmena.test_session_id == tss.test_session_id,
        )
        .order_by(Student.id)
        .with_for_update(of=Student)
    ).all()
    by_id = {stu.id: stu for stu, _day in students}
    views = [
        RowView(
            id=stu.id,
            session_smena_id=stu.session_smena_id,
            zone_id=stu.zone_id,
            day=day,
            is_entered=bool(stu.is_entered),
            is_cheating=bool(stu.is_cheating),
            is_applied=bool(stu.is_applied),
            desc_apply=stu.desc_apply,
        )
        for stu, day in students
    ]

    try:
        decision = pick_rows(
            views,
            target_smena_id=session_smena_id,
            target_zone_id=zone_id,
            target_day=tss.day,
        )
    except ZoneChangeError:
        db.rollback()  # FOR UPDATE qulfini bo'shatish
        raise

    to_slot = slot_info(db, session_smena_id, zone_id)
    ids = [r.id for r in decision.rows]
    if decision.status == STATUS_ALREADY_HERE:
        db.rollback()
        return ZoneChangeResult(STATUS_ALREADY_HERE, ids, None, to_slot)

    from_slot = slot_info(db, *decision.slot)
    for row_id in ids:
        stu = by_id[row_id]
        if not stu.is_changed_zone:
            # Asl bino — keyingi ko'chirishlarda ham o'zgarmaydi.
            stu.last_zone = stu.zone_id
        stu.is_changed_zone = True
        stu.changed_zone = zone_id
        stu.zone_id = zone_id
        stu.session_smena_id = session_smena_id
        stu.e_date = tss.day
        stu.gr_n = CHANGED_ZONE_GROUP
        stu.sp_n = 0
        stu.proctoring_schedule_id = None
    db.commit()

    logger.info(
        "Hudud o'zgartirildi: user_id=%s imei=***%s qatorlar=%s "
        "smena %s→%s, bino %s→%s",
        user_id,
        imei[-4:],
        ids,
        from_slot["session_smena_id"],
        session_smena_id,
        from_slot["zone_id"],
        zone_id,
    )
    return ZoneChangeResult(STATUS_CHANGED, ids, from_slot, to_slot)
