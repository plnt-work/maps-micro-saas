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
    importlib.reload(ratelimit)  # restore defaults for other tests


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
