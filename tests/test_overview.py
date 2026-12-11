"""Overview endpoint tests — real aggregates over a tmp PLNT_CLOUD_HOME.

Covers the /overview contract the frontend Merchant Home codes against:
seeded tenant → correct aggregates + shape; fresh tenant → zeros/empties;
unknown tenant → 404.
"""
from __future__ import annotations

import time
from datetime import datetime, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

ADMIN_TOKEN = "test-admin-token"
AUTH = {"Authorization": f"Bearer {ADMIN_TOKEN}"}
TID = "t1"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    monkeypatch.setenv("PLNT_CLOUD_ADMIN_TOKEN", ADMIN_TOKEN)

    from memory import memori_adapter as ma
    from tenancy import factory as tf
    from workflows import bookings_store as bs
    from services import orders_store as os_
    from microagents import loader

    for mod in (ma, tf, bs, os_, loader):
        mod.clear_cache()

    from surface.admin_v2 import router
    app = FastAPI()
    app.include_router(router)
    yield TestClient(app), tmp_path

    for mod in (ma, tf, bs, os_, loader):
        mod.clear_cache()


def _provision(business: dict | None = None):
    from surface.admin import provision_tenant_record
    extra = {"owner_email": "m@x.com"}
    if business is not None:
        extra["business"] = business
    provision_tenant_record(TID, display_name="T1", extra=extra)


def _install(slug: str, version: str):
    import shutil
    from microagents import SKILLS_DIR
    from tenancy.factory import for_tenant

    dest = for_tenant(TID).agents_dir / f"{slug}@{version}"
    shutil.copytree(SKILLS_DIR / slug, dest, dirs_exist_ok=True)


def _today_iso() -> str:
    from tenancy import clock
    return clock.now(TID).date().isoformat()


# ─────────────────────────────────────────────────────────── 404


def test_overview_unknown_tenant_404(client):
    c, _ = client
    r = c.get("/v1/admin/tenants/nope/overview", headers=AUTH)
    assert r.status_code == 404


# ─────────────────────────────────────────────────────────── fresh tenant


def test_overview_fresh_tenant_zeros(client):
    c, _ = client
    _provision()

    r = c.get(f"/v1/admin/tenants/{TID}/overview", headers=AUTH)
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"today", "agents", "needs_attention", "totals"}
    assert body["today"] == {
        "bookings_count": 0, "next_booking": None, "bookings": [],
    }
    assert body["agents"] == []
    assert body["needs_attention"] == []
    assert body["totals"] == {
        "conversations_7d": 0, "bookings_7d": 0, "users_7d": 0,
        "deposits_7d_cents": 0,
    }


# ─────────────────────────────────────────────────────────── seeded tenant


def test_overview_seeded_aggregates(client):
    c, _ = client
    _provision({"name": "T1", "address": "x"})
    _install("booking-restaurant", "0.9.1")

    from workflows.bookings_store import bookings_for
    from tenancy.audit import write_event

    today = _today_iso()
    store = bookings_for(TID)
    # Two confirmed bookings today, one tomorrow (excluded from `today`).
    store.upsert_confirmed(
        idempotency_key="k1", booking_id="bkg_1", business_id="biz-1",
        slot=f"{today}T20:00:00", user_contact="Meera",
    )
    store.upsert_confirmed(
        idempotency_key="k2", booking_id="bkg_2", business_id="biz-1",
        slot=f"{today}T19:45:00", user_contact="Rohan",
    )
    store.upsert_confirmed(
        idempotency_key="k3", booking_id="bkg_3", business_id="biz-1",
        slot="2099-01-01T12:00:00", user_contact="Later",
    )

    # Audit: two sessions, two users; booking-restaurant role has 1 session.
    write_event(tenant_id=TID, session_id="s1", user_id="u-a", role="classify_intent")
    write_event(tenant_id=TID, session_id="s1", user_id="u-a", role="booking-restaurant")
    write_event(tenant_id=TID, session_id="s2", user_id="u-b", role="classify_intent")

    r = c.get(f"/v1/admin/tenants/{TID}/overview", headers=AUTH)
    assert r.status_code == 200
    body = r.json()

    # today — sorted by time, earliest first; tomorrow excluded.
    today_block = body["today"]
    assert today_block["bookings_count"] == 2
    assert [b["user"] for b in today_block["bookings"]] == ["Rohan", "Meera"]
    assert today_block["bookings"][0]["status"] == "confirmed"
    assert today_block["next_booking"]["name"] == "Rohan"
    assert today_block["next_booking"]["time"] == f"{today}T19:45:00"

    # agents — installed+enabled with catalog display name + real chat count.
    agents = {a["slug"]: a for a in body["agents"]}
    assert "booking-restaurant" in agents
    assert agents["booking-restaurant"]["display_name"] == "Table bookings"
    assert agents["booking-restaurant"]["chats_7d"] == 1
    assert agents["booking-restaurant"]["enabled"] is True

    # totals — 2 distinct sessions, 2 distinct users, 3 bookings created in 7d,
    # no paid deposits.
    assert body["totals"] == {
        "conversations_7d": 2, "bookings_7d": 3, "users_7d": 2,
        "deposits_7d_cents": 0,
    }
    assert body["needs_attention"] == []


def test_overview_needs_attention_from_compensation(client):
    c, _ = client
    _provision()

    from workflows.bookings_store import bookings_for

    store = bookings_for(TID)
    store.upsert_confirmed(
        idempotency_key="k1", booking_id="bkg_1", business_id="biz-1",
        slot="2099-01-01T20:00:00", user_contact="u-a",
    )
    # A plain user cancel is NOT an attention signal; only compensation is.
    store.upsert_confirmed(
        idempotency_key="k2", booking_id="bkg_2", business_id="biz-1",
        slot="2099-01-01T21:00:00", user_contact="u-b",
    )
    store.cancel("bkg_1", "compensation: notify failed (ActivityError)")
    store.cancel("bkg_2", "user changed mind")

    r = c.get(f"/v1/admin/tenants/{TID}/overview", headers=AUTH)
    na = r.json()["needs_attention"]
    assert len(na) == 1
    assert na[0]["kind"] == "booking_failed"
    assert "bkg_1" in na[0]["detail"]
    assert isinstance(na[0]["ts"], (int, float))


def test_overview_deposits_counts_only_paid(client):
    """deposits_7d_cents sums captured (paid) deposits only — a requested but
    unpaid deposit doesn't inflate the merchant's no-show-protection figure."""
    c, _ = client
    _provision({"name": "T1", "address": "x"})
    from workflows.bookings_store import bookings_for

    store = bookings_for(TID)
    store.upsert_confirmed(
        idempotency_key="p1", booking_id="paid_1", business_id="b",
        slot="2099-01-01T20:00:00", user_contact="u-a",
        deposit_cents=20000, payment_status="paid",
    )
    store.upsert_confirmed(
        idempotency_key="p2", booking_id="unpaid_1", business_id="b",
        slot="2099-01-01T21:00:00", user_contact="u-b",
        deposit_cents=50000, payment_status="requires_payment",
    )

    totals = c.get(f"/v1/admin/tenants/{TID}/overview", headers=AUTH).json()["totals"]
    assert totals["deposits_7d_cents"] == 20000  # only the paid one


def test_today_is_the_business_date_not_the_server_date(client, monkeypatch):
    """At 01:30 AM in India it is still yesterday in UTC, and the day's
    bookings were missing from Today until 5:30 AM."""
    from tenancy import clock
    from workflows.bookings_store import bookings_for

    c, _ = client
    _provision(business={"name": "T1"})
    monkeypatch.setattr(clock, "_utcnow", lambda: datetime(2026, 12, 10, 20, 0, tzinfo=timezone.utc))
    store = bookings_for(TID)
    store.upsert_confirmed(idempotency_key="k1", booking_id="b1", business_id="x",
                           slot="2026-12-11T10:30:00", user_contact="asha")
    store.upsert_confirmed(idempotency_key="k2", booking_id="b2", business_id="x",
                           slot="2026-12-10T10:30:00", user_contact="ravi")
    today = c.get(f"/v1/admin/tenants/{TID}/overview", headers=AUTH).json()["today"]
    assert [b["time"] for b in today["bookings"]] == ["2026-12-11T10:30:00"]
