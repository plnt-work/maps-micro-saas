"""Public map discovery — the real businesses that appear as pins on /atlas.

Returns only **published** tenants that have a location (Phase 5 gate), so the
consumer map shows real claimed businesses rather than the local sample seed.
A listing (a real place from Google that nobody has claimed yet) is shown too,
until the place's approved owner goes live here.
Each pin carries what the map's list and a tapped shop's card show: its kind,
its name in its own script, rating, one photo, hours and today's first free
times. The full page comes from the storefront endpoint.

    GET /v1/places/area?bbox=minLat,minLng,maxLat,maxLng&vertical=restaurant →
    { "businesses": [ {tenant_id, place_id, name, address, lat, lng, category,
                       listing, kind, name_local, rating, user_rating_count,
                       photo, hours, phone, books, book_label, whatsapp, free} ] }
"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Query

router = APIRouter(prefix="/v1/places", tags=["discovery"])

# A card shows this many of the day's free times.
FREE_SHOWN = 3


def _card(tid: str, meta: dict[str, Any], listing: bool) -> dict[str, Any]:
    """What the map shows of one business beyond its pin. A listing takes no
    bookings here, so it has no free times and no Book button."""
    from surface.storefront import _business
    from tenancy import clock, page
    from workflows.activities import booking_slugs, day_slots

    profile = _business(tid, meta) or {}
    doc = page.view(meta)
    book = next((a for a in doc["actions"] if a.get("type") == "book"), None)
    whatsapp = next((a for a in doc["actions"] if a.get("type") == "whatsapp"), None)
    slugs = [] if listing else booking_slugs(tid)
    free: list[str] = []
    if slugs and book is not None:
        today = clock.now(tid).date().isoformat()
        left = day_slots(tid, slugs[0], today)["left"]
        free = [t for t, n in sorted(left.items()) if n > 0][:FREE_SHOWN]
    photos = profile.get("photos") or []
    return {
        "kind": page.kind_of(meta),
        "name_local": str(doc["sign"].get("name_local") or ""),
        "rating": profile.get("rating"),
        "user_rating_count": profile.get("user_rating_count"),
        "photo": photos[0]["url"] if photos else "",
        "hours": profile.get("hours"),
        "phone": str(profile.get("phone") or ""),
        "books": bool(slugs and book is not None),
        "sample": bool(meta.get("sample")),
        "book_label": str((book or {}).get("label") or ""),
        "whatsapp": str((whatsapp or {}).get("number") or ""),
        "free": free,
    }


def _parse_bbox(bbox: str) -> tuple[float, float, float, float] | None:
    parts = [p.strip() for p in bbox.split(",")]
    if len(parts) != 4:
        return None
    try:
        min_lat, min_lng, max_lat, max_lng = (float(p) for p in parts)
    except ValueError:
        return None
    return min_lat, min_lng, max_lat, max_lng


@router.get("/area")
def area(
    bbox: str = Query(default=""),
    vertical: str = Query(default=""),
    limit: int = Query(default=200),
) -> dict[str, Any]:
    from surface.admin import _list_tenant_ids, _load_meta
    from surface.onboard import held_place, is_verified
    from surface.storefront import business_id

    box = _parse_bbox(bbox) if bbox else None
    want = vertical.strip().lower()
    out: list[dict[str, Any]] = []

    metas = {tid: _load_meta(tid) for tid in _list_tenant_ids()}

    def place(meta: dict[str, Any]) -> str:
        biz = meta.get("business")
        return str(biz.get("place_id") or "") if isinstance(biz, dict) else ""

    # A place whose approved owner has gone live: their own pin replaces the
    # listing, or a sample made of it.
    claimed = {held_place(m) for m in metas.values() if m and m.get("published")} - {""}

    for tid, meta in metas.items():
        listing = bool(meta and meta.get("listing"))
        # Only verified + published tenants surface as public map pins, and
        # listings whose place nobody here owns.
        if meta is None or not meta.get("published") or not (is_verified(meta) or listing):
            continue
        if (listing or meta.get("sample")) and place(meta) in claimed:
            continue
        biz = meta.get("business") if isinstance(meta.get("business"), dict) else {}
        lat, lng = biz.get("lat"), biz.get("lng")
        if lat is None or lng is None:
            continue
        lat, lng = float(lat), float(lng)
        if box is not None:
            min_lat, min_lng, max_lat, max_lng = box
            if not (min_lat <= lat <= max_lat and min_lng <= lng <= max_lng):
                continue
        category = str(biz.get("category") or "")
        if want and want not in category.lower():
            continue
        out.append({
            "tenant_id": tid,
            "place_id": business_id(tid, biz),
            "name": str(biz.get("name") or meta.get("display_name") or tid),
            "address": str(biz.get("address") or ""),
            "lat": lat,
            "lng": lng,
            "category": category,
            "listing": listing,
            **_card(tid, meta, listing),
        })
        if len(out) >= limit:
            break

    return {"businesses": out}
