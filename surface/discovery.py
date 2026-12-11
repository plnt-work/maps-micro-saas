"""Public map discovery — the real businesses that appear as pins on /atlas.

Returns only **published** tenants that have a location (Phase 5 gate), so the
consumer map shows real claimed businesses rather than the local sample seed.
Lightweight per-pin payload; the client fetches the full profile from the
storefront endpoint when a pin is selected.

    GET /v1/places/area?bbox=minLat,minLng,maxLat,maxLng&vertical=restaurant →
    { "businesses": [ {tenant_id, place_id, name, address, lat, lng, category} ] }
"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Query

router = APIRouter(prefix="/v1/places", tags=["discovery"])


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
    from surface.onboard import is_verified
    from surface.storefront import business_id

    box = _parse_bbox(bbox) if bbox else None
    want = vertical.strip().lower()
    out: list[dict[str, Any]] = []

    for tid in _list_tenant_ids():
        meta = _load_meta(tid)
        # Only verified + published tenants surface as public map pins.
        if meta is None or not meta.get("published") or not is_verified(meta):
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
        })
        if len(out) >= limit:
            break

    return {"businesses": out}
