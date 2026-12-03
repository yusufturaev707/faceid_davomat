"""To'lovni qaytarish arizalari (`services/applications_sync.py`).

Tashqi API — `httpx.MockTransport`; DB — kerakli jadvallar bilan in-memory
SQLite (to'liq `create_all` SQLite'da `INET` tufayli yiqiladi); Redis
progress — lug'atga almashtiriladi.
"""

from __future__ import annotations

from datetime import date

import httpx
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import settings
from app.models.session_state import SessionState
from app.models.smena import Smena
from app.models.student import Student
from app.models.test import Test as ExamTest
from app.models.test_session import TestSession as ExamSession
from app.models.test_session_smena import TestSessionSmena as SessionSmena
from app.services import applications_sync as svc

D1, D2 = date(2026, 12, 10), date(2026, 12, 11)
MS_URL = "https://api.example/stat/national-face/index?e_date={}&page={}"
NOT_FOUND = {"status": 0, "message": "Ma'lumot topilmadi"}

T_REFUND = "O‘zim ishtirok etgan imtihon uchun to‘lovini qaytarish"
T_NEXT = "Keyingi imtihonda ishtirok etish (to‘lovni qaytarmasdan)"
S_ACC = "To'lov qaytarish mumkin (Buxgalteriya)"


def page(items, page_count=1, total=None):
    return {
        "status": 1,
        "message": "success",
        "data": {
            "items": items,
            "_meta": {
                "totalCount": len(items) if total is None else total,
                "pageCount": page_count,
                "currentPage": 1,
                "perPage": 20,
            },
        },
    }


def item(task_id, app_id=1, status="yangi", applicant_type=T_REFUND):
    return {"id": app_id, "task_id": task_id, "status": status, "applicant_type": applicant_type}


class FakeApi:
    """`{(e_date, page): body | (http_status, body)}` — so'rovlarni yozib boradi."""

    def __init__(self, pages):
        self.pages = pages
        self.calls: list[str] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(str(request.url))
        key = (request.url.params["e_date"], int(request.url.params["page"]))
        body = self.pages.get(key, NOT_FOUND)
        status = 200
        if isinstance(body, tuple):
            status, body = body
        if isinstance(body, str):
            return httpx.Response(status, text=body)
        return httpx.Response(status, json=body)

    def client(self):
        return httpx.Client(transport=httpx.MockTransport(self))


# ─── URL ──────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "src, expected",
    [
        (
            "http://h/stat/national-face/index?e_date={}&page={}",
            "http://h/stat/national-face/cancel-task-items?e_date={}&page={}",
        ),
        (
            "http://h/stat/peducation-face/index?e_date={}&page={}",
            "http://h/stat/peducation-face/cancel-task-items?e_date={}&page={}",
        ),
        (
            "http://index.h/index-api/cefr-face/index",
            "http://index.h/index-api/cefr-face/cancel-task-items",
        ),
    ],
)
def test_cancel_items_url_replaces_only_index_segment(src, expected):
    assert svc.cancel_items_url(src) == expected


def test_cancel_items_url_without_index_is_error():
    with pytest.raises(svc.ApplicationsSyncError):
        svc.cancel_items_url("http://h/stat/national-face/list?e_date={}&page={}")


def _session_with_key(key):
    from types import SimpleNamespace

    return SimpleNamespace(test=SimpleNamespace(key=key, name="T"))


def test_resolve_source(monkeypatch):
    monkeypatch.setattr(settings, "API_MS_PEDU", "http://h/stat/peducation-face/index?e_date={}&page={}")
    monkeypatch.setattr(settings, "API_CEFR", "")
    pedu = svc.resolve_source(_session_with_key("MS-PEducation"))
    assert (pedu.supported, pedu.configured, pedu.env_name) == (True, True, "API_MS_PEDU")
    assert pedu.url_template.endswith("/peducation-face/cancel-task-items?e_date={}&page={}")

    cefr = svc.resolve_source(_session_with_key("cefr"))
    assert (cefr.supported, cefr.configured) == (True, False)
    assert "API_CEFR" in cefr.message

    iiv = svc.resolve_source(_session_with_key("iiv"))
    assert (iiv.supported, iiv.configured) == (False, False)


# ─── desc_apply ───────────────────────────────────────────────────────


def test_format_apply_desc_is_readable():
    assert svc.format_apply_desc(T_NEXT, S_ACC) == f"Ariza turi: {T_NEXT} · Holati: {S_ACC}"
    assert svc.format_apply_desc(f"  {T_REFUND}\n ", "yangi") == f"Ariza turi: {T_REFUND} · Holati: Yangi"
    assert svc.format_apply_desc(T_REFUND, None) == f"Ariza turi: {T_REFUND}"
    assert svc.format_apply_desc("", "yangi") == "Holati: Yangi"
    assert svc.format_apply_desc(None, " ") == svc.DESC_FALLBACK


def test_format_apply_desc_fits_column():
    desc = svc.format_apply_desc("x" * 400, "y" * 200)
    assert len(desc) <= svc.DESC_MAX_LEN
    assert desc.startswith("Ariza turi: xxx")
    assert " · Holati: Yyy" in desc  # holat qismi ham saqlanadi


# ─── API javobi ───────────────────────────────────────────────────────


def test_fetch_reads_all_pages_and_keeps_latest_application():
    api = FakeApi({
        ("2026-12-10", 1): page([item(101, 1), item(102, 2), item("abc", 3)], page_count=2, total=5),
        ("2026-12-10", 2): page([item(101, 9, status=S_ACC, applicant_type=T_NEXT), item(None, 4)], page_count=2, total=5),
    })
    with api.client() as client:
        got = svc.fetch_day_applications(client, MS_URL, "2026-12-10")

    assert len(api.calls) == 2
    assert (got.api_total, got.received, got.invalid, got.pages) == (5, 5, 2, 2)
    assert sorted(got.applications) == [101, 102]
    assert got.applications[101].desc == f"Ariza turi: {T_NEXT} · Holati: {S_ACC}"


@pytest.mark.parametrize("response", [NOT_FOUND, (404, NOT_FOUND)])
def test_fetch_not_found_is_empty_day(response):
    api = FakeApi({("2026-12-10", 1): response})
    with api.client() as client:
        got = svc.fetch_day_applications(client, MS_URL, "2026-12-10")
    assert got.applications == {} and got.api_total == 0
    assert len(api.calls) == 1


@pytest.mark.parametrize(
    "response, fragment",
    [
        ({"status": 0, "message": "Token yaroqsiz"}, "Token yaroqsiz"),
        ((403, "<html>Forbidden</html>"), "HTTP 403"),
        ((200, "not json"), "JSON emas"),
    ],
)
def test_fetch_errors_are_reported(response, fragment):
    api = FakeApi({("2026-12-10", 1): response})
    with api.client() as client, pytest.raises(svc.ApplicationsSyncError, match=fragment):
        svc.fetch_day_applications(client, MS_URL, "2026-12-10")


def test_fetch_retries_server_errors(monkeypatch):
    monkeypatch.setattr(svc.time, "sleep", lambda s: None)
    api = FakeApi({("2026-12-10", 1): (502, "bad gateway")})
    with api.client() as client, pytest.raises(svc.ApplicationsSyncError, match="HTTP 502"):
        svc.fetch_day_applications(client, MS_URL, "2026-12-10")
    assert len(api.calls) == svc._HTTP_ATTEMPTS


# ─── DB ───────────────────────────────────────────────────────────────


@pytest.fixture
def db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    for model in (ExamTest, SessionState, Smena, ExamSession, SessionSmena, Student):
        model.__table__.create(bind=engine)
    session = sessionmaker(bind=engine, expire_on_commit=False)()
    session.add_all([
        ExamTest(id=1, name="Milliy sertifikat", key="ms"),
        SessionState(id=1, name="Faol", key=4),
        Smena(id=1, name="1-smena", number=1),
    ])
    for sid in (1, 2):
        session.add(ExamSession(
            id=sid, hash_key=f"h{sid}", test_state_id=1, test_id=1, name=f"S{sid}",
            number=sid, start_date=D1, finish_date=D2,
        ))
    session.add_all([
        SessionSmena(id=10, test_session_id=1, test_smena_id=1, number=1, day=D1),
        SessionSmena(id=11, test_session_id=1, test_smena_id=1, number=1, day=D2),
        SessionSmena(id=20, test_session_id=2, test_smena_id=1, number=1, day=D1),
    ])
    session.commit()
    yield session
    session.close()


_ids = iter(range(1, 10_000))


def student(db, s_code, smena=10, **kw):
    row = Student(
        id=next(_ids), session_smena_id=smena, zone_id=1, last_name="ALIYEV",
        first_name="VALI", imei=f"{s_code:014d}", s_code=s_code, e_date=D1, **kw,
    )
    db.add(row)
    db.commit()
    return row


def flags(db):
    db.expire_all()
    return {
        (r.session_smena_id, r.s_code): (r.is_applied, r.desc_apply)
        for r in db.execute(select(Student)).scalars()
    }


def apps(**by_task):
    return {int(k[1:]): svc._Application(1, v) for k, v in by_task.items()}


def test_apply_day_marks_matches_of_that_session_day_only(db):
    student(db, 101)                                         # yangi
    student(db, 102, is_applied=True, desc_apply="eski")      # matni yangilanadi
    student(db, 103, is_applied=True, desc_apply="D")         # o'zgarishsiz
    student(db, 104, is_entered=True)                         # kirgan — tegilmaydi
    student(db, 101, smena=11)                                # boshqa kun
    student(db, 101, smena=20)                                # boshqa sessiya

    stats = svc.apply_day_applications(db, 1, D1, apps(t101="A", t102="B", t103="D", t104="E", t999="Z"))

    assert (stats.applied_new, stats.updated, stats.unchanged, stats.entered, stats.not_found) == (1, 1, 1, 1, 1)
    assert stats.entered_items[0]["task_id"] == 104 and stats.entered_items[0]["fio"] == "ALIYEV VALI"
    assert stats.not_found_items == [{"task_id": 999, "day": "2026-12-10", "desc": "Z"}]
    assert flags(db) == {
        (10, 101): (True, "A"),
        (10, 102): (True, "B"),
        (10, 103): (True, "D"),
        (10, 104): (False, None),
        (11, 101): (False, None),
        (20, 101): (False, None),
    }


@pytest.fixture
def progress(monkeypatch):
    store: dict[int, dict] = {}
    monkeypatch.setattr(svc, "save_sync_progress", lambda sid, data: store.__setitem__(sid, data))
    monkeypatch.setattr(svc, "get_sync_progress", lambda sid: store.get(sid))
    monkeypatch.setattr(settings, "API_MS", MS_URL)
    return store


def test_sync_session_processes_every_day(db, progress):
    student(db, 101)
    student(db, 201, smena=11, is_entered=True)
    student(db, 202, smena=11)
    api = FakeApi({
        ("2026-12-10", 1): page([item(101)]),
        ("2026-12-11", 1): page([item(201), item(202, status=S_ACC, applicant_type=T_NEXT), item(203)]),
    })

    with api.client() as client:
        state = svc.sync_session_applications(db, 1, triggered_by="admin", client=client)

    assert all("/national-face/cancel-task-items?" in url for url in api.calls)
    assert state["status"] == "completed"
    assert [d["status"] for d in state["days"]] == ["completed", "completed"]
    t = state["totals"]
    assert (t["applications"], t["applied_new"], t["entered"], t["not_found"]) == (4, 2, 1, 1)
    assert state["applied_total"] == 2
    assert progress[1]["status"] == "completed"
    assert flags(db)[(11, 202)] == (True, f"Ariza turi: {T_NEXT} · Holati: {S_ACC}")


def test_sync_session_failed_day_is_left_untouched(db, progress, monkeypatch):
    monkeypatch.setattr(svc.time, "sleep", lambda s: None)
    student(db, 101)
    student(db, 201, smena=11)
    api = FakeApi({
        ("2026-12-10", 1): page([item(101)], page_count=2),
        ("2026-12-10", 2): (500, "boom"),  # 1-kun yarmida yiqildi
        ("2026-12-11", 1): page([item(201)]),
    })

    with api.client() as client:
        state = svc.sync_session_applications(db, 1, client=client)

    assert state["status"] == "error"
    assert [d["status"] for d in state["days"]] == ["error", "completed"]
    assert "HTTP 500" in state["days"][0]["message"]
    assert flags(db) == {(10, 101): (False, None), (11, 201): (True, svc.format_apply_desc(T_REFUND, "yangi"))}


def test_sync_session_rejects_unconfigured_source(db, progress, monkeypatch):
    monkeypatch.setattr(settings, "API_MS", "")
    with pytest.raises(svc.ApplicationsSyncError, match="API_MS"):
        svc.sync_session_applications(db, 1)


# ─── Navbat holati ────────────────────────────────────────────────────


class FakeRedis:
    def __init__(self, keys=()):
        self.keys = set(keys)

    def exists(self, key):
        return key in self.keys


@pytest.mark.parametrize(
    "progress, lock, running",
    [
        (None, False, False),
        ({"status": "completed"}, False, False),
        ({"status": "processing"}, True, True),
        ({"status": "processing"}, False, False),  # worker yiqilgan — lock yo'q
        ({"status": "queued", "queued_at": "now"}, False, True),
        ({"status": "queued", "queued_at": "2020-01-01T00:00:00+00:00"}, False, False),  # eskirgan
    ],
)
def test_is_sync_running(monkeypatch, progress, lock, running):
    if progress and progress.get("queued_at") == "now":
        progress = {**progress, "queued_at": svc._now_iso()}
    monkeypatch.setattr(svc, "get_sync_progress", lambda sid: progress)
    monkeypatch.setattr(svc, "_get_redis", lambda: FakeRedis({"applications_sync_lock:1"} if lock else ()))
    assert svc.is_sync_running(1) is running


# ─── Celery task ──────────────────────────────────────────────────────


class _FakeDb:
    def __init__(self, key):
        from types import SimpleNamespace

        self.session = SimpleNamespace(id=1, test=SimpleNamespace(key=key, name="T"), smenas=[])
        self.closed = False

    def get(self, model, pk):
        return self.session

    def close(self):
        self.closed = True


def test_task_reports_config_error_and_releases_lock(monkeypatch):
    from app.tasks import applications_sync_task as task_mod

    released, failed = [], []
    db = _FakeDb("ms")
    monkeypatch.setattr(task_mod, "SessionLocal", lambda: db)
    monkeypatch.setattr(task_mod, "acquire_lock", lambda sid, token: True)
    monkeypatch.setattr(task_mod, "release_lock", lambda sid, token: released.append(sid))
    monkeypatch.setattr(task_mod, "mark_sync_failed", lambda sid, msg: failed.append(msg))

    def boom(*a, **kw):
        raise svc.ApplicationsSyncError("API_MS .env da sozlanmagan")

    monkeypatch.setattr(task_mod, "sync_session_applications", boom)

    assert task_mod.sync_applications_task.run(1) == {
        "status": "error", "message": "API_MS .env da sozlanmagan",
    }
    assert failed == ["API_MS .env da sozlanmagan"] and released == [1] and db.closed


def test_task_skips_when_locked(monkeypatch):
    from app.tasks import applications_sync_task as task_mod

    monkeypatch.setattr(task_mod, "acquire_lock", lambda sid, token: False)
    monkeypatch.setattr(task_mod, "SessionLocal", lambda: pytest.fail("DB ochilmasligi kerak"))
    assert task_mod.sync_applications_task.run(1) == {"status": "skipped"}


# ─── Tayyorlik: biriktirish faqat talabgorlar yuklangandan keyin ──────


def test_session_has_students(db):
    assert svc.session_has_students(db, 1) is False
    student(db, 101, smena=20)  # boshqa sessiya
    assert svc.session_has_students(db, 1) is False
    student(db, 101, smena=11)
    assert svc.session_has_students(db, 1) is True


def test_blocked_reason(monkeypatch):
    monkeypatch.setattr(settings, "API_MS", MS_URL)
    ms = svc.resolve_source(_session_with_key("ms"))
    iiv = svc.resolve_source(_session_with_key("iiv"))

    assert svc.blocked_reason(ms, students_loaded=True, students_loading=False) == ""
    assert "Avval talabgorlarni yuklab oling" in svc.blocked_reason(
        ms, students_loaded=False, students_loading=False
    )
    # Qayta yuklash paytida eski qatorlar bor — baribir kutiladi.
    assert "yuklanmoqda" in svc.blocked_reason(ms, students_loaded=True, students_loading=True)
    assert svc.blocked_reason(iiv, students_loaded=True, students_loading=False) == iiv.message


def test_student_loading_does_not_touch_applications():
    """Yuklash arizalarga aloqasiz: loader va uning task'lari bu modulni chaqirmaydi."""
    import inspect

    from app.services import excel_student_loader, student_loader
    from app.tasks import excel_loader_task, student_loader_task

    for module in (student_loader, student_loader_task, excel_student_loader, excel_loader_task):
        assert "applications_sync" not in inspect.getsource(module), module.__name__
