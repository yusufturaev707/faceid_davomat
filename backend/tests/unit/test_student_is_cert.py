"""`Student.is_cert` — yuz tekshiruvisiz, JShShIR bo'yicha davomatga qo'shilganlar.

Yo'llar: desktop «JShShIR» oynasi (`bulk_create_student_logs`, `is_cert=True`) va
Mini App «JShShIR + rasm» (`cert_lookup` → `cert_attendance`). Davomatdan olish
bayroqni tushiradi; admin ro'yxati uni filtrlaydi.

DB — kerakli jadvallar bilan in-memory SQLite. `student_logs.ip_address` INET —
SQLite'da yaratilmaydi, shuning uchun jadval shu yerda TEXT ustun bilan quriladi
(ORM xuddi shu nomdagi jadval/ustunlarga yozadi).
"""

import base64
from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import Column, Integer, MetaData, String, Table, create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.crud.student import (
    bulk_create_student_logs,
    get_students_paginated,
    remove_student_attendance,
    update_student,
)
from app.db.base import Base
from app.models.gender import Gender
from app.models.region import Region
from app.models.session_state import SessionState
from app.models.smena import Smena
from app.models.student import Student
from app.models.student_log import StudentLog
from app.models.student_ps_data import StudentPsData
from app.models.test import Test as TestModel
from app.models.test_session import TestSession as SessionModel
from app.models.test_session_smena import TestSessionSmena as SessionSmenaModel
from app.models.zone import Zone
from app.schemas.student import StudentLogBulkItem, StudentUpdate
from app.services import davomat_bot_service as svc
from app.services import proctoring_booking

DAY = date(2026, 12, 1)
DB_PHOTO = b"\xff\xd8bazadagi-rasm-otasi"
SELFIE_B64 = base64.b64encode(b"\xff\xd8nomzod-surati").decode()
OPERATOR = SimpleNamespace(telegram_id=700100200, allowed_region_ids={1})


def _create_student_logs(engine) -> None:
    md = MetaData()
    cols = []
    for c in StudentLog.__table__.columns:
        if c.name == "id":
            # SQLite: faqat INTEGER PRIMARY KEY avtomatik id oladi (BIGINT emas).
            cols.append(Column("id", Integer, primary_key=True))
        elif c.name == "ip_address":
            cols.append(Column("ip_address", String(45)))
        else:
            default = c.server_default.arg if c.server_default is not None else None
            cols.append(Column(c.name, c.type, nullable=c.nullable, server_default=default))
    Table(StudentLog.__tablename__, md, *cols)
    md.create_all(engine)


def jshshir(sid: int) -> str:
    return f"3{sid:013d}"


@pytest.fixture
def db(monkeypatch):
    # Davomatdan keyingi Proctoring broni — bu testlarga aloqasiz.
    monkeypatch.setattr(proctoring_booking, "enqueue_seat_booking", lambda *_a, **_k: None)
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    tables = [
        m.__table__
        for m in (Gender, Region, Zone, Smena, SessionState, TestModel, SessionModel,
                  SessionSmenaModel, Student, StudentPsData)
    ]
    Base.metadata.create_all(engine, tables=tables)
    _create_student_logs(engine)
    with Session(engine) as s:
        s.add_all([
            SessionState(id=1, name="Faol", key=4),
            Region(id=1, name="Toshkent sh.", number=1, s_number=1, k_number=1),
            Region(id=2, name="Andijon", number=2, s_number=2, k_number=2),
            Zone(id=1, region_id=1, name="1-bino", number=1),
            Zone(id=2, region_id=2, name="Andijon binosi", number=1),
            Smena(id=1, name="1-smena", number=1),
            Smena(id=2, name="2-smena", number=2),
            TestModel(id=1, name="DTM", key="dtm"),
            SessionModel(id=1, hash_key="a", test_state_id=1, test_id=1, name="S1",
                         number=1, start_date=DAY, finish_date=DAY),
            SessionSmenaModel(id=1, test_session_id=1, test_smena_id=1, day=DAY),
            SessionSmenaModel(id=2, test_session_id=1, test_smena_id=2, day=DAY),
        ])
        s.flush()
        rows = [
            # (id, smena, zone, extra)
            (1, 1, 1, {}),
            (2, 1, 1, {"is_entered": True}),
            (3, 1, 1, {"is_applied": True, "desc_apply": "Pulni qaytarish"}),
            (4, 2, 1, {}),          # boshqa smena
            (5, 1, 2, {}),          # boshqa viloyat
        ]
        for sid, ss, zone, extra in rows:
            s.add(Student(id=sid, session_smena_id=ss, zone_id=zone, last_name=f"Familiya{sid}",
                          first_name="Ism", middle_name="Ota", imei=jshshir(sid),
                          e_date=DAY, **extra))
        s.add(StudentPsData(id=1, student_id=1, ps_ser="AD", ps_num="1234567", ps_img=DB_PHOTO))
        s.commit()
        yield s


def _bulk(db, sid, **kw):
    item = StudentLogBulkItem(client_entry_id=10, student_id=sid, score=0,
                              is_check_hand=True, **kw)
    return bulk_create_student_logs(db, [item], user_id=1)


# ── Desktop: `/students/logs/bulk` ─────────────────────────────────


def test_desktop_jshshir_entry_sets_is_cert_and_resend_keeps_it(db):
    assert _bulk(db, 1, is_cert=True)[0].status == "ok"
    stu = db.get(Student, 1)
    assert stu.is_entered and stu.is_cert
    # Keyingi oddiy qayta yuborish (eski client yoki kamera yangilanishi) o'chirmaydi.
    _bulk(db, 1)
    assert db.get(Student, 1).is_cert is True


def test_regular_entry_is_not_cert(db):
    _bulk(db, 1)
    stu = db.get(Student, 1)
    assert stu.is_entered and not stu.is_cert


def test_old_client_payload_without_field_defaults_to_false():
    assert StudentLogBulkItem(student_id=1).is_cert is False


# ── Davomatdan olish va admin tahriri bayroqni tushiradi ───────────


def test_remove_attendance_clears_is_cert(db):
    _bulk(db, 1, is_cert=True)
    student, was_entered = remove_student_attendance(db, 1)
    assert was_entered and not student.is_entered and not student.is_cert


def test_admin_update_not_entered_clears_is_cert(db):
    _bulk(db, 1, is_cert=True)
    update_student(db, 1, StudentUpdate(subject_name="Fizika"))
    assert db.get(Student, 1).is_cert is True       # davomatga tegilmadi — qoladi
    update_student(db, 1, StudentUpdate(is_entered=False))
    assert db.get(Student, 1).is_cert is False


def test_bot_remove_attendance_clears_is_cert(db):
    _bulk(db, 1, is_cert=True)
    r = svc.remove_attendance(db, OPERATOR, student_id=1, session_smena_id=1, region_id=1)
    assert r.status == "ok"
    assert db.get(Student, 1).is_cert is False


# ── Admin ro'yxati filtri ──────────────────────────────────────────


def test_admin_list_filters_and_returns_is_cert(db):
    _bulk(db, 1, is_cert=True)
    _bulk(db, 4)
    items, total = get_students_paginated(db, is_cert=True)
    assert total == 1 and [it["id"] for it in items] == [1]
    assert items[0]["is_cert"] is True
    items, total = get_students_paginated(db, is_cert=False)
    assert 1 not in {it["id"] for it in items} and total == 4


# ── Mini App «JShShIR + rasm» ──────────────────────────────────────


def _lookup(db, sid, **kw):
    params = dict(session_id=1, session_smena_id=1, region_id=1, jshshir=jshshir(sid))
    params.update(kw)
    return svc.cert_lookup(db, OPERATOR, **params)


def test_cert_lookup_returns_slot_and_db_photo(db):
    r = _lookup(db, 1)
    assert r.status == "in_smena" and r.can_attend
    assert r.slot.student_id == 1 and r.fio == "Familiya1 Ism Ota"
    assert base64.b64decode(r.photo_b64) == DB_PHOTO


def test_cert_lookup_rules_match_face_verify(db):
    entered = _lookup(db, 2)
    assert entered.status == "in_smena" and not entered.can_attend
    assert _lookup(db, 3).status == "applied"
    other_smena = _lookup(db, 4)
    assert other_smena.status == "wrong_slot" and other_smena.slot.student_id == 4
    assert _lookup(db, 5).status == "wrong_slot"      # boshqa viloyat — shu regionda yo'q
    assert _lookup(db, 99).status == "not_in_session"
    assert _lookup(db, 1, session_id=2).status == "error"


def test_cert_lookup_region_must_be_assigned(db):
    with pytest.raises(HTTPException) as exc:
        _lookup(db, 5, region_id=2)
    assert exc.value.status_code == 403


def _attend(db, sid, monkeypatch, face_error=None, **kw):
    monkeypatch.setattr(svc, "_selfie_face_error", lambda _b64: face_error)
    params = dict(student_id=sid, session_smena_id=1, region_id=1,
                  jshshir=jshshir(sid), selfie_b64=SELFIE_B64)
    params.update(kw)
    return svc.cert_attendance(db, OPERATOR, **params)


def test_cert_attendance_marks_entered_with_selfie(db, monkeypatch):
    r = _attend(db, 1, monkeypatch)
    assert r.status == "ok" and r.student_id == 1
    db.expire_all()
    stu = db.get(Student, 1)
    assert stu.is_entered and stu.is_cert
    log = db.execute(select(StudentLog).where(StudentLog.student_id == 1)).scalar_one()
    assert log.is_check_hand and log.score == 0
    assert log.first_captured == base64.b64decode(SELFIE_B64)


def test_cert_attendance_requires_face_in_selfie(db, monkeypatch):
    r = _attend(db, 1, monkeypatch, face_error="Suratda yuz aniqlanmadi.")
    assert r.status == "no_face" and r.message == "Suratda yuz aniqlanmadi."
    db.expire_all()
    stu = db.get(Student, 1)
    assert not stu.is_entered and not stu.is_cert


def test_cert_attendance_refuses_before_face_detection(db, monkeypatch):
    def boom(_b64):
        raise AssertionError("arzon tekshiruvdan oldin detektsiya chaqirilmasin")

    monkeypatch.setattr(svc, "_selfie_face_error", boom)
    base = dict(session_smena_id=1, region_id=1, selfie_b64=SELFIE_B64)
    assert svc.cert_attendance(db, OPERATOR, student_id=1, jshshir=jshshir(2), **base).status == "not_found"
    assert svc.cert_attendance(db, OPERATOR, student_id=4, jshshir=jshshir(4), **base).status == "not_found"
    assert svc.cert_attendance(db, OPERATOR, student_id=2, jshshir=jshshir(2), **base).status == "already_entered"


def test_cert_attendance_keeps_mark_attendance_rules(db, monkeypatch):
    assert _attend(db, 3, monkeypatch).status == "applied"
    assert _attend(db, 5, monkeypatch).status == "not_found"   # boshqa viloyat
    assert db.get(Student, 3).is_cert is False
