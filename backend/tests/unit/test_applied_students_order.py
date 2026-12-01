"""`GET /students/applied` — ariza berganlar tartibi: sana → smena → bino → F.I.Sh.

Desktop «Ariza» jadvali qatorlarni o'zi saralamaydi, shuning uchun tartib shu
endpoint'da kafolatlanadi."""

from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api.v1.endpoints.student import list_applied_students
from app.db.base import Base
from app.models.gender import Gender
from app.models.region import Region
from app.models.session_state import SessionState
from app.models.smena import Smena
from app.models.student import Student
from app.models.student_ps_data import StudentPsData
from app.models.test import Test as TestModel
from app.models.test_session import TestSession as SessionModel
from app.models.test_session_smena import TestSessionSmena as SessionSmenaModel
from app.models.zone import Zone

D1 = date(2026, 11, 12)
D2 = date(2026, 11, 13)


@pytest.fixture
def db():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    tables = [
        m.__table__
        for m in (Gender, Region, Zone, Smena, SessionState, TestModel, SessionModel,
                  SessionSmenaModel, Student, StudentPsData)
    ]
    Base.metadata.create_all(engine, tables=tables)
    with Session(engine) as s:
        s.add_all([
            SessionState(id=1, name="Faol", key=4),
            Region(id=1, name="Toshkent sh.", number=2, s_number=1, k_number=1),
            Region(id=2, name="Andijon", number=1, s_number=2, k_number=2),
            # Bino tartibi raqam bo'yicha: "B bino" (1) "A bino" (2) dan oldin.
            Zone(id=1, region_id=1, name="A bino", number=2),
            Zone(id=2, region_id=1, name="B bino", number=1),
            Zone(id=3, region_id=2, name="Andijon binosi", number=1),
            # Smena tartibi raqam bo'yicha, id bo'yicha emas.
            Smena(id=1, name="2-smena", number=2),
            Smena(id=2, name="1-smena", number=1),
            TestModel(id=1, name="DTM", key="dtm"),
            SessionModel(id=1, hash_key="a", test_state_id=1, test_id=1, name="S1",
                         number=1, start_date=D1, finish_date=D2),
            SessionModel(id=2, hash_key="b", test_state_id=1, test_id=1, name="S2",
                         number=2, start_date=D1, finish_date=D2),
            SessionSmenaModel(id=1, test_session_id=1, test_smena_id=1, day=D1),  # 2-smena
            SessionSmenaModel(id=2, test_session_id=1, test_smena_id=2, day=D1),  # 1-smena
            SessionSmenaModel(id=3, test_session_id=1, test_smena_id=2, day=D2),
            SessionSmenaModel(id=4, test_session_id=2, test_smena_id=2, day=D1),
        ])
        s.flush()
        rows = [
            # (id, smena, zone, sana, familiya, ism, otasi, ariza)
            (1, 3, 2, D2, "Aliyev", "Ali", "Vali", True),
            (2, 1, 1, D1, "Aliyev", "Ali", "Vali", True),
            (3, 2, 1, D1, "Zokirov", "Bek", "", True),
            (4, 2, 2, D1, "Yusupov", "Said", "", True),
            (5, 2, 2, D1, "Karimov", "Olim", "Sobir", True),
            (6, 2, 2, D1, "Karimov", "Olim", "Anvar", True),
            (7, 2, 2, D1, "Aliyev", "Ali", "Vali", False),   # ariza bermagan
            (8, 2, 3, D1, "Aliyev", "Ali", "Vali", True),    # boshqa viloyat
            (9, 4, 2, D1, "Aliyev", "Ali", "Vali", True),    # boshqa test sessiyasi
        ]
        for sid, ss, zone, day, last, first, middle, applied in rows:
            s.add(Student(id=sid, session_smena_id=ss, zone_id=zone, last_name=last,
                          first_name=first, middle_name=middle, imei=f"3{sid:013d}",
                          e_date=day, is_applied=applied))
        s.commit()
        yield s


def test_ordered_by_date_smena_zone_then_name(db):
    resp = list_applied_students(
        session_smena_id=1, db=db, current_user=SimpleNamespace(region_id=1),
    )
    # 12-noyabr: 1-smena (B bino: Karimov Anvar, Karimov Sobir, Yusupov; A bino: Zokirov),
    # keyin 2-smena (A bino); 13-noyabr oxirida.
    assert [it.id for it in resp.items] == [6, 5, 4, 3, 2, 1]
    assert resp.total == 6
    assert [(it.smena_name, it.zone_name) for it in resp.items[:4]] == [
        ("1-smena", "B bino"), ("1-smena", "B bino"), ("1-smena", "B bino"),
        ("1-smena", "A bino"),
    ]
    assert resp.items[-1].test_date == D2.isoformat()


def test_user_without_region_is_rejected(db):
    with pytest.raises(HTTPException) as exc:
        list_applied_students(
            session_smena_id=1, db=db, current_user=SimpleNamespace(region_id=None),
        )
    assert exc.value.status_code == 400
