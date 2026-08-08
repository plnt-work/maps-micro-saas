"""Public storefront endpoint — business card + installed/enabled agents.

Contract consumed by Agent A3's consumer map:
    GET /v1/tenants/{tid}/storefront →
    {"tenant_id", "business": {...}|null, "agents": [{slug,display_name,vertical}]}
"""
from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

ADMIN_TOKEN = "test-admin-token"
AUTH = {"Authorization": f"Bearer {ADMIN_TOKEN}"}
TID = "bakasur"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    monkeypatch.setenv("PLNT_CLOUD_ADMIN_TOKEN", ADMIN_TOKEN)

    from tenancy import factory as tf
    from microagents import loader
    for mod in (tf, loader):
        mod.clear_cache()

    from surface.admin_v2 import router as admin_v2_router
    from surface.storefront import router as storefront_router
    app = FastAPI()
    app.include_router(admin_v2_router)
    app.include_router(storefront_router)
    yield TestClient(app), tmp_path

    for mod in (tf, loader):
        mod.clear_cache()


def _provision(business: dict | None):
    from surface.admin import provision_tenant_record
    extra = {"owner_email": "m@x.com"}
    if business is not None:
        extra["business"] = business
    provision_tenant_record(TID, display_name="Bakasur", extra=extra)


def test_storefront_404_for_unknown_tenant(client):
    c, _ = client
    r = c.get("/v1/tenants/nope/storefront")
    assert r.status_code == 404


def test_storefront_business_and_no_agents(client):
    c, _ = client
    _provision({
        "place_id": "p1", "name": "Bakasur",
        "address": "12 MG Rd, Bengaluru", "lat": 12.97, "lng": 77.59,
    })
    r = c.get(f"/v1/tenants/{TID}/storefront")
    assert r.status_code == 200
    body = r.json()
    assert body["tenant_id"] == TID
    assert set(body) == {"tenant_id", "business", "agents"}
    biz = body["business"]
    assert set(biz) == {"name", "address", "lat", "lng", "category"}
    assert biz["name"] == "Bakasur"
    assert biz["lat"] == 12.97 and biz["lng"] == 77.59
    assert body["agents"] == []


def test_storefront_null_business(client):
    c, _ = client
    _provision(None)
    r = c.get(f"/v1/tenants/{TID}/storefront")
    assert r.status_code == 200
    assert r.json()["business"] is None


def test_storefront_lists_enabled_agents_only(client):
    c, _ = client
    _provision({"place_id": "p1", "name": "Bakasur", "address": "x"})
    # Install two, disable one — only the enabled one shows.
    c.post(f"/v1/admin/tenants/{TID}/agents/booking-restaurant", headers=AUTH)
    c.post(f"/v1/admin/tenants/{TID}/agents/enquiry-generic", headers=AUTH)
    c.patch(f"/v1/admin/tenants/{TID}/agents/enquiry-generic",
            headers=AUTH, json={"enabled": False})

    r = c.get(f"/v1/tenants/{TID}/storefront")
    agents = r.json()["agents"]
    assert len(agents) == 1
    a = agents[0]
    assert set(a) == {"slug", "display_name", "vertical"}
    assert a["slug"] == "booking-restaurant"
    assert a["display_name"] == "Table Booking (Restaurant)"
    assert a["vertical"] == "restaurant"
