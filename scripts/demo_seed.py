#!/usr/bin/env python
"""Seed a handful of published, fully-configured demo tenants — famous South
Mumbai restaurants, salons, clinics, and pharmacies — so a fresh reviewer sees
real map pins with live Google photos/ratings and working agents immediately.

Each entry resolves a REAL Google business by `query` at seed time (needs a
Places key in .env), so the storefront shows live data like Google Maps. Set
PLNT_CLOUD_PLACES_KEY (or PLNT_CLOUD_API_KEY); without it the seed still works
but drops back to a plain `fallback` pin with no photos.

Idempotent: re-running updates config + republishes (existing tenants keep
their api_key). Writes straight to the per-tenant home via the same functions
the API uses — no running server required.

    set -a; . ./.env; set +a          # so Places resolves real places
    python scripts/demo_seed.py

Then open http://localhost:5173/atlas — restaurants (red), salons (violet),
clinics (blue), pharmacies (green) all appear as pins. Each has a working
agent + a curated Q&A bank. Set STRIPE_* in .env to exercise the deposit flow.
"""
from __future__ import annotations

import pathlib
import sys

# Run-from-anywhere: put the repo root on sys.path so `surface`/`services`
# import whether or not the package is installed and regardless of cwd.
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

_REST_HOURS = {d: [["12:00", "15:00"], ["19:00", "23:00"]]
               for d in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")}
_STYLIST_HOURS = {d: [["10:00", "18:00"]]
                  for d in ("mon", "tue", "wed", "thu", "fri", "sat")}
_CLINIC_HOURS = {d: [["09:00", "13:00"], ["16:00", "20:00"]]
                 for d in ("mon", "tue", "wed", "thu", "fri", "sat")}


def _rest(deposit=20000):
    return {"open_hours": _REST_HOURS, "turn_minutes": 90, "party_min": 1,
            "party_max": 8, "deposit_cents": deposit, "reminder_minutes": 30,
            "confirm_customer": True}


def _salon(deposit=30000):
    return {
        "services": [{"name": "Haircut", "duration_min": 45},
                     {"name": "Colour", "duration_min": 90}],
        "stylists": [{"name": "Priya", "hours": _STYLIST_HOURS},
                     {"name": "Marco", "hours": _STYLIST_HOURS}],
        "deposit_cents": deposit, "reminder_minutes": 30, "confirm_customer": True,
    }


def _clinic():
    # intake-clinic has no config_schema, but real_availability reads open_hours
    # directly — so a clinic still offers real 20-min appointment slots.
    return {"open_hours": _CLINIC_HOURS, "turn_minutes": 20, "party_min": 1,
            "party_max": 1, "deposit_cents": 0, "reminder_minutes": 60,
            "confirm_customer": True}


# Famous South Mumbai places. `category` drives the pin colour/vertical on the
# map (restaurant / salon / clinic→doctor / pharmacy). `fallback` is only used
# when Places is disabled/unreachable.
DEMOS = [
    # ─── restaurants ───────────────────────────────────────────────
    {
        "tid": "demo-leopold", "query": "Leopold Cafe Colaba Mumbai",
        "category": "restaurant", "agent": "booking-restaurant", "config": _rest(),
        "fallback": {"name": "Leopold Cafe", "address": "Colaba Causeway, Mumbai",
                     "lat": 18.9220, "lng": 72.8317},
        "faqs": [
            {"q": "Do you take walk-ins?", "a": "Yes, walk-ins are welcome subject to availability — booking a table guarantees your spot."},
            {"q": "Do you have vegetarian options?", "a": "Yes, we have a full vegetarian section on the menu."},
            {"q": "Are you kid-friendly?", "a": "Absolutely — we have a kids' menu and high chairs."},
        ],
    },
    {
        "tid": "demo-mondegar", "query": "Cafe Mondegar Colaba Mumbai",
        "category": "restaurant", "agent": "booking-restaurant", "config": _rest(15000),
        "fallback": {"name": "Cafe Mondegar", "address": "Colaba Causeway, Mumbai",
                     "lat": 18.9224, "lng": 72.8319},
        "faqs": [
            {"q": "What are you famous for?", "a": "Our all-day breakfast, cold beer, and the Mario Miranda murals on the walls."},
            {"q": "Do you have a bar?", "a": "Yes — we're a classic Colaba cafe-bar, open through the day and evening."},
            {"q": "Do you take card?", "a": "Yes, we accept cards and UPI."},
        ],
    },
    {
        "tid": "demo-trishna", "query": "Trishna Restaurant Fort Mumbai",
        "category": "restaurant", "agent": "booking-restaurant", "config": _rest(25000),
        "fallback": {"name": "Trishna", "address": "Kala Ghoda, Fort, Mumbai",
                     "lat": 18.9280, "lng": 72.8320},
        "faqs": [
            {"q": "What's your signature dish?", "a": "The Koliwada prawns and butter-pepper-garlic crab are our signatures."},
            {"q": "Do you have vegetarian options?", "a": "Yes, we have an extensive vegetarian menu alongside the seafood."},
            {"q": "Should I book ahead?", "a": "Strongly recommended — we're a small room and fill up fast in the evening."},
        ],
    },
    # ─── salons ────────────────────────────────────────────────────
    {
        "tid": "demo-bblunt", "query": "BBLUNT Salon Colaba Mumbai",
        "category": "salon", "agent": "booking-salon", "config": _salon(),
        "fallback": {"name": "BBLUNT Salon", "address": "Colaba, Mumbai",
                     "lat": 18.9151, "lng": 72.8242},
        "faqs": [
            {"q": "Do you take walk-ins?", "a": "We recommend booking, but we'll fit in walk-ins when a stylist is free."},
            {"q": "How long is a haircut?", "a": "A haircut takes about 45 minutes; colour is around 90 minutes."},
            {"q": "Can I request a specific stylist?", "a": "Yes — Priya and Marco are both available; just ask when you book."},
        ],
    },
    {
        "tid": "demo-enrich", "query": "Enrich Salon Colaba Mumbai",
        "category": "salon", "agent": "booking-salon", "config": _salon(20000),
        "fallback": {"name": "Enrich Salon", "address": "Colaba, Mumbai",
                     "lat": 18.9165, "lng": 72.8260},
        "faqs": [
            {"q": "Do you do bridal styling?", "a": "Yes, we offer bridal packages — best to book a consultation in advance."},
            {"q": "What services do you offer?", "a": "Haircuts, colour, styling, spa, and skincare."},
            {"q": "Are your products cruelty-free?", "a": "Yes, we use cruelty-free professional product lines."},
        ],
    },
    # ─── clinics (vertical: doctor) ────────────────────────────────
    {
        "tid": "demo-bombayhosp", "query": "Bombay Hospital Marine Lines Mumbai",
        "category": "clinic", "agent": "intake-clinic", "config": _clinic(),
        "fallback": {"name": "Bombay Hospital", "address": "Marine Lines, Mumbai",
                     "lat": 18.9430, "lng": 72.8280},
        "faqs": [
            {"q": "What are your OPD hours?", "a": "Outpatient consultations run 9am–1pm and 4pm–8pm, Monday to Saturday."},
            {"q": "Do I need an appointment?", "a": "Walk-ins are accepted, but booking a slot avoids the wait."},
            {"q": "Do you accept insurance?", "a": "Yes, we're empanelled with most major insurers — carry your card."},
        ],
    },
    {
        "tid": "demo-saifee", "query": "Saifee Hospital Charni Road Mumbai",
        "category": "clinic", "agent": "intake-clinic", "config": _clinic(),
        "fallback": {"name": "Saifee Hospital", "address": "Charni Road, Mumbai",
                     "lat": 18.9520, "lng": 72.8180},
        "faqs": [
            {"q": "How do I book a consultation?", "a": "Tell me the reason for your visit and a preferred window, and I'll offer slots."},
            {"q": "Where are you located?", "a": "We're on Maharshi Karve Road near Charni Road station."},
            {"q": "Do you have emergency services?", "a": "Yes, our emergency department is open 24/7."},
        ],
    },
    # ─── pharmacies ────────────────────────────────────────────────
    {
        "tid": "demo-wellness", "query": "Wellness Forever Pharmacy Colaba Mumbai",
        "category": "pharmacy", "agent": "enquiry-generic", "config": {},
        "fallback": {"name": "Wellness Forever", "address": "Colaba, Mumbai",
                     "lat": 18.9180, "lng": 72.8290},
        "faqs": [
            {"q": "Are you open 24 hours?", "a": "Yes, this branch is open 24/7 for medicines and essentials."},
            {"q": "Do you deliver?", "a": "Yes, we deliver locally — share your prescription and address to order."},
            {"q": "Do you stock this medicine?", "a": "Tell me the medicine name and I'll check availability for you."},
        ],
    },
    {
        "tid": "demo-apollopharm", "query": "Apollo Pharmacy Fort Mumbai",
        "category": "pharmacy", "agent": "enquiry-generic", "config": {},
        "fallback": {"name": "Apollo Pharmacy", "address": "Fort, Mumbai",
                     "lat": 18.9340, "lng": 72.8350},
        "faqs": [
            {"q": "What are your hours?", "a": "We're open 8am–11pm every day."},
            {"q": "Do you accept online prescriptions?", "a": "Yes — send a photo of your prescription and we'll prepare the order."},
            {"q": "Do you carry generic alternatives?", "a": "Yes, ask and we'll suggest a cost-effective generic where available."},
        ],
    },
]


# Colaba / Fort, South Mumbai — bias every lookup here so queries resolve to the
# right local branch (not a namesake across the city) and pins cluster together.
_BIAS = (18.9220, 72.8330)


def _resolve_business(d: dict) -> dict:
    """Resolve a real Google place for the demo, or fall back to a seeded pin.
    A real place_id makes the storefront fetch live photos/rating/hours."""
    from services import places

    fb = d["fallback"]
    if places.is_enabled():
        hits = places.search(d["query"], max_results=1, bias=_BIAS)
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
    # Demo tenants are pre-approved, so mark ownership verified — otherwise the
    # publish gate + map discovery would (correctly) hide them.
    meta["verification"] = {"status": "verified", "method": "seed"}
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
