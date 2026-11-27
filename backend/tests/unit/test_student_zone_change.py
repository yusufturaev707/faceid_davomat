"""«Hududni o'zgartirish»: qator tanlash qoidalari va ko'chirishda yoziladigan maydonlar."""

from datetime import date
from types import SimpleNamespace

import pytest

# Modul orqali: `Test*` nomli klassni import qilsak pytest uni test deb yig'adi.
import app.models.test_session as m_session
import app.models.test_session_smena as m_smena
from app.models.zone import Zone
from app.services import student_zone_change as svc
from app.services.student_zone_change import (
    CHANGED_ZONE_GROUP,
    STATUS_ALREADY_HERE,
    STATUS_CHANGED,
    RowView,
    ZoneChangeError,
    pick_rows,
)

D1, D2, D3 = date(2026, 11, 27), date(2026, 11, 28), date(2026, 11, 29)
TARGET = dict(target_smena_id=100, target_zone_id=5, target_day=D1)


def row(id, smena, zone, day=D1, **kw):
    return RowView(id=id, session_smena_id=smena, zone_id=zone, day=day, **kw)


def test_not_in_session():
    with pytest.raises(ZoneChangeError) as e:
        pick_rows([], **TARGET)
    assert e.value.status_code == 404


def test_same_smena_other_zone_moves_all_subject_rows_together():
    rows = [row(1, 100, 7), row(2, 100, 7)]  # bitta slot, ikki fan
    d = pick_rows(rows, **TARGET)
    assert d.status == STATUS_CHANGED
    assert [r.id for r in d.rows] == [1, 2]


def test_already_in_target_slot_is_idempotent():
    d = pick_rows([row(1, 100, 5, is_entered=True)], **TARGET)
    assert d.status == STATUS_ALREADY_HERE
    assert [r.id for r in d.rows] == [1]


def test_same_smena_beats_same_day_and_other_days():
    rows = [row(1, 101, 7, D1), row(2, 100, 8, D1), row(3, 200, 7, D2)]
    assert [r.id for r in pick_rows(rows, **TARGET).rows] == [2]


def test_same_day_beats_other_day():
    # Ertalabki smenaga yozilgan, kechki smenaga kelgan; ertangi imtihon tegilmaydi.
    rows = [row(1, 101, 7, D1), row(2, 200, 7, D2)]
    assert [r.id for r in pick_rows(rows, **TARGET).rows] == [1]


def test_only_other_day_single_slot_is_taken():
    assert [r.id for r in pick_rows([row(1, 300, 7, D3)], **TARGET).rows] == [1]


def test_two_slots_on_same_level_is_ambiguous():
    rows = [row(1, 101, 7, D1), row(2, 102, 8, D1)]
    with pytest.raises(ZoneChangeError) as e:
        pick_rows(rows, **TARGET)
    assert e.value.status_code == 409


def test_two_other_days_is_ambiguous():
    with pytest.raises(ZoneChangeError):
        pick_rows([row(1, 200, 7, D2), row(2, 300, 7, D3)], **TARGET)


@pytest.mark.parametrize(
    "flags, text",
    [
        ({"is_applied": True, "desc_apply": "Pul qaytarish"}, "Pul qaytarish"),
        ({"is_cheating": True}, "chetlatilgan"),
        ({"is_entered": True}, "davomatdan o'tgan"),
    ],
)
def test_history_rows_are_not_moved(flags, text):
    with pytest.raises(ZoneChangeError) as e:
        pick_rows([row(1, 100, 7, **flags)], **TARGET)
    assert e.value.status_code == 409
    assert text in e.value.detail


def test_applied_in_target_slot_is_rejected_too():
    with pytest.raises(ZoneChangeError):
        pick_rows([row(1, 100, 5, is_applied=True)], **TARGET)


# ── change_student_zone: soxta sessiya bilan yoziladigan maydonlar ──


def _student(id, smena, zone, **kw):
    base = dict(
        id=id, session_smena_id=smena, zone_id=zone, imei="12345678901234",
        gr_n=3, sp_n=17, e_date=D1, proctoring_schedule_id=42,
        is_entered=False, is_cheating=False, is_applied=False, desc_apply=None,
        is_changed_zone=False, last_zone=None, changed_zone=None,
    )
    base.update(kw)
    return SimpleNamespace(**base)


class FakeDb:
    def __init__(self, students, *, session_active=True, smena_day=D2):
        self.students = students
        self.committed = self.rolled_back = 0
        smena = SimpleNamespace(number=2)
        self.objects = {
            (m_smena.TestSessionSmena, 100): SimpleNamespace(
                id=100, test_session_id=1, day=smena_day, is_active=True, smena=smena
            ),
            (m_smena.TestSessionSmena, 101): SimpleNamespace(
                id=101, test_session_id=1, day=D1, is_active=True, smena=smena
            ),
            (m_session.TestSession, 1): SimpleNamespace(id=1, is_active=session_active),
            (Zone, 5): SimpleNamespace(id=5, name="Yangi bino", region=SimpleNamespace(name="Toshkent")),
            (Zone, 7): SimpleNamespace(id=7, name="Eski bino", region=SimpleNamespace(name="Samarqand")),
        }

    def get(self, model, pk):
        return self.objects.get((model, pk))

    def execute(self, _stmt):
        days = {100: self.objects[(m_smena.TestSessionSmena, 100)].day, 101: D1}
        rows = [(s, days[s.session_smena_id]) for s in self.students]
        return SimpleNamespace(all=lambda: rows)

    def commit(self):
        self.committed += 1

    def rollback(self):
        self.rolled_back += 1


def _change(db):
    return svc.change_student_zone(
        db, imei="12345678901234", session_smena_id=100, zone_id=5, user_id=9
    )


def test_change_writes_new_slot_and_audit_fields():
    s = _student(1, 101, 7)
    db = FakeDb([s])
    res = _change(db)
    assert res.status == STATUS_CHANGED and res.student_ids == [1]
    assert (s.session_smena_id, s.zone_id, s.e_date) == (100, 5, D2)
    assert s.gr_n == CHANGED_ZONE_GROUP
    # Eski binoning kompyuter raqami va broni olib tashlanadi.
    assert (s.sp_n, s.proctoring_schedule_id) == (0, None)
    assert (s.is_changed_zone, s.last_zone, s.changed_zone) == (True, 7, 5)
    assert res.from_slot["zone_name"] == "Eski bino"
    assert res.to_slot["region_name"] == "Toshkent"
    assert db.committed == 1


def test_second_move_keeps_original_zone():
    s = _student(1, 101, 6, is_changed_zone=True, last_zone=7, changed_zone=6)
    db = FakeDb([s])
    db.objects[(Zone, 6)] = SimpleNamespace(id=6, name="Oraliq", region=None)
    _change(db)
    assert (s.last_zone, s.changed_zone, s.zone_id) == (7, 5, 5)


def test_already_here_writes_nothing():
    s = _student(1, 100, 5)
    db = FakeDb([s])
    res = _change(db)
    assert res.status == STATUS_ALREADY_HERE
    assert db.committed == 0 and s.gr_n == 3


def test_inactive_session_is_refused():
    with pytest.raises(ZoneChangeError) as e:
        _change(FakeDb([_student(1, 101, 7)], session_active=False))
    assert e.value.status_code == 409


def test_refusal_releases_row_lock():
    db = FakeDb([_student(1, 101, 7, is_entered=True)])
    with pytest.raises(ZoneChangeError):
        _change(db)
    assert db.rolled_back == 1 and db.committed == 0
