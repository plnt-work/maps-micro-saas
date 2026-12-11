"""Config-driven availability — the real_availability Activity reads the
tenant's installed booking-agent config.json and computes house-rules slots.

An unconfigured agent reports configured=False so the workflow falls back to
the check_availability LLM skill (back-compat)."""
from __future__ import annotations

import json

import pytest

TID = "t1"


@pytest.fixture()
def tmp_home(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")

    from datetime import datetime, timezone
    from microagents import loader
    from tenancy import clock, factory as tf
    for mod in (tf, loader):
        mod.clear_cache()
    # The days these tests ask about are in August 2026; a time that has
    # passed is not offered, so the clock is set before them.
    monkeypatch.setattr(clock, "_utcnow", lambda: datetime(2026, 8, 1, tzinfo=timezone.utc))
    yield tmp_path
    for mod in (tf, loader):
        mod.clear_cache()


def _install(slug: str, version: str, config: dict) -> None:
    import shutil
    from microagents import SKILLS_DIR
    from tenancy.factory import for_tenant

    dest = for_tenant(TID).agents_dir / f"{slug}@{version}"
    shutil.copytree(SKILLS_DIR / slug, dest, dirs_exist_ok=True)
    (dest / "config.json").write_text(json.dumps(config), encoding="utf-8")


async def _availability(**kw) -> dict:
    from workflows.activities import real_availability

    return await real_availability({"tenant_id": TID, **kw})


# 2026-08-14 is a Friday; 2026-08-16 is a Sunday.


@pytest.mark.asyncio
async def test_restaurant_config_yields_real_slots(tmp_home):
    _install("booking-restaurant", "0.9.1", {
        "open_hours": {"fri": [["18:00", "20:00"]]},
        "turn_minutes": 60,
        "party_min": 1, "party_max": 8,
    })
    out = await _availability(slug="booking-restaurant", date="2026-08-14")
    assert out["configured"] is True
    assert out["slots"] == ["2026-08-14T18:00:00", "2026-08-14T19:00:00"]


@pytest.mark.asyncio
async def test_closed_day_returns_empty(tmp_home):
    _install("booking-restaurant", "0.9.1", {
        "open_hours": {"fri": [["18:00", "20:00"]]},  # no sun window
        "turn_minutes": 60,
    })
    out = await _availability(slug="booking-restaurant", date="2026-08-16")
    assert out["configured"] is True
    assert out["slots"] == []


@pytest.mark.asyncio
async def test_unconfigured_agent_uses_vertical_default(tmp_home):
    # Installed with no schedule config → falls back to the per-vertical
    # default (lunch + dinner turns) so slots are real/bounded, not
    # LLM-invented. The merchant's own config always overrides this.
    _install("booking-restaurant", "0.9.1", {"confirm_before_mutation": True})
    out = await _availability(slug="booking-restaurant", date="2026-08-14")
    assert out["configured"] is True
    # Default lunch 12:00–15:00 + dinner 19:00–23:00, 90-min turns.
    assert out["slots"] == [
        "2026-08-14T12:00:00", "2026-08-14T13:30:00",
        "2026-08-14T19:00:00", "2026-08-14T20:30:00", "2026-08-14T22:00:00",
    ]


@pytest.mark.asyncio
async def test_date_hint_resolves_to_iso(tmp_home):
    _install("booking-restaurant", "0.9.1", {
        "open_hours": {"sat": [["12:00", "13:00"]]},
        "turn_minutes": 60,
    })
    # 2026-08-14 is Friday → "tomorrow" is Saturday 2026-08-15.
    out = await _availability(
        slug="booking-restaurant", date_hint="tomorrow", today="2026-08-14",
    )
    assert out["slots"] == ["2026-08-15T12:00:00"]


@pytest.mark.asyncio
async def test_salon_config_yields_stylist_slots(tmp_home):
    _install("booking-salon", "0.9.0", {
        "services": [{"name": "Haircut", "duration_min": 60}],
        "stylists": [{"name": "Priya", "hours": {"fri": [["10:00", "12:00"]]}}],
    })
    out = await _availability(
        slug="booking-salon", date="2026-08-14", service_name="Haircut",
    )
    assert out["configured"] is True
    assert out["slots"] == [
        {"time": "2026-08-14T10:00:00", "stylist": "Priya"},
        {"time": "2026-08-14T11:00:00", "stylist": "Priya"},
    ]
