"""`/test-sessions/{id}/applications-sync` — holat va ishga tushirish."""

from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.api.v1.endpoints import test_session as ep
from app.config import settings
from app.dependencies import get_current_active_user, get_db
from app.main import app
from app.models.test_session import TestSession as ExamSession

URL = "/api/v1/test-sessions/{}/applications-sync"
MS_URL = "http://h/stat/national-face/index?e_date={}&page={}"


def _user(allowed: bool = True):
    return SimpleNamespace(
        id=7, role_key=2 if not allowed else 1, region_id=None, is_active=True,
        is_super_admin=False, username="operator", full_name="Ali Valiyev",
        has_perm=lambda c: allowed, has_any_perm=lambda *c: allowed,
    )


class FakeDb:
    def __init__(self, key="ms", smenas=True):
        self.session = SimpleNamespace(
            id=1,
            test=SimpleNamespace(key=key, name="Milliy sertifikat"),
            smenas=[SimpleNamespace(day="2026-12-10")] if smenas else [],
        )

    def get(self, model, pk):
        return self.session if model is ExamSession and pk == 1 else None


@pytest.fixture
def env(monkeypatch):
    calls = {"delay": [], "queued": []}
    state = {
        "progress": None, "running": False, "load": None, "students": True,
        "db": FakeDb(), "user": _user(),
    }

    monkeypatch.setattr(settings, "API_MS", MS_URL)
    monkeypatch.setattr(ep, "get_applications_progress", lambda sid: state["progress"])
    monkeypatch.setattr(ep, "is_applications_sync_running", lambda sid: state["running"])
    monkeypatch.setattr(ep, "get_student_load_progress", lambda sid: state["load"])
    monkeypatch.setattr(ep, "session_has_students", lambda db, sid: state["students"])

    def queued(sid, **kw):
        calls["queued"].append((sid, kw))
        state["progress"] = {"status": "queued", "triggered_by": kw["triggered_by"]}
        state["running"] = True

    monkeypatch.setattr(ep, "mark_applications_queued", queued)
    monkeypatch.setattr(
        ep, "sync_applications_task",
        SimpleNamespace(delay=lambda *a: calls["delay"].append(a)),
    )
    app.dependency_overrides[get_current_active_user] = lambda: state["user"]
    app.dependency_overrides[get_db] = lambda: state["db"]
    yield TestClient(app), state, calls
    app.dependency_overrides.clear()


def test_get_idle_state_with_source(env):
    c, _, _ = env
    r = c.get(URL.format(1))
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "idle"
    assert (body["students_loaded"], body["can_run"], body["blocked_reason"]) == (True, True, "")
    assert body["source"] == {
        "test_key": "ms", "test_name": "Milliy sertifikat", "supported": True,
        "configured": True, "env_name": "API_MS", "message": "",
    }


@pytest.mark.parametrize(
    "setup, loaded, loading, fragment",
    [
        (lambda s: s.update(students=False), False, False, "Avval talabgorlarni yuklab oling"),
        (lambda s: s.update(load={"status": "processing"}), True, True, "yuklanmoqda"),
    ],
)
def test_get_button_disabled_until_students_loaded(env, setup, loaded, loading, fragment):
    c, state, _ = env
    setup(state)
    body = c.get(URL.format(1)).json()
    assert (body["students_loaded"], body["students_loading"], body["can_run"]) == (loaded, loading, False)
    assert fragment in body["blocked_reason"]


def test_get_unknown_session_is_404(env):
    c, _, _ = env
    assert c.get(URL.format(99)).status_code == 404


def test_post_dispatches_task(env):
    c, _, calls = env
    r = c.post(URL.format(1))
    assert r.status_code == 202
    body = r.json()
    assert (body["status"], body["can_run"]) == ("queued", False)
    assert calls["delay"] == [(1, "Ali Valiyev")]
    assert calls["queued"][0][1]["triggered_by"] == "Ali Valiyev"


@pytest.mark.parametrize(
    "setup, fragment",
    [
        (lambda s: s.update(db=FakeDb(key="iiv")), "CEFR, MS va MS-PEDU"),
        (lambda s: s.update(students=False), "Avval talabgorlarni yuklab oling"),
        (lambda s: s.update(load={"status": "processing"}), "yuklanmoqda"),
        (lambda s: s.update(running=True), "allaqachon"),
    ],
)
def test_post_conflicts(env, setup, fragment):
    c, state, calls = env
    setup(state)
    r = c.post(URL.format(1))
    assert r.status_code == 409
    assert fragment in r.json()["detail"]
    assert calls["delay"] == []


def test_post_unconfigured_url_is_conflict(env, monkeypatch):
    c, _, calls = env
    monkeypatch.setattr(settings, "API_MS", "")
    r = c.post(URL.format(1))
    assert r.status_code == 409
    assert "API_MS" in r.json()["detail"]
    assert calls["delay"] == []


def test_post_requires_permission(env):
    c, state, calls = env
    state["user"] = _user(allowed=False)
    assert c.post(URL.format(1)).status_code == 403
    assert calls["delay"] == []
