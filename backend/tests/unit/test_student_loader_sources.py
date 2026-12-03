"""Test.key → tashqi API manbasi tanlovi (`_build_load_context`)."""

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app.services import student_loader as sl

MS_URL = "https://api.example/stat/national-face/index?e_date={}&page={}"
PEDU_URL = "https://api.example/stat/peducation-face/index?e_date={}&page={}"


def _session(key):
    return SimpleNamespace(
        id=1,
        test=SimpleNamespace(key=key),
        smenas=[SimpleNamespace(day="2026-12-10")],
    )


@pytest.fixture
def maps(monkeypatch):
    monkeypatch.setattr(sl, "_build_region_zone_map", lambda db: {5: 50})
    monkeypatch.setattr(sl, "_build_building_zone_map", lambda db: {})
    monkeypatch.setattr(sl, "_build_smena_map", lambda db, sid: {(1, "2026-12-10"): 500})
    monkeypatch.setattr(sl.settings, "API_MS", MS_URL)
    monkeypatch.setattr(sl.settings, "API_MS_PEDU", PEDU_URL)


@pytest.mark.parametrize("key", ["ms-peducation", "MS-PEDUCATION"])
def test_ms_peducation_uses_own_url_and_ms_contract(maps, key):
    ctx = sl._build_load_context(MagicMock(), _session(key))
    ms_ctx = sl._build_load_context(MagicMock(), _session("ms"))

    assert ctx.url_template == PEDU_URL
    assert ms_ctx.url_template == MS_URL
    # Javob MS bilan bir xil — parser va sahifalash ham bir xil.
    assert ctx.parser is sl._parse_ms
    assert ctx.fetch_kwargs == ms_ctx.fetch_kwargs
    assert ctx.headers == {}


def test_missing_url_names_the_env_variable(maps, monkeypatch):
    monkeypatch.setattr(sl.settings, "API_MS_PEDU", "")
    with pytest.raises(sl.StudentLoadError, match=r"^API_MS_PEDU \.env da sozlanmagan$"):
        sl._build_load_context(MagicMock(), _session("ms-peducation"))


def test_unknown_key_is_rejected(maps):
    with pytest.raises(sl.StudentLoadError, match="ms-peducation"):
        sl._build_load_context(MagicMock(), _session("unknown"))
