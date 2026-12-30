"""Phase 5 trust — rate limiting, publish gate, GDPR user erasure."""
from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

ADMIN = {"Authorization": "Bearer tok"}


@pytest.fixture()
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    monkeypatch.setenv("PLNT_CLOUD_ADMIN_TOKEN", "tok")
    from tenancy import factory as tf
    from workflows import bookings_store as bs
    for m in (tf, bs):
        m.clear_cache()
    yield tmp_path
    for m in (tf, bs):
        m.clear_cache()


def _admin_client() -> TestClient:
    from surface.admin_v2 import router
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


def _provision(tid: str, business: dict | None = None):
    from surface.admin import provision_tenant_record
    provision_tenant_record(tid, display_name=tid,
                            extra={"owner_email": "m@x.com", "business": business or {}})


# ─────────────────────────────────────────────── rate limiting


def test_token_bucket_limits_then_refills():
    from surface.ratelimit import TokenBuckets

    tb = TokenBuckets(rate=60, per=60.0, burst=3)  # 1/sec, burst 3
    now = 1000.0
    assert [tb.allow("k", now=now) for _ in range(3)] == [True, True, True]
    assert tb.allow("k", now=now) is False           # burst exhausted
    assert tb.allow("k", now=now + 1.01) is True      # ~1 token refilled
    assert tb.allow("other", now=now) is True         # independent key


def test_rate_disabled_when_zero():
    from surface.ratelimit import TokenBuckets
    tb = TokenBuckets(rate=0, per=60.0, burst=1)
    assert all(tb.allow("k", now=1000.0) for _ in range(100))


def test_http_middleware_429s_flood(home, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HTTP_RATE", "60")
    monkeypatch.setenv("PLNT_CLOUD_HTTP_BURST", "2")
    import importlib
    from surface import ratelimit
    importlib.reload(ratelimit)  # pick up the tightened env

    app = FastAPI()
    app.middleware("http")(ratelimit.rate_limit_middleware)

    @app.get("/v1/thing")
    def thing() -> dict:
        return {"ok": True}

    c = TestClient(app)
    codes = [c.get("/v1/thing").status_code for _ in range(5)]
    assert codes[:2] == [200, 200]
    assert 429 in codes
    # Back to the defaults for the tests after this one. The tight limits are
    # still in the environment here, so they are taken out before the reload.
    monkeypatch.delenv("PLNT_CLOUD_HTTP_RATE")
    monkeypatch.delenv("PLNT_CLOUD_HTTP_BURST")
    importlib.reload(ratelimit)


def test_one_address_cannot_dodge_the_chat_limit_with_new_conversations(monkeypatch):
    from surface import ratelimit
    from surface.ratelimit import TokenBuckets

    monkeypatch.setattr(ratelimit, "_chat_limiter", TokenBuckets(rate=60, per=60.0, burst=5))
    monkeypatch.setattr(ratelimit, "_chat_ip_limiter", TokenBuckets(rate=60, per=60.0, burst=3))
    monkeypatch.setattr(ratelimit, "_chat_day_limiter", TokenBuckets(rate=1000, per=86400.0, burst=1000))
    # The session id is the caller's to choose: a fresh one for every message.
    said = [ratelimit.chat_allow("t1", f"u{i}", f"s{i}", "203.0.113.9") for i in range(5)]
    assert said == [True, True, True, False, False]
    # Somebody else is not held up by it.
    assert ratelimit.chat_allow("t1", "v", "s", "198.51.100.4") is True


def test_one_business_has_a_daily_ceiling_on_chat(monkeypatch):
    from surface import ratelimit
    from surface.ratelimit import TokenBuckets

    monkeypatch.setattr(ratelimit, "_chat_limiter", TokenBuckets(rate=60, per=60.0, burst=50))
    monkeypatch.setattr(ratelimit, "_chat_ip_limiter", TokenBuckets(rate=60, per=60.0, burst=50))
    monkeypatch.setattr(ratelimit, "_chat_day_limiter", TokenBuckets(rate=2, per=86400.0, burst=2))
    # Different people, different addresses, the same business.
    said = [ratelimit.chat_allow("t1", f"u{i}", "s", f"203.0.113.{i}") for i in range(4)]
    assert said == [True, True, False, False]
    assert ratelimit.chat_allow("t2", "u", "s", "203.0.113.200") is True


def test_one_address_can_only_make_a_few_bookings(monkeypatch):
    from surface import ratelimit
    from surface.ratelimit import TokenBuckets

    monkeypatch.setattr(ratelimit, "_book_limiter", TokenBuckets(rate=10, per=3600.0, burst=2))
    assert [ratelimit.book_allow("203.0.113.9") for _ in range(3)] == [True, True, False]
    assert ratelimit.book_allow("198.51.100.4") is True


def test_a_chat_opens_only_for_a_business_that_exists(home):
    """Opening a chat used to create the business it named: anyone could fill
    the disk, or take a name before its owner."""
    from surface.admin import verify_tenant_key

    _provision("t1", business={"name": "T1"})
    assert verify_tenant_key("t1", "") is True
    assert verify_tenant_key("made-up", "") is False
    assert not (home / "tenants" / "made-up").exists()


def test_cookies_are_marked_secure_once_the_site_is_https(home, monkeypatch):
    from surface.reservations import router

    app = FastAPI()
    app.include_router(router)
    monkeypatch.setenv("PLNT_CLOUD_PUBLIC_URL", "https://example.test")
    assert "secure" in TestClient(app).get("/v1/reservations/identity").headers["set-cookie"].lower()
    # A developer's http://localhost would never send a secure cookie back.
    monkeypatch.setenv("PLNT_CLOUD_PUBLIC_URL", "http://localhost:8080")
    assert "secure" not in TestClient(app).get("/v1/reservations/identity").headers["set-cookie"].lower()


def test_the_app_will_not_start_without_a_session_secret(home, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_DEV_OPEN", "1")
    from surface.app import create_app

    monkeypatch.delenv("PLNT_CLOUD_DEV_OPEN")
    monkeypatch.delenv("PLNT_CLOUD_SESSION_SECRET", raising=False)
    with pytest.raises(RuntimeError, match="PLNT_CLOUD_SESSION_SECRET"):
        create_app()
    monkeypatch.setenv("PLNT_CLOUD_SESSION_SECRET", "s3cret")
    paths = set(create_app().openapi()["paths"])
    # The parked mobile app's routes took no sign in; they stay gone.
    for gone in ("/v1/auth/magic-link/request", "/v1/auth/link-tenant", "/v1/bookings",
                 "/v1/users/{user_id}/bookings", "/v1/push/register",
                 "/v1/venues/{place_id}/services"):
        assert gone not in paths, gone
    assert "/v1/reservations" in paths


# ─────────────────────────────────────────────── publish gate


def _verify(tid: str) -> None:
    """Mark a tenant ownership-verified directly (bypasses the OTP email)."""
    from surface.admin import _load_meta, _save_meta
    meta = _load_meta(tid) or {}
    meta["verification"] = {"status": "verified", "method": "email"}
    _save_meta(tid, meta)


def test_publish_requires_location(home):
    _provision("t1", business={"name": "T1"})  # no lat/lng
    _verify("t1")
    c = _admin_client()
    r = c.patch("/v1/admin/tenants/t1/publish", json={"published": True}, headers=ADMIN)
    assert r.status_code == 400

    # With coords it publishes; get_business reflects it.
    c.patch("/v1/admin/tenants/t1/business", json={"lat": 1.0, "lng": 2.0}, headers=ADMIN)
    r = c.patch("/v1/admin/tenants/t1/publish", json={"published": True}, headers=ADMIN)
    assert r.status_code == 200 and r.json()["published"] is True
    assert c.get("/v1/admin/tenants/t1/business", headers=ADMIN).json()["published"] is True


def test_publish_blocked_until_verified(home):
    _provision("t1", business={"name": "T1", "lat": 1.0, "lng": 2.0})
    c = _admin_client()
    # Location is set but ownership is not proven → publish is refused.
    r = c.patch("/v1/admin/tenants/t1/publish", json={"published": True}, headers=ADMIN)
    assert r.status_code == 409
    assert c.get("/v1/admin/tenants/t1/business", headers=ADMIN).json()["verification"] == "unverified"

    _verify("t1")
    r = c.patch("/v1/admin/tenants/t1/publish", json={"published": True}, headers=ADMIN)
    assert r.status_code == 200 and r.json()["published"] is True
    assert c.get("/v1/admin/tenants/t1/business", headers=ADMIN).json()["verification"] == "verified"


def test_new_tenant_is_draft_by_default(home):
    _provision("t1", business={"name": "T1", "lat": 1.0, "lng": 2.0})
    c = _admin_client()
    assert c.get("/v1/admin/tenants/t1/business", headers=ADMIN).json()["published"] is False


def test_a_zone_and_closed_days_are_checked_when_saved(home):
    _provision("t1", business={"name": "T1"})
    c = _admin_client()

    def save(**body):
        return c.patch("/v1/admin/tenants/t1/business", json=body, headers=ADMIN)

    assert save(tz="Mars/Olympus").status_code == 422
    assert save(closed_dates=["25 December"]).status_code == 422
    assert save(closed_dates=["2026-02-30"]).status_code == 422
    saved = save(tz="Asia/Dubai", closed_dates=["2026-12-25", "2026-01-26", "2026-12-25"]).json()
    assert saved["tz"] == "Asia/Dubai"
    assert saved["closed_dates"] == ["2026-01-26", "2026-12-25"]
    assert save(paused_on="today").status_code == 422
    assert save(paused_on="2026-12-30").json()["paused_on"] == "2026-12-30"
    assert save(paused_on="").json()["paused_on"] == ""
    # A business that never chose a zone reads as India.
    _provision("t2", business={"name": "T2"})
    assert c.get("/v1/admin/tenants/t2/business", headers=ADMIN).json()["tz"] == "Asia/Kolkata"


# ─────────────────────────────────────────────── GDPR erasure


def test_delete_user_data_purges_bookings_and_audit(home):
    from workflows.bookings_store import bookings_for
    from tenancy.audit import write_event, read_events

    _provision("t1", business={"name": "T1"})
    store = bookings_for("t1")
    store.upsert_confirmed(idempotency_key="k1", booking_id="b1", business_id="x",
                           slot="s", user_contact="alice")
    store.upsert_confirmed(idempotency_key="k2", booking_id="b2", business_id="x",
                           slot="s", user_contact="bob")
    write_event(tenant_id="t1", session_id="s1", user_id="alice", role="classify_intent", status="ok")
    write_event(tenant_id="t1", session_id="s2", user_id="bob", role="classify_intent", status="ok")

    c = _admin_client()
    r = c.delete("/v1/admin/tenants/t1/users/alice", headers=ADMIN)
    assert r.status_code == 200
    body = r.json()
    assert body["bookings_removed"] == 1 and body["audit_events_removed"] == 1

    # Alice gone, Bob intact.
    remaining_users = {e["user_id"] for e in read_events("t1")}
    assert remaining_users == {"bob"}
    assert store.get("b1") is None and store.get("b2") is not None
