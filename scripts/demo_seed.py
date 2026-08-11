#!/usr/bin/env python
"""Seed two published, fully-configured demo tenants — one restaurant, one
salon — so a fresh reviewer sees real map pins with working agents immediately.

Idempotent: re-running updates config + republishes (existing tenants keep
their api_key). Writes straight to the per-tenant home via the same functions
the API uses — no running server required.

    python scripts/demo_seed.py

Then open:
    http://localhost:5173/atlas                       (both pins on the map)
    http://localhost:5173/console?tenant=demo-bistro  (restaurant console)
    http://localhost:5173/console?tenant=demo-salon   (salon console)

Set STRIPE_SECRET_KEY / STRIPE_PUBLISHABLE_KEY in .env first to exercise the
deposit flow (both demos configure a small deposit).
"""
from __future__ import annotations

_OPEN_HOURS = {d: [["12:00", "15:00"], ["19:00", "23:00"]]
               for d in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")}
_STYLIST_HOURS = {d: [["10:00", "18:00"]]
                  for d in ("mon", "tue", "wed", "thu", "fri", "sat")}

# Colaba, Mumbai — the two demo businesses sit a few hundred metres apart so
# both pins land in the same map view.
DEMOS = [
    {
        "tid": "demo-bistro",
        "name": "Bistro Colaba",
        "category": "restaurant",
        "address": "Shahid Bhagat Singh Rd, Colaba, Mumbai",
        "lat": 18.9220, "lng": 72.8330,
        "phone": "+91 22 2202 0000",
        "summary": "Coastal small-plates & wood-fired grills since 2011.",
        "agent": "booking-restaurant",
        "config": {
            "open_hours": _OPEN_HOURS,
            "turn_minutes": 90,
            "party_min": 1,
            "party_max": 8,
            "deposit_cents": 20000,  # ₹200
        },
    },
    {
        "tid": "demo-salon",
        "name": "Studio Fringe",
        "category": "salon",
        "address": "Nowroji Furdoonji Rd, Colaba, Mumbai",
        "lat": 18.9165, "lng": 72.8295,
        "phone": "+91 22 2288 0000",
        "summary": "Precision cuts, colour & styling in the heart of Colaba.",
        "agent": "booking-salon",
        "config": {
            "services": [
                {"name": "Haircut", "duration_min": 45},
                {"name": "Colour", "duration_min": 90},
            ],
            "stylists": [
                {"name": "Priya", "hours": _STYLIST_HOURS},
                {"name": "Marco", "hours": _STYLIST_HOURS},
            ],
            "deposit_cents": 30000,  # ₹300
        },
    },
]


def seed_one(d: dict) -> None:
    from surface.admin import provision_tenant_record, _load_meta, _save_meta
    from surface.admin_v2 import install_agent, AgentInstall

    tid = d["tid"]
    provision_tenant_record(tid, display_name=d["name"], extra={
        "owner_email": "demo@plnt.work",
        "business": {
            "place_id": f"demo:{tid}",
            "name": d["name"],
            "address": d["address"],
            "lat": d["lat"], "lng": d["lng"],
            "category": d["category"],
            "phone": d["phone"],
            "summary": d["summary"],
        },
    })
    # Ensure business fields + published even if the tenant already existed.
    meta = _load_meta(tid) or {}
    biz = dict(meta.get("business") or {})
    biz.update({
        "place_id": f"demo:{tid}", "name": d["name"], "address": d["address"],
        "lat": d["lat"], "lng": d["lng"], "category": d["category"],
        "phone": d["phone"], "summary": d["summary"],
    })
    meta["business"] = biz
    meta["published"] = True
    _save_meta(tid, meta)

    install_agent(tid, d["agent"], AgentInstall(config=d["config"]))
    print(f"  ✓ {tid}: {d['name']} ({d['category']}) — {d['agent']} installed, published")


def main() -> None:
    print("Seeding demo tenants…")
    for d in DEMOS:
        seed_one(d)
    print("Done. Open http://localhost:5173/atlas")


if __name__ == "__main__":
    main()
