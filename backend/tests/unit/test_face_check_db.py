"""«Baza + test» — jonli yuz bazadagi rasm (embedding / ps_img) bilan solishtiriladi.

InsightFace ishga tushirilmaydi: `detect_faces` va dekoderlar soxta. Tekshiriladi:
  - saqlangan embedding bo'lsa — pasport rasmi umuman dekodlanmaydi;
  - embedding yo'q/buzilgan bo'lsa — `ps_img` dan olinadi;
  - ball GTSP solishtiruvi bilan bir shkalada (γ=0.5, `SIMILARITY_THRESHOLD`);
  - Mini App servisi va desktop endpointi holatlarni to'g'ri xaritalaydi.
"""

from types import SimpleNamespace
from unittest.mock import MagicMock

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.api.v1.endpoints import student as student_ep
from app.config import settings
from app.dependencies import get_current_active_user, get_db
from app.main import app
from app.schemas.davomat_bot import BotFaceVerifyResponse, BotStudentSlot
from app.services import davomat_bot_service as svc
from app.services import face_service as fs

REF = np.ones(512, dtype=np.float32)
SAME = SimpleNamespace(embedding=REF.copy())
OTHER = np.zeros(512, dtype=np.float32)
OTHER[0] = 1.0  # REF bilan cosine = 1/sqrt(512) — mos kelmaydi
DIFFERENT = SimpleNamespace(embedding=OTHER)


@pytest.fixture
def fake_vision(monkeypatch):
    """Rasm "dekodlash" va "detektsiya" — qaysi rasm uchun qaysi yuz qaytishini test belgilaydi."""
    state = {"faces": {}, "decoded_bytes": []}

    def decode_b64(value):
        return value, 1

    def decode_bytes(value):
        state["decoded_bytes"].append(value)
        return value, len(value)

    monkeypatch.setattr(fs, "decode_base64_image", decode_b64)
    monkeypatch.setattr(fs, "decode_image_bytes", decode_bytes)
    monkeypatch.setattr(fs, "detect_faces", lambda img: state["faces"].get(img, []))
    monkeypatch.setattr(settings, "SIMILARITY_THRESHOLD", 0.25)  # γ=0.5 → 0.5
    return state


def test_stored_embedding_is_used_without_decoding_photo(fake_vision):
    fake_vision["faces"]["live"] = [SAME]
    m = fs.compare_face_with_stored("live", embedding=REF.tobytes(), ps_img=b"jpeg")
    assert (m.verified, m.source, m.score, m.threshold) == (True, "embedding", 1.0, 0.5)
    assert fake_vision["decoded_bytes"] == []


def test_photo_is_used_when_embedding_missing_or_broken(fake_vision):
    fake_vision["faces"].update({"live": [DIFFERENT], b"jpeg": [SAME]})
    m = fs.compare_face_with_stored("live", embedding=b"\x00" * 100, ps_img=b"jpeg")
    assert m.source == "photo"
    assert fake_vision["decoded_bytes"] == [b"jpeg"]
    assert not m.verified
    # GTSP solishtiruvi bilan bir xil shkala: sqrt(cosine).
    assert m.score == pytest.approx((1 / np.sqrt(512)) ** 0.5, abs=1e-4)


def test_no_usable_reference(fake_vision):
    m = fs.compare_face_with_stored("live", embedding=None, ps_img=b"no-face")
    assert (m.ref_detection, m.verified) == (False, False)


def test_live_frame_without_face(fake_vision):
    m = fs.compare_face_with_stored("live", embedding=REF.tobytes(), ps_img=None)
    assert (m.ref_detection, m.lv_detection, m.verified) == (True, False, False)


# ── Mini App servisi ──


def _slot_row(is_entered=False):
    stu = SimpleNamespace(
        id=1001, last_name="Aliyev", first_name="Ali", middle_name=None, imei="12345678901234",
        gr_n=3, sp_n=12, subject_name="Matematika", is_applied=False, is_entered=is_entered,
    )
    return (stu, SimpleNamespace(id=7, day=None, number=1), SimpleNamespace(id=77, name="Bino"),
            SimpleNamespace(name="1-smena", number=1), SimpleNamespace(name="Toshkent"))


def _run_service(monkeypatch, *, row=None, stored=(REF.tobytes(), b"jpeg"), match=None,
                 rejected=None):
    monkeypatch.setattr(svc, "_find_smena_student", lambda *_a, **_k: (rejected, row or _slot_row()))
    monkeypatch.setattr(svc, "_load_stored_face", lambda _db, _sid: stored)
    monkeypatch.setattr(svc, "_call_gtsp", pytest.fail)
    if match is not None:
        monkeypatch.setattr(fs, "compare_face_with_stored", lambda *_a, **_k: match)
    bot = SimpleNamespace(telegram_id=1, allowed_region_ids={3})
    return svc.face_verify_db(MagicMock(), bot, session_id=1, session_smena_id=7, region_id=3,
                              jshshir="12345678901234", selfie_b64="c2VsZmll")


def _match(**kw):
    params = dict(verified=True, score=0.8312, threshold=0.5, message="Mos", ref_detection=True,
                  lv_detection=True, source="embedding")
    params.update(kw)
    return fs.StoredFaceMatch(**params)


def test_service_verified_can_attend(monkeypatch):
    r = _run_service(monkeypatch, match=_match())
    assert (r.status, r.verified, r.can_attend, r.score, r.threshold) == ("in_smena", True, True, 83, 50)
    assert r.fio == "Aliyev Ali"
    assert r.photo_b64 == "anBlZw=="  # bazadagi rasm (b"jpeg")
    assert r.slot.student_id == 1001


def test_service_already_entered_cannot_attend_again(monkeypatch):
    r = _run_service(monkeypatch, row=_slot_row(is_entered=True), match=_match())
    assert (r.status, r.verified, r.can_attend) == ("in_smena", True, False)


def test_service_without_photo(monkeypatch):
    monkeypatch.setattr(fs, "compare_face_with_stored", pytest.fail)
    r = _run_service(monkeypatch, stored=(None, None))
    assert (r.status, r.can_attend) == ("no_photo", False)
    assert "GTSP" in r.message


def test_service_photo_without_face(monkeypatch):
    r = _run_service(monkeypatch, match=_match(verified=False, ref_detection=False, source=None))
    assert r.status == "no_photo"


def test_service_selfie_without_face(monkeypatch):
    r = _run_service(monkeypatch, match=_match(verified=False, lv_detection=False))
    assert (r.status, r.can_attend) == ("no_face", False)


def test_service_keeps_slot_rejection(monkeypatch):
    rejected = BotFaceVerifyResponse(status="wrong_slot", slot=BotStudentSlot(student_id=1, fio="X"))
    monkeypatch.setattr(svc, "_load_stored_face", pytest.fail)
    assert _run_service(monkeypatch, rejected=rejected).status == "wrong_slot"


# ── Desktop endpointi: POST /students/check-faceid-db ──


@pytest.fixture
def desktop(monkeypatch):
    app.dependency_overrides[get_current_active_user] = lambda: SimpleNamespace(id=5, is_active=True)
    app.dependency_overrides[get_db] = lambda: MagicMock()
    monkeypatch.setattr(student_ep, "_call_gtsp", pytest.fail)
    yield TestClient(app)
    app.dependency_overrides.clear()


def _post(client, **overrides):
    body = {"imei": "12345678901234", "lv_img": "bGl2ZQ==", "session_smena_id": 7, "zone_id": 77}
    body.update(overrides)
    return client.post("/api/v1/students/check-faceid-db", json=body)


def test_desktop_ok_returns_db_photo_fio_and_slot(desktop, monkeypatch):
    stu, tss, zone, smena, region = _slot_row()
    monkeypatch.setattr(student_ep, "_check_student_slot",
                        lambda *_a: (None, (stu, SimpleNamespace(id=7, day=None), zone, smena, region)))
    monkeypatch.setattr(student_ep, "_load_stored_face", lambda *_a: (REF.tobytes(), b"jpeg"))
    monkeypatch.setattr(fs, "compare_face_with_stored", lambda *_a, **_k: _match())
    r = _post(desktop)
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["status"], body["verified"], body["can_attend"]) == ("ok", True, True)
    assert (body["sname"], body["fname"], body["photo"]) == ("Aliyev", "Ali", "anBlZw==")
    assert body["matched_slot"]["session_smena_id"] == 7


def test_desktop_no_photo(desktop, monkeypatch):
    stu, tss, zone, smena, region = _slot_row()
    monkeypatch.setattr(student_ep, "_check_student_slot",
                        lambda *_a: (None, (stu, SimpleNamespace(id=7, day=None), zone, smena, region)))
    monkeypatch.setattr(student_ep, "_load_stored_face", lambda *_a: (None, None))
    monkeypatch.setattr(fs, "compare_face_with_stored", pytest.fail)
    body = _post(desktop).json()
    assert (body["status"], body["can_attend"]) == ("no_photo", False)


def test_desktop_slot_rejection_is_returned_as_is(desktop, monkeypatch):
    rejected = student_ep.CheckFaceidGtspResponse(status="not_in_test", message="yo'q")
    monkeypatch.setattr(student_ep, "_check_student_slot", lambda *_a: (rejected, None))
    monkeypatch.setattr(student_ep, "_load_stored_face", pytest.fail)
    assert _post(desktop).json()["status"] == "not_in_test"


def test_desktop_requires_14_digit_jshshir(desktop, monkeypatch):
    monkeypatch.setattr(student_ep, "_check_student_slot", pytest.fail)
    assert _post(desktop, imei="1234").status_code == 422
