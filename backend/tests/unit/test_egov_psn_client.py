"""E-GOV PSN klienti: tarmoq xatolari, batch to'xtatish va muddat.

Prod'da token so'rovi "timed out" bilan tushgan edi — xabarda host ham,
bosqich ham yo'q edi. Bu testlar xabar tushunarli bo'lishini, login/parol
(token URL ining query qismi) hech qachon chiqmasligini va PSN serveriga
ulanib bo'lmaganda batch gunicorn timeout'idan oldin tugashini tekshiradi.
"""

import json
import time

import httpx
import pytest

from app.config import Settings
from app.services import egov_psn_client as c

TOKEN_URL = "https://iskm.egov.uz:9444/oauth2/token?grant_type=password&username=u1&password=S3cr3t"
PSN_URL = "https://apimgw.egov.uz:8243/gcp/docrest/v1"


def _pinfls(n: int) -> list[str]:
    # "327019661xxxxx" — 1996-01-27, birth_date_from_pinfl o'tadi.
    return [f"327019661{i:05d}" for i in range(n)]


@pytest.fixture(autouse=True)
def _no_env_proxy(monkeypatch):
    for name in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(c.urllib.request, "getproxies", lambda: {})


# ─── describe_transport_error ─────────────────────────────────────────────


def test_connect_timeout_names_host_port_ip_and_hides_credentials(monkeypatch):
    monkeypatch.setattr(c, "_resolved_ips", lambda host, port: ["10.190.44.4"])
    req = httpx.Request("POST", TOKEN_URL)
    msg = c.describe_transport_error(httpx.ConnectTimeout("timed out", request=req), TOKEN_URL)

    assert "iskm.egov.uz:9444" in msg
    assert "10.190.44.4" in msg
    assert "10 s" in msg
    assert "S3cr3t" not in msg and "u1" not in msg and "password" not in msg


def test_connect_error_without_dns_answer_points_to_dns(monkeypatch):
    monkeypatch.setattr(c, "_resolved_ips", lambda host, port: [])
    req = httpx.Request("POST", TOKEN_URL)
    exc = httpx.ConnectError("[Errno -2] Name or service not known", request=req)
    msg = c.describe_transport_error(exc, TOKEN_URL)

    assert "iskm.egov.uz" in msg and "DNS" in msg


def test_read_timeout_says_server_accepted_but_did_not_answer():
    req = httpx.Request("POST", PSN_URL)
    msg = c.describe_transport_error(httpx.ReadTimeout("timed out", request=req), PSN_URL)

    assert "apimgw.egov.uz:8243" in msg
    assert "30 s" in msg and "javob bermadi" in msg


def test_env_proxy_is_reported_without_its_credentials(monkeypatch):
    monkeypatch.setattr(c, "_resolved_ips", lambda host, port: ["10.190.44.4"])
    monkeypatch.setattr(
        c.urllib.request, "getproxies", lambda: {"https": "http://px:pw@proxy.local:3128"}
    )
    monkeypatch.setattr(c.urllib.request, "proxy_bypass_environment", lambda host, proxies=None: False)
    req = httpx.Request("POST", TOKEN_URL)
    msg = c.describe_transport_error(httpx.ConnectTimeout("timed out", request=req), TOKEN_URL)

    assert "proxy.local:3128" in msg
    assert "px:pw" not in msg and "pw@" not in msg


def test_token_transport_error_becomes_readable_auth_error(monkeypatch):
    monkeypatch.setattr(c.settings, "API_GET_TOKEN_EGOV", TOKEN_URL)
    monkeypatch.setattr(c, "_resolved_ips", lambda host, port: ["10.190.44.4"])
    real_client = httpx.Client

    def handler(request):
        raise httpx.ConnectTimeout("timed out", request=request)

    monkeypatch.setattr(
        httpx, "Client",
        lambda **kw: real_client(transport=httpx.MockTransport(handler), timeout=kw.get("timeout")),
    )
    c.reset_access_token()
    with pytest.raises(c.EgovAuthError) as ei:
        c.get_access_token()

    msg = str(ei.value)
    assert "iskm.egov.uz:9444" in msg and "10.190.44.4" in msg
    assert "S3cr3t" not in msg


# ─── fetch_documents: batch to'xtatish ────────────────────────────────────


@pytest.fixture
def psn_env(monkeypatch):
    monkeypatch.setattr(c.settings, "API_GET_TOKEN_EGOV", TOKEN_URL)
    monkeypatch.setattr(c.settings, "API_PSN_EGOV", PSN_URL)
    monkeypatch.setattr(c, "get_access_token", lambda **kw: "tok")
    monkeypatch.setattr(c, "_backoff", lambda attempt: 0.0)
    monkeypatch.setattr(c, "_resolved_ips", lambda host, port: ["10.190.44.4"])
    real_client = httpx.Client

    def install(handler):
        monkeypatch.setattr(
            httpx, "Client",
            lambda **kw: real_client(transport=httpx.MockTransport(handler), timeout=kw.get("timeout")),
        )

    return install


def _ok_response(pinfl: str) -> httpx.Response:
    return httpx.Response(
        200, json={"result": 1, "data": [{"current_document": f"AD{pinfl[-7:]}"}]}
    )


def test_unreachable_psn_stops_batch_instead_of_retrying_every_pinfl(psn_env):
    calls = 0

    def handler(request):
        nonlocal calls
        calls += 1
        raise httpx.ConnectTimeout("timed out", request=request)

    psn_env(handler)
    pinfls = _pinfls(50)
    with pytest.raises(c.EgovUnreachable) as ei:
        c.fetch_documents(pinfls, workers=5)

    assert "apimgw.egov.uz:8243" in str(ei.value)
    # To'xtatilmasa 50 × MAX_RETRIES = 150 ta urinish bo'lardi.
    assert calls <= 5 * c.MAX_RETRIES


def test_partial_results_are_kept_when_psn_becomes_unreachable(psn_env):
    good = set(_pinfls(3))

    def handler(request):
        pinfl = json.loads(request.content)["pinpp"]
        if pinfl in good:
            return _ok_response(pinfl)
        raise httpx.ConnectTimeout("timed out", request=request)

    psn_env(handler)
    ok, errors = c.fetch_documents(_pinfls(20), workers=1)

    assert set(ok) == good
    assert len(errors) == 17
    assert all("ulanib bo'lmadi" in e for e in errors.values())


def test_read_timeout_does_not_abort_batch(psn_env):
    bad = _pinfls(1)[0]

    def handler(request):
        pinfl = json.loads(request.content)["pinpp"]
        if pinfl == bad:
            raise httpx.ReadTimeout("timed out", request=request)
        return _ok_response(pinfl)

    psn_env(handler)
    ok, errors = c.fetch_documents(_pinfls(10), workers=3)

    assert len(ok) == 9
    assert list(errors) == [bad] and "javob bermadi" in errors[bad]


# ─── _BatchGate: muddat ───────────────────────────────────────────────────


def test_gate_refuses_new_attempts_after_deadline():
    gate = c._BatchGate(deadline=time.monotonic() - 1)
    with pytest.raises(c.EgovError) as ei:
        gate.wait()
    assert ei.value.retryable


def test_gate_does_not_sleep_past_deadline():
    gate = c._BatchGate(deadline=time.monotonic() + 0.5)
    started = time.monotonic()
    with pytest.raises(c.EgovError):
        gate.sleep(120)  # masalan, 429 Retry-After: 120
    assert time.monotonic() - started < 0.2


# ─── config: eski `.env.example` nomi ─────────────────────────────────────


def test_auth_token_accepts_legacy_env_name(monkeypatch):
    monkeypatch.delenv("API_AUTH_TOKEN_EGOV", raising=False)
    monkeypatch.setenv("API_AUTH_TOKEN", "legacy-value")
    assert Settings(_env_file=None).API_AUTH_TOKEN_EGOV == "legacy-value"

    monkeypatch.setenv("API_AUTH_TOKEN_EGOV", "new-value")
    assert Settings(_env_file=None).API_AUTH_TOKEN_EGOV == "new-value"
