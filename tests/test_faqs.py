"""Feature A — curated Q&A bank: CRUD, storefront chips, enquiry injection."""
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
    tf.clear_cache()
    yield tmp_path
    tf.clear_cache()


def _client() -> TestClient:
    from surface.admin_v2 import router as a
    from surface.storefront import router as s
    app = FastAPI()
    app.include_router(a)
    app.include_router(s)
    return TestClient(app)


def _provision(tid: str):
    from surface.admin import provision_tenant_record
    provision_tenant_record(tid, display_name=tid, extra={
        "business": {"name": tid}, "verification": {"status": "verified"}})


def test_faqs_put_get_and_clean(home):
    _provision("t1")
    c = _client()
    r = c.put("/v1/admin/tenants/t1/faqs", headers=ADMIN, json={"faqs": [
        {"q": "Do you take walk-ins?", "a": "Yes, subject to availability."},
        {"q": "  ", "a": "dropped — blank q"},  # cleaned out
        {"q": "Parking?", "a": "Valet at the lobby."},
    ]})
    assert r.status_code == 200
    faqs = r.json()["faqs"]
    assert [f["q"] for f in faqs] == ["Do you take walk-ins?", "Parking?"]
    # GET round-trips.
    assert c.get("/v1/admin/tenants/t1/faqs", headers=ADMIN).json()["faqs"] == faqs


def test_storefront_exposes_faq_questions_as_chips(home):
    _provision("t1")
    c = _client()
    c.put("/v1/admin/tenants/t1/faqs", headers=ADMIN, json={"faqs": [
        {"q": "Do you take walk-ins?", "a": "Yes."},
        {"q": "Parking?", "a": "Valet."},
    ]})
    body = c.get("/v1/tenants/t1/storefront").json()
    assert body["faq_questions"] == ["Do you take walk-ins?", "Parking?"]


def test_enquiry_faqs_persist_for_injection(home):
    """The curated faqs land in tenant.json where the enquiry activity reads
    them (run_microagent injects meta['faqs'] into the enquiry inputs)."""
    from surface.admin import _load_meta

    _provision("t1")
    c = _client()
    c.put("/v1/admin/tenants/t1/faqs", headers=ADMIN,
          json={"faqs": [{"q": "Walk-ins?", "a": "Yes, till 8pm."}]})
    assert _load_meta("t1")["faqs"] == [{"q": "Walk-ins?", "a": "Yes, till 8pm."}]
