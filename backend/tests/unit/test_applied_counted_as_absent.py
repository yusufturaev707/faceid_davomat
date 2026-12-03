"""Arizali (`is_applied=True`) talabgor statistikada «Kelmadi» sifatida sanaladi.

Arizali nomzod davomatga kiritilmaydi (Face ID/`mark-attendance` rad etadi),
lekin hisobdan chiqarilmaydi: u kelishi kerak bo'lgan, kelmagan talabgor.
Barcha hisoblar bir xil son berishi shart — `/statistics` (va uning Excel'i),
Mini App statistikasi, «Kelmaganlar» Excel'lari va `/test-dashboard`.

Faqat kerakli jadvallar SQLite'da yaratiladi (to'liq `create_all` `INET`
tufayli yiqiladi).
"""

from __future__ import annotations

from datetime import date
from io import BytesIO

import pytest
from openpyxl import load_workbook
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.models.cheating_log import CheatingLog
from app.models.gender import Gender
from app.models.reason import Reason
from app.models.reason_type import ReasonType
from app.models.region import Region
from app.models.session_state import SessionState
from app.models.smena import Smena
from app.models.student import Student
from app.models.student_ps_data import StudentPsData
from app.models.test import Test as ExamTest
from app.models.test_session import TestSession as ExamSession
from app.models.test_session_smena import TestSessionSmena as SessionSmena
from app.models.zone import Zone
from app.services.davomat_bot_absentees import _fetch_absentees
from app.services.davomat_bot_stats import compute_bot_stats
from app.services.session_dashboard_stats import get_dashboard_stats
from app.services.session_status_excel import (
    _STATUS_NOT_ENTERED,
    _fetch_rows,
    _reason_text,
    build_session_status_excel,
)
from app.services.test_dashboard_overview import get_overview

DAY = date(2026, 12, 10)

# imei → (sessiya smenasi, is_entered, is_applied)
ABSENT = "00000000000001"
APPLIED = "00000000000002"
ENTERED = "00000000000003"
OTHER_SESSION_APPLIED = "00000000000004"


@pytest.fixture
def db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    for model in (
        ExamTest, SessionState, Smena, ExamSession, SessionSmena, Region, Zone,
        Student, StudentPsData, Gender, ReasonType, Reason, CheatingLog,
    ):
        model.__table__.create(bind=engine)
    session = sessionmaker(bind=engine, expire_on_commit=False)()
    session.add_all([
        ExamTest(id=1, name="Milliy sertifikat", key="ms"),
        SessionState(id=1, name="Faol", key=4),
        Smena(id=1, name="1-smena", number=1),
        Region(id=1, name="Toshkent shahri", number=1, s_number=1, k_number=1),
        Zone(id=1, region_id=1, name="1-bino", number=1),
    ])
    for sid in (1, 2):
        session.add(ExamSession(
            id=sid, hash_key=f"h{sid}", test_state_id=1, test_id=1, name=f"S{sid}",
            number=sid, start_date=DAY, finish_date=DAY, is_active=True,
        ))
    session.add_all([
        SessionSmena(id=10, test_session_id=1, test_smena_id=1, number=1, day=DAY),
        SessionSmena(id=20, test_session_id=2, test_smena_id=1, number=1, day=DAY),
    ])
    rows = [
        (1, ABSENT, 10, False, False),
        (2, APPLIED, 10, False, True),
        (3, ENTERED, 10, True, False),
        (4, OTHER_SESSION_APPLIED, 20, False, True),
    ]
    for sid, imei, smena, entered, applied in rows:
        session.add(Student(
            id=sid, session_smena_id=smena, zone_id=1, last_name="ALIYEV",
            first_name="VALI", imei=imei, s_code=sid, e_date=DAY, gr_n=1, sp_n=sid,
            is_entered=entered, is_applied=applied,
            desc_apply="Ariza turi: Shaxsiy · Holati: Yangi" if applied else None,
        ))
    session.commit()
    yield session
    session.close()


def test_kelmaganlar_excel_includes_applied(db):
    rows = _fetch_rows(db, session_smena_ids=[10], allowed_region_ids={1})
    kelmadi = {r["imei"] for r in rows if r["group"] == _STATUS_NOT_ENTERED[0]}
    assert kelmadi == {ABSENT, APPLIED}
    assert len(rows) == 2  # kirgan talabgor hisobotda yo'q


def test_kelmaganlar_excel_reason_shows_application(db):
    rows = {r["imei"]: r for r in _fetch_rows(db, session_smena_ids=[10], allowed_region_ids={1})}
    assert rows[APPLIED]["status_text"] == "Kelmadi"
    assert rows[APPLIED]["reason"] == (
        "To'lovni qaytarish arizasi\nAriza turi: Shaxsiy · Holati: Yangi"
    )
    assert rows[ABSENT]["reason"] == ""


@pytest.mark.parametrize(
    ("kw", "expected"),
    [
        # Chetlatish ustun — arizasi bo'lsa ham chetlatish sababi.
        ({"is_cheating": True, "reason_name": "Telefon", "is_applied": True,
          "desc_apply": "Ariza turi: X · Holati: Y"}, "Telefon"),
        ({"is_cheating": False, "reason_name": None, "is_applied": True,
          "desc_apply": None}, "To'lovni qaytarish arizasi"),
        ({"is_cheating": False, "reason_name": None, "is_applied": True,
          "desc_apply": "  Ariza turi:  X \n· Holati: Y "}, "To'lovni qaytarish arizasi\nAriza turi: X · Holati: Y"),
        # Admin qo'lda to'liq yozgan matn takrorlanmaydi.
        ({"is_cheating": False, "reason_name": None, "is_applied": True,
          "desc_apply": "To'lovni qaytarish arizasi (qo'lda)"}, "To'lovni qaytarish arizasi (qo'lda)"),
        ({"is_cheating": False, "reason_name": None, "is_applied": False,
          "desc_apply": "eski matn"}, ""),
    ],
)
def test_reason_text(kw, expected):
    assert _reason_text(**kw) == expected


def test_kelmaganlar_excel_file_reason_cell_fits(db):
    content, _name, count = build_session_status_excel(
        db, session_id=1, allowed_region_ids={1}
    )
    assert count == 2
    ws = load_workbook(BytesIO(content)).active
    header = next(r for r in range(1, 20) if ws.cell(r, 10).value == "Sabab")
    by_imei = {
        ws.cell(r, 7).value: r for r in range(header + 1, ws.max_row + 1)
        if ws.cell(r, 7).value
    }
    applied_row, absent_row = by_imei[APPLIED], by_imei[ABSENT]
    assert ws.cell(applied_row, 9).value == "Kelmadi"
    assert ws.cell(applied_row, 10).value.startswith("To'lovni qaytarish arizasi\n")
    assert ws.cell(applied_row, 10).alignment.wrap_text
    # Ikki qatorli «Sabab» qirqilmasin; oddiy qator avvalgidek 20.
    assert ws.row_dimensions[applied_row].height > 20
    assert ws.row_dimensions[absent_row].height == 20


def test_bot_absentees_excel_includes_applied(db):
    rows = _fetch_absentees(db, session_smena_ids=[10], allowed_region_ids={1})
    assert {r["imei"] for r in rows} == {ABSENT, APPLIED}


def test_statistics_counts_applied_as_not_attended(db):
    stats = get_dashboard_stats(db, session_id=1, scope="overall")
    assert stats.summary.total.total == 3
    assert stats.summary.attended.total == 1
    assert stats.summary.not_attended.total == 2


def test_miniapp_stats_count_applied_as_not_entered(db):
    stats = compute_bot_stats(db, session_id=1, allowed_region_ids={1})
    [region] = stats.regions
    assert (region.total, region.entered, region.not_entered) == (3, 1, 2)


def test_all_absentee_counts_agree(db):
    """`/statistics` «Kelmadi» = «Kelmaganlar» Excel = bot Excel = Mini App."""
    excel = [
        r for r in _fetch_rows(db, session_smena_ids=[10], allowed_region_ids={1})
        if r["group"] == _STATUS_NOT_ENTERED[0]
    ]
    bot_excel = _fetch_absentees(db, session_smena_ids=[10], allowed_region_ids={1})
    dashboard = get_dashboard_stats(db, session_id=1, scope="overall")
    [miniapp] = compute_bot_stats(db, session_id=1, allowed_region_ids={1}).regions
    assert (
        len(excel)
        == len(bot_excel)
        == dashboard.summary.not_attended.total
        == miniapp.not_entered
        == 2
    )


@pytest.mark.parametrize("region_id", [None, 1])
def test_test_dashboard_counts_applied(db, region_id):
    data = get_overview(db, region_id)
    assert data["total_students"] == 4
    assert data["active_session_students"] == 4
    # 2-sessiyada faqat arizali talabgor bor — u ham faol sessiya sifatida sanaladi.
    assert data["active_sessions"] == 2
