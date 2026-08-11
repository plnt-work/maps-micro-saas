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

import pathlib
import sys

# Run-from-anywhere: put the repo root on sys.path so `surface`/`services`
# import whether or not the package is installed and regardless of cwd.
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

_OPEN_HOURS = {d: [["12:00", "15:00"], ["19:00", "23:00"]]
               for d in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")}
_STYLIST_HOURS = {d: [["10:00", "18:00"]]
                  for d in ("mon", "tue", "wed", "thu", "fri", "sat")}

# Colaba, Mumbai. Each demo resolves a REAL Google business by `query` at seed
# time, so the storefront shows live photos/rating/hours (like Google Maps).
# `fallback` seeds a sensible pin when the Places API is disabled/unreachable.
DEMOS = [
    {
        "tid": "demo-bistro",
        "query": "Leopold Cafe Colaba Mumbai",
        "category": "restaurant",
        "fallback": {"name": "Bistro Colaba",
                     "address": "Colaba Causeway, Mumbai",
                     "lat": 18.9220, "lng": 72.8317},
        "agent": "booking-restaurant",
        "config": {
            "open_hours": _OPEN_HOURS,
            "turn_minutes": 90,
            "party_min": 1,
            "party_max": 8,
            "deposit_cents": 20000,  # ₹200
            "reminder_minutes": 30,
            "confirm_customer": True,
        },
        "faqs": [
            {"q": "Do you take walk-ins?", "a": "Yes, walk-ins are welcome subject to availability — booking a table guarantees your spot."},
            {"q": "Is there parking?", "a": "Valet parking is available at the entrance."},
            {"q": "Do you have vegetarian options?", "a": "Yes, we have a full vegetarian section on the menu."},
            {"q": "Are you kid-friendly?", "a": "Absolutely — we have a kids' menu and high chairs."},
        ],
    },
    {
        "tid": "demo-salon",
        "query": "BBLUNT Salon Colaba Mumbai",
        "category": "salon",
        "fallback": {"name": "Studio Fringe",
                     "address": "Colaba, Mumbai",
                     "lat": 18.9151, "lng": 72.8242},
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
            "reminder_minutes": 30,
            "confirm_customer": True,
        },
        "faqs": [
            {"q": "Do you take walk-ins?", "a": "We recommend booking, but we'll fit in walk-ins when a stylist is free."},
            {"q": "How long is a haircut?", "a": "A haircut takes about 45 minutes; colour is around 90 minutes."},
            {"q": "Can I request a specific stylist?", "a": "Yes — Priya and Marco are both available; just ask when you book."},
            {"q": "Do you do bridal styling?", "a": "Yes, we offer bridal packages — best to book a consultation in advance."},
        ],
    },
]


def _resolve_business(d: dict) -> dict:
    """Resolve a real Google place for the demo, or fall back to a seeded pin.
    A real place_id makes the storefront fetch live photos/rating/hours."""
    from services import places

    fb = d["fallback"]
    if places.is_enabled():
        hits = places.search(d["query"], max_results=1)
        if hits:
            h = hits[0]
            return {
                "place_id": h.place_id,  # REAL id → live Google details
                "name": h.name or fb["name"],
                "address": h.address or fb["address"],
                "lat": h.latitude or fb["lat"],
                "lng": h.longitude or fb["lng"],
                "category": d["category"],
            }
        print(f"    (Places returned no hit for {d['query']!r} — using fallback pin)")
    else:
        print("    (Places API disabled — using fallback pin; no live photos)")
    return {
        "place_id": f"demo:{d['tid']}",
        "name": fb["name"], "address": fb["address"],
        "lat": fb["lat"], "lng": fb["lng"], "category": d["category"],
    }


def seed_one(d: dict) -> None:
    from surface.admin import provision_tenant_record, _load_meta, _save_meta
    from surface.admin_v2 import install_agent, AgentInstall

    tid = d["tid"]
    biz = _resolve_business(d)
    provision_tenant_record(tid, display_name=biz["name"], extra={
        "owner_email": "demo@plnt.work",
        "business": biz,
    })
    # Ensure business + published even if the tenant already existed (re-seed
    # refreshes the resolved place_id/coords).
    meta = _load_meta(tid) or {}
    meta["business"] = biz
    meta["published"] = True
    meta["faqs"] = d.get("faqs") or []
    _save_meta(tid, meta)

    install_agent(tid, d["agent"], AgentInstall(config=d["config"]))
    live = "real Google place" if not biz["place_id"].startswith("demo:") else "fallback pin"
    print(f"  ✓ {tid}: {biz['name']} ({d['category']}) — {d['agent']} installed, published [{live}]")


def main() -> None:
    print("Seeding demo tenants…")
    for d in DEMOS:
        seed_one(d)
    print("Done. Open http://localhost:5173/atlas")


if __name__ == "__main__":
    main()
