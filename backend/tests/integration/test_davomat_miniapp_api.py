"""Davomat Mini App endpointlari — autentifikatsiya va Face ID chiptasi.

SQLite test bazasida `student_logs` (INET) jadvali yaratilmaydi, shuning uchun
DB ga bog'liq qismlar (`get_bot_by_telegram_id`, service funksiyalar)
monkeypatch qilinadi — bu yerda HTTP/auth qatlami tekshiriladi.
"""

import base64
import json
import time
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from app.api.v1.endpoints import davomat_miniapp as endpoint
from app.config import settings
from app.core.telegram_webapp import sign_init_data
from app.dependencies import get_db
from app.main import app
from app.schemas.davomat_bot import (
    BotCertAttendanceResponse,
    BotCertLookupResponse,
    BotFaceVerifyResponse,
    BotMarkAttendanceResponse,
    BotStudentSlot,
)
from app.services.davomat_miniapp import (
    issue_verify_ticket,
    read_verify_ticket,
    selfie_digest,
)

BOT_TOKEN = "123456:MINIAPP-test-token"
TELEGRAM_ID = 700100200
SELFIE = b"\xff\xd8\xff\xe0fake-jpeg-bytes"
SELFIE_B64 = base64.b64encode(SELFIE).decode()


def _init_data(telegram_id: int = TELEGRAM_ID, bot_token: str = BOT_TOKEN) -> str:
    return sign_init_data(
        {
            "auth_date": str(int(time.time())),
            "user": json.dumps({"id": telegram_id, "first_name": "Test"}),
        },
        bot_token,
    )


def _auth(telegram_id: int = TELEGRAM_ID) -> dict[str, str]:
    return {"Authorization": f"tma {_init_data(telegram_id)}"}


@pytest.fixture
def api(monkeypatch):
    monkeypatch.setattr(settings, "DAVOMAT_BOT_TOKEN", BOT_TOKEN)
    monkeypatch.setattr(settings, "DAVOMAT_MINIAPP_USER_ID", 1)
    app.dependency_overrides[get_db] = lambda: MagicMock()
    # Lifespan (DB ping, InsightFace) ishga tushmasligi uchun context manager'siz.
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
def operator(monkeypatch):
    bot = SimpleNamespace(telegram_id=TELEGRAM_ID, allowed_region_ids={3})
    monkeypatch.setattr(
        endpoint,
        "get_bot_by_telegram_id",
        lambda _db, tid: bot if tid == TELEGRAM_ID else None,
    )
    return bot


def test_unconfigured_miniapp_returns_503(api, monkeypatch):
    monkeypatch.setattr(settings, "DAVOMAT_BOT_TOKEN", "")
    r = api.get("/api/v1/davomat-miniapp/me", headers=_auth())
    assert r.status_code == 503


def test_missing_authorization_returns_401(api):
    assert api.get("/api/v1/davomat-miniapp/me").status_code == 401


def test_bearer_scheme_is_not_accepted(api):
    r = api.get("/api/v1/davomat-miniapp/me", headers={"Authorization": "Bearer x"})
    assert r.status_code == 401


def test_api_key_is_rejected(api):
    headers = {**_auth(), "X-API-Key": "sk-something"}
    assert api.get("/api/v1/davomat-miniapp/me", headers=headers).status_code == 400


def test_init_data_signed_by_other_bot_returns_401(api):
    headers = {"Authorization": f"tma {_init_data(bot_token='1:other')}"}
    assert api.get("/api/v1/davomat-miniapp/me", headers=headers).status_code == 401


def test_me_for_unregistered_user_exposes_telegram_id(api, operator):
    r = api.get("/api/v1/davomat-miniapp/me", headers=_auth(telegram_id=5))
    assert r.status_code == 200
    body = r.json()
    assert body["allowed"] is False
    assert body["telegram_id"] == 5


def test_operator_endpoints_require_registered_user(api, operator):
    r = api.get("/api/v1/davomat-miniapp/sessions", headers=_auth(telegram_id=5))
    assert r.status_code == 403


def _mark(api, ticket: str, selfie_b64: str = SELFIE_B64, telegram_id: int = TELEGRAM_ID):
    return api.post(
        "/api/v1/davomat-miniapp/mark-attendance",
        headers=_auth(telegram_id),
        json={"verify_ticket": ticket, "selfie_b64": selfie_b64},
    )


def _valid_ticket(**overrides) -> str:
    params = dict(
        telegram_id=TELEGRAM_ID,
        student_id=1001,
        session_smena_id=7,
        region_id=3,
        score=91,
        selfie_sha256=selfie_digest(SELFIE),
    )
    params.update(overrides)
    return issue_verify_ticket(**params)


def test_mark_attendance_takes_student_and_score_from_ticket(api, operator, monkeypatch):
    captured = {}

    def fake_mark(_db, bot, **kwargs):
        captured.update(kwargs, bot=bot)
        return BotMarkAttendanceResponse(status="ok", student_id=kwargs["student_id"])

    monkeypatch.setattr(endpoint.svc, "mark_attendance", fake_mark)

    r = _mark(api, _valid_ticket())
    assert r.status_code == 200, r.text
    assert captured["student_id"] == 1001
    assert captured["session_smena_id"] == 7
    assert captured["region_id"] == 3
    assert captured["verify_score"] == 91
    assert captured["bot"] is operator


def test_mark_attendance_rejects_other_users_ticket(api, operator, monkeypatch):
    monkeypatch.setattr(endpoint.svc, "mark_attendance", pytest.fail)
    r = _mark(api, _valid_ticket(telegram_id=TELEGRAM_ID + 1))
    assert r.status_code == 403


def test_mark_attendance_rejects_swapped_selfie(api, operator, monkeypatch):
    monkeypatch.setattr(endpoint.svc, "mark_attendance", pytest.fail)
    other_selfie = base64.b64encode(b"another-face").decode()
    assert _mark(api, _valid_ticket(), selfie_b64=other_selfie).status_code == 400


def test_mark_attendance_rejects_forged_ticket(api, operator, monkeypatch):
    monkeypatch.setattr(endpoint.svc, "mark_attendance", pytest.fail)
    version, body, _sig = _valid_ticket().split(".")
    assert _mark(api, f"{version}.{body}.AAAA").status_code == 400


def test_passport_qr_text_endpoint(api, operator):
    r = api.post(
        "/api/v1/davomat-miniapp/passport-qr",
        headers=_auth(),
        json={"text": "IUUZBAD12345674123456789012342<<<<"},
    )
    assert r.status_code == 200, r.text
    assert r.json() == {"ps_ser": "AD", "ps_num": "1234567", "jshshir": "12345678901234"}


def test_passport_qr_requires_exactly_one_source(api, operator):
    r = api.post("/api/v1/davomat-miniapp/passport-qr", headers=_auth(), json={})
    assert r.status_code == 422


def _face_verify(api, **overrides):
    body = {
        "session_id": 1,
        "session_smena_id": 7,
        "region_id": 3,
        "ps_ser": "AD",
        "ps_num": "1234567",
        "jshshir": "12345678901234",
        "selfie_b64": SELFIE_B64,
    }
    body.update(overrides)
    return api.post("/api/v1/davomat-miniapp/face-verify", headers=_auth(), json=body)


def _verify_result(**overrides) -> BotFaceVerifyResponse:
    params = dict(
        status="in_smena",
        verified=True,
        score=88,
        threshold=67,
        can_attend=True,
        photo_b64="cGhvdG8=",
        selfie_b64=SELFIE_B64,
        slot=BotStudentSlot(student_id=1001, fio="Aliyev Ali"),
    )
    params.update(overrides)
    return BotFaceVerifyResponse(**params)


def test_face_verify_issues_ticket_bound_to_operator_and_selfie(api, operator, monkeypatch):
    monkeypatch.setattr(endpoint.svc, "face_verify", lambda *_a, **_k: _verify_result())

    r = _face_verify(api)
    assert r.status_code == 200, r.text
    body = r.json()
    assert "selfie_b64" not in body
    ticket = read_verify_ticket(body["verify_ticket"])
    assert (ticket.telegram_id, ticket.student_id, ticket.session_smena_id) == (TELEGRAM_ID, 1001, 7)
    assert ticket.score == 88
    assert ticket.selfie_sha256 == selfie_digest(SELFIE)


def test_face_verify_without_can_attend_has_no_ticket(api, operator, monkeypatch):
    result = _verify_result(can_attend=False, verified=False)
    monkeypatch.setattr(endpoint.svc, "face_verify", lambda *_a, **_k: result)
    r = _face_verify(api)
    assert r.status_code == 200, r.text
    assert r.json()["verify_ticket"] is None


def test_face_verify_validates_jshshir(api, operator, monkeypatch):
    monkeypatch.setattr(endpoint.svc, "face_verify", pytest.fail)
    assert _face_verify(api, jshshir="123").status_code == 422


def _face_verify_db(api, **overrides):
    body = {
        "session_id": 1,
        "session_smena_id": 7,
        "region_id": 3,
        "jshshir": "12345678901234",
        "selfie_b64": SELFIE_B64,
    }
    body.update(overrides)
    return api.post("/api/v1/davomat-miniapp/face-verify-db", headers=_auth(), json=body)


def test_face_verify_db_needs_only_jshshir_and_issues_same_ticket(api, operator, monkeypatch):
    captured = {}

    def fake_verify_db(_db, bot, **kwargs):
        captured.update(kwargs, bot=bot)
        return _verify_result(score=79)

    monkeypatch.setattr(endpoint.svc, "face_verify_db", fake_verify_db)
    monkeypatch.setattr(endpoint.svc, "face_verify", pytest.fail)
    monkeypatch.setattr(endpoint.svc, "_call_gtsp", pytest.fail)

    r = _face_verify_db(api)
    assert r.status_code == 200, r.text
    assert captured["jshshir"] == "12345678901234"
    assert "ps_ser" not in captured
    assert captured["bot"] is operator
    body = r.json()
    assert "selfie_b64" not in body
    ticket = read_verify_ticket(body["verify_ticket"])
    assert (ticket.telegram_id, ticket.student_id, ticket.session_smena_id) == (TELEGRAM_ID, 1001, 7)
    assert ticket.score == 79
    # Chipta oddiy `mark-attendance` bilan ishlaydi — alohida yo'l yo'q.
    monkeypatch.setattr(
        endpoint.svc,
        "mark_attendance",
        lambda *_a, **k: BotMarkAttendanceResponse(status="ok", student_id=k["student_id"]),
    )
    assert _mark(api, body["verify_ticket"]).json()["student_id"] == 1001


def test_face_verify_db_no_photo_has_no_ticket(api, operator, monkeypatch):
    result = _verify_result(status="no_photo", verified=False, can_attend=False, score=0)
    monkeypatch.setattr(endpoint.svc, "face_verify_db", lambda *_a, **_k: result)
    r = _face_verify_db(api)
    assert r.status_code == 200, r.text
    assert (r.json()["status"], r.json()["verify_ticket"]) == ("no_photo", None)


def test_face_verify_db_validates_jshshir(api, operator, monkeypatch):
    monkeypatch.setattr(endpoint.svc, "face_verify_db", pytest.fail)
    assert _face_verify_db(api, jshshir="1234567890123").status_code == 422


def test_absentees_are_sent_to_operator_chat(api, operator, monkeypatch):
    sent = {}
    monkeypatch.setattr(
        endpoint, "build_absentees_excel", lambda *_a, **_k: (b"xlsx", "kelmaganlar.xlsx", 12)
    )
    monkeypatch.setattr(endpoint, "send_document_to_chat", lambda **kw: sent.update(kw))

    r = api.post(
        "/api/v1/davomat-miniapp/sessions/1/absentees/send",
        headers=_auth(),
        json={"test_day": "2026-09-20", "region_id": 3},
    )
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "sent"
    assert sent["chat_id"] == TELEGRAM_ID
    assert "2026-09-20" in sent["caption"]


def test_absentees_empty_list_is_not_sent(api, operator, monkeypatch):
    monkeypatch.setattr(
        endpoint, "build_absentees_excel", lambda *_a, **_k: (b"xlsx", "kelmaganlar.xlsx", 0)
    )
    monkeypatch.setattr(endpoint, "send_document_to_chat", pytest.fail)
    r = api.post(
        "/api/v1/davomat-miniapp/sessions/1/absentees/send", headers=_auth(), json={}
    )
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "empty"


def test_absentees_region_outside_assignment_is_forbidden(api, operator, monkeypatch):
    monkeypatch.setattr(endpoint, "build_absentees_excel", pytest.fail)
    r = api.post(
        "/api/v1/davomat-miniapp/sessions/1/absentees/send",
        headers=_auth(),
        json={"region_id": 99},
    )
    assert r.status_code == 403


def test_stats_report_is_sent_to_operator_chat(api, operator, monkeypatch):
    calls = {}
    sent = []

    def fake_build(_db, **kw):
        calls.update(kw)
        return ["1-qism", "2-qism"], 120

    monkeypatch.setattr(endpoint, "build_stats_messages", fake_build)
    monkeypatch.setattr(endpoint, "send_message_to_chat", lambda **kw: sent.append(kw))

    r = api.post(
        "/api/v1/davomat-miniapp/sessions/1/stats/send",
        headers=_auth(),
        json={"session_smena_id": 5, "region_id": 3},
    )
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "sent" and r.json()["messages"] == 2
    assert calls["session_smena_id"] == 5 and calls["allowed_region_ids"] == {3}
    assert [m["text"] for m in sent] == ["1-qism", "2-qism"]
    assert all(m["chat_id"] == TELEGRAM_ID for m in sent)


def test_stats_report_without_students_is_not_sent(api, operator, monkeypatch):
    monkeypatch.setattr(endpoint, "build_stats_messages", lambda *_a, **_k: (["x"], 0))
    monkeypatch.setattr(endpoint, "send_message_to_chat", pytest.fail)
    r = api.post("/api/v1/davomat-miniapp/sessions/1/stats/send", headers=_auth(), json={})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "empty"


def test_stats_report_blocked_bot_is_user_fixable(api, operator, monkeypatch):
    from app.services.davomat_miniapp import TelegramSendError

    def blocked(**_kw):
        raise TelegramSendError("Xabarni chatga yuborib bo'lmadi.", user_fixable=True)

    monkeypatch.setattr(endpoint, "build_stats_messages", lambda *_a, **_k: (["x"], 5))
    monkeypatch.setattr(endpoint, "send_message_to_chat", blocked)
    r = api.post("/api/v1/davomat-miniapp/sessions/1/stats/send", headers=_auth(), json={})
    assert r.status_code == 409


def test_stats_report_region_outside_assignment_is_forbidden(api, operator, monkeypatch):
    monkeypatch.setattr(endpoint, "build_stats_messages", pytest.fail)
    r = api.post(
        "/api/v1/davomat-miniapp/sessions/1/stats/send",
        headers=_auth(),
        json={"region_id": 99},
    )
    assert r.status_code == 403


def _face_check(api, **overrides):
    body = {
        "ps_ser": "АD",  # kirillcha А — lotinga o'giriladi
        "ps_num": "1234567",
        "jshshir": "12345678901234",
        "selfie_b64": SELFIE_B64,
    }
    body.update(overrides)
    return api.post("/api/v1/davomat-miniapp/face-check", headers=_auth(), json=body)


def test_face_check_compares_passport_photo_without_session(api, operator, monkeypatch):
    from app.services import face_service

    calls = {}

    def fake_gtsp(ps_value, imei_value):
        calls["gtsp"] = (ps_value, imei_value)
        return {"photo": "cGhvdG8=", "sname": "Aliyev", "fname": "Ali"}, None

    monkeypatch.setattr(endpoint.svc, "_call_gtsp", fake_gtsp)
    monkeypatch.setattr(endpoint.svc, "_lookup_student_in_session", pytest.fail)
    monkeypatch.setattr(
        face_service,
        "compare_two_faces",
        lambda _p, _s: (
            SimpleNamespace(verified=True, score=0.834, thresh_score=0.5, message="Mos"),
            None,
            None,
        ),
    )

    r = _face_check(api)
    assert r.status_code == 200, r.text
    body = r.json()
    assert calls["gtsp"] == ("AD1234567", "12345678901234")
    assert (body["status"], body["verified"], body["score"], body["threshold"]) == ("ok", True, 83, 50)
    assert body["fio"] == "Aliyev Ali"
    assert body["photo_b64"] == "cGhvdG8="
    assert "verify_ticket" not in body


def test_face_check_reports_wrong_passport(api, operator, monkeypatch):
    monkeypatch.setattr(endpoint.svc, "_call_gtsp", lambda *_a: (None, "GTSP: topilmadi"))
    r = _face_check(api)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "wrong_passport"
    assert "GTSP: topilmadi" in r.json()["message"]


def test_face_check_validates_jshshir(api, operator, monkeypatch):
    monkeypatch.setattr(endpoint.svc, "face_check", pytest.fail)
    assert _face_check(api, jshshir="123").status_code == 422


def test_face_check_requires_registered_operator(api, operator, monkeypatch):
    monkeypatch.setattr(endpoint.svc, "face_check", pytest.fail)
    r = api.post(
        "/api/v1/davomat-miniapp/face-check",
        headers=_auth(telegram_id=999),
        json={"ps_ser": "AD", "ps_num": "1", "jshshir": "12345678901234", "selfie_b64": "x"},
    )
    assert r.status_code == 403


# ── «JShShIR + rasm» (yuz tekshiruvisiz, `Student.is_cert`) ─────────


def _cert(api, path: str, telegram_id: int = TELEGRAM_ID, **overrides):
    body = {"session_smena_id": 7, "region_id": 3, "jshshir": "12345678901234"}
    if path == "cert-lookup":
        body["session_id"] = 1
    else:
        body.update(student_id=1001, selfie_b64=SELFIE_B64)
    body.update(overrides)
    return api.post(f"/api/v1/davomat-miniapp/{path}", headers=_auth(telegram_id), json=body)


def test_cert_lookup_passes_identity_to_service(api, operator, monkeypatch):
    captured = {}

    def fake_lookup(_db, bot, **kwargs):
        captured.update(kwargs, bot=bot)
        return BotCertLookupResponse(
            status="in_smena", can_attend=True, fio="Aliyev Ali", photo_b64="cGhvdG8=",
            slot=BotStudentSlot(student_id=1001, fio="Aliyev Ali"),
        )

    monkeypatch.setattr(endpoint.svc, "cert_lookup", fake_lookup)
    r = _cert(api, "cert-lookup")
    assert r.status_code == 200, r.text
    assert captured == {"session_id": 1, "session_smena_id": 7, "region_id": 3,
                        "jshshir": "12345678901234", "bot": operator}
    body = r.json()
    assert (body["status"], body["can_attend"], body["slot"]["student_id"]) == ("in_smena", True, 1001)
    assert "verify_ticket" not in body   # yuz tekshirilmadi — chipta yo'q


def test_cert_attendance_passes_selfie_and_student(api, operator, monkeypatch):
    captured = {}

    def fake_attend(_db, bot, **kwargs):
        captured.update(kwargs, bot=bot)
        return BotCertAttendanceResponse(status="ok", student_id=1001, log_id=5)

    monkeypatch.setattr(endpoint.svc, "cert_attendance", fake_attend)
    monkeypatch.setattr(endpoint.svc, "mark_attendance", pytest.fail)
    r = _cert(api, "cert-attendance")
    assert r.status_code == 200, r.text
    assert captured["student_id"] == 1001 and captured["selfie_b64"] == SELFIE_B64
    assert captured["jshshir"] == "12345678901234" and captured["bot"] is operator
    assert r.json()["status"] == "ok"


def test_cert_attendance_reports_no_face(api, operator, monkeypatch):
    monkeypatch.setattr(
        endpoint.svc, "cert_attendance",
        lambda *_a, **_k: BotCertAttendanceResponse(status="no_face", message="Suratda yuz aniqlanmadi."),
    )
    r = _cert(api, "cert-attendance")
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "no_face"


def test_cert_endpoints_validate_input(api, operator, monkeypatch):
    monkeypatch.setattr(endpoint.svc, "cert_lookup", pytest.fail)
    monkeypatch.setattr(endpoint.svc, "cert_attendance", pytest.fail)
    assert _cert(api, "cert-lookup", jshshir="123").status_code == 422
    assert _cert(api, "cert-attendance", jshshir="123").status_code == 422
    assert _cert(api, "cert-attendance", selfie_b64="").status_code == 422


def test_cert_endpoints_require_registered_operator(api, operator, monkeypatch):
    monkeypatch.setattr(endpoint.svc, "cert_lookup", pytest.fail)
    monkeypatch.setattr(endpoint.svc, "cert_attendance", pytest.fail)
    assert _cert(api, "cert-lookup", telegram_id=999).status_code == 403
    assert _cert(api, "cert-attendance", telegram_id=999).status_code == 403
