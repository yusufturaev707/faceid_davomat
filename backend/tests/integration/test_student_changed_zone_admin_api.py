"""Admin: `is_changed_zone` filtri hamma ro'yxat/bulk endpointlariga yetadi,
tahrirlashda oldingi/yangi bino tekshiriladi va bayroq o'chsa tozalanadi.

Filtr frontend'da bitta `buildFilterParams` bilan ro'yxat, eksport, GTSP bulk,
bino ko'chirish va gender hisobotiga yuboriladi. Birorta endpoint uni qabul
qilmasa FastAPI uni jimgina tashlab yuboradi — bulk amal ekranda ko'rinmagan
talabgorlarga ham tegardi.
"""

from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import app.crud.student as crud_student
import app.services.student_gender_report as gender_report
from app.api.v1.endpoints import student as ep
from app.dependencies import get_current_active_user, get_db
from app.main import app
from app.models.student import Student
from app.models.zone import Zone
from app.schemas.student import StudentUpdate

BASE = "/api/v1/students"
ZONES = {5: SimpleNamespace(id=5, name="Bino", region_id=7)}


class FakeDb:
    def get(self, model, pk):
        return ZONES.get(pk) if model is Zone else None


def _admin():
    return SimpleNamespace(
        id=1, role_key=1, region_id=None, is_active=True, is_super_admin=True,
        has_perm=lambda c: True, has_any_perm=lambda *c: True,
    )


@pytest.fixture
def client(monkeypatch):
    calls = {}

    def record(name, result):
        def fake(db, *args, **kw):
            calls[name] = kw
            return result
        return fake

    monkeypatch.setattr(ep, "get_students_paginated", record("list", ([], 0)))
    monkeypatch.setattr(ep, "get_filtered_students", record("export", []))
    monkeypatch.setattr(crud_student, "get_filtered_student_ids", record("ids", []))
    monkeypatch.setattr(gender_report, "collect_gender_report", record("gender", None))
    monkeypatch.setattr(ep, "_assert_student_in_scope", lambda db, u, sid: None)
    monkeypatch.setattr(ep, "update_student", record("update", None))
    app.dependency_overrides[get_current_active_user] = _admin
    app.dependency_overrides[get_db] = lambda: FakeDb()
    yield TestClient(app), calls
    app.dependency_overrides.clear()


def test_list_passes_filter(client):
    c, calls = client
    assert c.get(BASE, params={"is_changed_zone": "true"}).status_code == 200
    assert calls["list"]["is_changed_zone"] is True


def test_export_passes_filter(client):
    c, calls = client
    r = c.get(BASE + "/export", params={"is_changed_zone": "false"})
    assert r.status_code == 404  # bo'sh natija — lekin filtr yetib borgan
    assert calls["export"]["is_changed_zone"] is False


@pytest.mark.parametrize("path", ["/fetch-gtsp-bulk", "/reassign-zone-bulk?target_zone_id=5"])
def test_bulk_actions_pass_filter(client, path):
    c, calls = client
    sep = "&" if "?" in path else "?"
    r = c.post(BASE + path + f"{sep}test_id=1&is_changed_zone=true")
    assert r.status_code == 200, r.text
    assert calls["ids"]["is_changed_zone"] is True


def test_reassign_accepts_changed_zone_as_only_filter(client):
    c, calls = client
    r = c.post(BASE + "/reassign-zone-bulk?target_zone_id=5&test_id=1&is_changed_zone=true")
    assert r.status_code == 200


def test_gender_report_passes_filter(client, monkeypatch):
    c, calls = client

    def fake(db, **kw):  # hisobot yig'ilmaydi — faqat filtr yetib kelganini ko'ramiz
        calls["gender"] = kw
        raise HTTPException(status_code=418)

    monkeypatch.setattr(gender_report, "collect_gender_report", fake)
    r = c.get(BASE + "/gender-report", params={
        "test_id": 1, "e_date_from": "2026-11-27", "e_date_to": "2026-11-27",
        "is_changed_zone": "true",
    })
    assert r.status_code == 418
    assert calls["gender"]["is_changed_zone"] is True


def test_update_rejects_unknown_zone(client):
    c, calls = client
    r = c.patch(BASE + "/10", json={"is_changed_zone": True, "last_zone": 999})
    assert r.status_code == 400
    assert "update" not in calls


def test_update_rejects_zero_zone_id(client):
    c, _ = client
    assert c.patch(BASE + "/10", json={"changed_zone": 0}).status_code == 422


# ── `is_cert` (JShShIR bilan kirgan) filtri ham har bir iste'molchiga yetadi ──


def test_is_cert_filter_reaches_every_consumer(client, monkeypatch):
    c, calls = client
    assert c.get(BASE, params={"is_cert": "true"}).status_code == 200
    assert calls["list"]["is_cert"] is True
    assert c.get(BASE + "/export", params={"is_cert": "false"}).status_code == 404
    assert calls["export"]["is_cert"] is False
    for path in ("/fetch-gtsp-bulk?test_id=1", "/reassign-zone-bulk?target_zone_id=5&test_id=1"):
        calls.pop("ids", None)
        r = c.post(BASE + path + "&is_cert=true")
        assert r.status_code == 200, r.text
        assert calls["ids"]["is_cert"] is True

    def fake(db, **kw):
        calls["gender"] = kw
        raise HTTPException(status_code=418)

    monkeypatch.setattr(gender_report, "collect_gender_report", fake)
    r = c.get(BASE + "/gender-report", params={
        "test_id": 1, "e_date_from": "2026-11-27", "e_date_to": "2026-11-27", "is_cert": "true",
    })
    assert r.status_code == 418
    assert calls["gender"]["is_cert"] is True


# ── crud.update_student: bayroq o'chsa oldingi/yangi bino tozalanadi ──


class UpdateDb:
    def __init__(self, student):
        self.student = student

    def get(self, model, pk):
        return self.student if model is Student else None

    def commit(self):
        pass

    def refresh(self, obj):
        pass


def _student(**kw):
    base = dict(id=10, is_changed_zone=True, last_zone=7, changed_zone=5, zone_id=5,
                gr_n=999, e_date=date(2026, 11, 27), is_entered=True, is_cert=False)
    base.update(kw)
    return SimpleNamespace(**base)


def test_unflag_clears_zones():
    s = _student()
    crud_student.update_student(UpdateDb(s), 10, StudentUpdate(is_changed_zone=False))
    assert (s.is_changed_zone, s.last_zone, s.changed_zone) == (False, None, None)


def test_unrelated_edit_keeps_zones():
    s = _student()
    crud_student.update_student(UpdateDb(s), 10, StudentUpdate(gr_n=12))
    assert (s.last_zone, s.changed_zone, s.gr_n) == (7, 5, 12)


def test_admin_can_set_zones_manually():
    s = _student(is_changed_zone=False, last_zone=None, changed_zone=None)
    crud_student.update_student(
        UpdateDb(s), 10, StudentUpdate(is_changed_zone=True, last_zone=3, changed_zone=5)
    )
    assert (s.is_changed_zone, s.last_zone, s.changed_zone) == (True, 3, 5)
