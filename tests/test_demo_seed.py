"""The demo seed produces published, agent-installed tenants across all four
verticals that show up on the discovery map — the runnable-demo guarantee."""
from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient


@pytest.fixture()
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    from tenancy import factory as tf
    from microagents import loader
    for m in (tf, loader):
        m.clear_cache()
    yield tmp_path
    for m in (tf, loader):
        m.clear_cache()


def test_seed_publishes_all_verticals_with_agents(home):
    from scripts.demo_seed import DEMOS, seed_one
    from surface.discovery import router as disc_router
    from surface.storefront import router as store_router
    from microagents.loader import installed_enabled_slugs

    for d in DEMOS:
        seed_one(d)

    app = FastAPI()
    app.include_router(disc_router)
    app.include_router(store_router)
    c = TestClient(app)

    pins = {b["tenant_id"]: b for b in c.get("/v1/places/area").json()["businesses"]}
    # Every seeded tenant is published + verified → appears on the map.
    assert set(pins) == {d["tid"] for d in DEMOS}
    # All four verticals are represented.
    assert {p["category"] for p in pins.values()} == {"restaurant", "salon", "clinic", "pharmacy"}

    # Each tenant has its intended agent installed + enabled.
    for d in DEMOS:
        assert d["agent"] in installed_enabled_slugs(d["tid"])

    # Places is disabled in tests → the seed uses the fallback pin (real Google
    # place_ids + live photos/rating only happen when PLNT_CLOUD_PLACES_KEY is
    # set). The storefront still serves a valid, located business.
    sf = c.get("/v1/tenants/demo-leopold/storefront").json()["business"]
    assert sf["name"] == "Leopold Cafe"
    assert sf["lat"] and sf["lng"]
    assert sf["photos"] == [] and sf["rating"] is None  # no live data without a key
