"""`POST /students/change-zone`: ruxsat, maqsad bino qamrovi va javob shakli."""

from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import app.crud.student as crud_student
import app.services.student_zone_change as svc
from app.dependencies import get_current_active_user, get_db
from app.main import app
from app.models.zone import Zone

URL = "/api/v1/students/change-zone"
MY_REGION, OTHER_REGION = 7, 9
ZONES = {5: SimpleNamespace(id=5, name="O'z bino", region_id=MY_REGION),
         6: SimpleNamespace(id=6, name="Chet bino", region_id=OTHER_REGION)}
BODY = {"imei": "12345678901234", "session_smena_id": 100, "zone_id": 5}


class FakeDb:
    def get(self, model, pk):
        return ZONES.get(pk) if model is Zone else None


def _user(perms, role_key=4):
    return SimpleNamespace(
        id=11, role_key=role_key, region_id=MY_REGION, is_active=True,
        is_super_admin=False,
        has_perm=lambda c: c in perms,
        has_any_perm=lambda *c: any(x in perms for x in c),
    )


def _student_dict(**kw):
    base = dict(
        id=1, session_smena_id=100, test_session_id=1, test_name="T", zone_id=5,
        zone_name="O'z bino", region_name="R", smena_name="1", last_name="Aliyev",
        first_name="Vali", middle_name=None, imei=BODY["imei"], gr_n=999, sp_n=0,
        s_code=0, e_date="2026-11-27", subject_id=0, subject_name="Fan", lang_id=1,
        level_id=8, is_ready=True, is_face=True, is_image=True, is_cheating=False,
        is_blacklist=False, is_entered=False, is_applied=False, desc_apply=None,
        ps_data={"id": 1, "student_id": 1, "ps_ser": "AD", "ps_num": "1234567",
                 "ps_img": "aW1n", "embedding": "ZW1i", "gender_id": 1},
    )
    base.update(kw)
    return base


@pytest.fixture
def client(monkeypatch):
    calls = []

    def fake_change(db, **kw):
        calls.append(kw)
        return svc.ZoneChangeResult(
            svc.STATUS_CHANGED, [1],
            {"session_smena_id": 101, "zone_id": 6, "zone_name": "Chet bino"},
            {"session_smena_id": 100, "zone_id": 5, "zone_name": "O'z bino"},
        )

    monkeypatch.setattr(svc, "change_student_zone", fake_change)
    monkeypatch.setattr(crud_student, "get_students_by_ids_for_desktop",
                        lambda db, ids: [_student_dict(id=i) for i in ids])
    state = {"user": None}
    app.dependency_overrides[get_current_active_user] = lambda: state["user"]
    app.dependency_overrides[get_db] = lambda: FakeDb()
    yield TestClient(app), state, calls
    app.dependency_overrides.clear()


def test_requires_change_zone_permission(client):
    c, state, calls = client
    state["user"] = _user({"student_log:create"})
    assert c.post(URL, json=BODY).status_code == 403
    assert calls == []


def test_target_zone_must_be_in_users_region(client):
    c, state, calls = client
    state["user"] = _user({"student:change_zone"})
    r = c.post(URL, json={**BODY, "zone_id": 6})
    assert r.status_code == 403
    assert calls == []


def test_changed_response_carries_desktop_rows(client):
    c, state, calls = client
    state["user"] = _user({"student:change_zone"})
    r = c.post(URL, json=BODY)
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["status"] == "changed" and data["gr_n"] == 999
    assert data["from_slot"]["zone_name"] == "Chet bino"
    assert data["students"][0]["ps_data"]["embedding"] == "ZW1i"
    assert calls == [{"imei": BODY["imei"], "session_smena_id": 100, "zone_id": 5,
                      "user_id": 11}]


def test_bad_imei_is_422(client):
    c, state, _ = client
    state["user"] = _user({"student:change_zone"})
    assert c.post(URL, json={**BODY, "imei": "123"}).status_code == 422


def test_service_refusal_becomes_http_error(client, monkeypatch):
    c, state, _ = client
    state["user"] = _user({"student:change_zone"})

    def refuse(db, **kw):
        raise svc.ZoneChangeError(409, "Talabgor chetlatilgan")

    monkeypatch.setattr(svc, "change_student_zone", refuse)
    r = c.post(URL, json=BODY)
    assert r.status_code == 409
    assert r.json()["detail"] == "Talabgor chetlatilgan"
