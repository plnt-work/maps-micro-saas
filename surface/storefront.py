"""Public storefront — the consumer-facing view of a tenant.

No auth: this is what a customer landing on `<tenant>.plnt.chat` sees before
any conversation. Returns the merchant's rich business profile plus the agents
they have installed + enabled, joined with catalog display metadata.

The profile is **hybrid**: merchant-editable fields (name, address, hours,
phone, website, summary) come from tenant.json (seeded from Google at claim,
then merchant-owned); Google-owned fields (rating, review count, photos) are
fetched **live** from Place Details on view (cache ≤30d) and never persisted —
this respects Google's ToS on caching. Photos are served through a same-origin
proxy so the referrer-restricted Places key stays server-side.

Contract (consumer map codes against this shape):

    GET /v1/tenants/{tid}/storefront →
    {
      "tenant_id": "...",
      "business": {
        "name","address","lat","lng","category","phone","website",
        "price_level","summary","hours",
        "rating","user_rating_count",            # live, may be null
        "photos": [{"url","attribution"}]         # proxied, may be []
      } | null,
      "agents": [{"slug","display_name","vertical"}]
    }
"""
from __future__ import annotations

from typing import Any

import httpx
from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

router = APIRouter(prefix="/v1/tenants", tags=["storefront"])

# Merchant-editable profile fields persisted in tenant.json.
_SEED_FIELDS = (
    "name", "address", "lat", "lng", "category",
    "phone", "website", "price_level", "summary", "hours",
)


def _live_details(place_id: str):
    """Live Place Details (rating/photos) — None when unavailable."""
    if not place_id:
        return None
    from services import places
    return places.details(place_id)


def _business(tid: str, meta: dict[str, Any]) -> dict[str, Any] | None:
    from surface.onboard import is_verified

    biz = meta.get("business")
    if not isinstance(biz, dict):
        return None

    profile: dict[str, Any] = {f: biz.get(f) for f in _SEED_FIELDS}
    # Ownership-proof signal for the customer surface — the trust cue that
    # tells a stranger this business is who it says it is (the moat, made
    # legible exactly where the customer decides whether to book/pay).
    profile["verified"] = is_verified(meta)

    # Layer live Google-owned fields (never persisted) over the seed.
    details = _live_details(str(biz.get("place_id") or ""))
    if details is not None:
        profile.setdefault("category", details.category)
        profile["rating"] = details.rating
        profile["user_rating_count"] = details.user_rating_count
        profile["photos"] = [
            {"url": f"/v1/tenants/{tid}/photo/{i}", "attribution": ph.get("attribution", "")}
            for i, ph in enumerate(details.photos)
        ]
        # Fill any blank seed fields the merchant hasn't set from live data.
        for f in ("phone", "website", "summary"):
            if not profile.get(f):
                profile[f] = getattr(details, f)
        if not profile.get("hours"):
            profile["hours"] = details.hours
    else:
        profile.setdefault("rating", None)
        profile.setdefault("user_rating_count", None)
        profile.setdefault("photos", [])

    return profile


@router.get("/{tid}/storefront")
def get_storefront(tid: str) -> dict[str, Any]:
    from surface.admin import _load_meta
    from surface.admin_v2 import _catalog_entry, _agents_dir, _installed_bundles, _read_config
    from microagents.loader import installed_enabled_slugs

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, f"tenant {tid!r} not found")

    bundles = _installed_bundles(_agents_dir(tid))
    agents: list[dict[str, Any]] = []
    for slug in installed_enabled_slugs(tid):
        entry = _catalog_entry(slug) or {}
        bundle = bundles.get(slug)
        cfg = _read_config(bundle) if bundle is not None else {}
        agents.append({
            "slug": slug,
            "display_name": str(entry.get("display_name") or slug),
            "vertical": str(entry.get("vertical") or ""),
            # Booking policy the merchant set — the client uses it to shape the
            # booking UX (e.g. hide guest checkout when the agent forbids it).
            "allow_guest": bool(cfg.get("allow_guest", True)),
        })

    faqs = meta.get("faqs") if isinstance(meta.get("faqs"), list) else []
    return {
        "tenant_id": tid,
        "business": _business(tid, meta),
        "agents": agents,
        # Curated suggestion chips — questions the enquiry agent can actually
        # answer (from the same Q&A bank). Empty → the client uses its defaults.
        "faq_questions": [str(f.get("q") or "") for f in faqs if f.get("q")],
    }


@router.get("/{tid}/photo/{idx}")
def get_photo(tid: str, idx: int, w: int = 800) -> Response:
    """Proxy a Google Place photo for this tenant's business. Only serves
    photos that belong to the tenant's own place_id (no open proxy); the
    Places key stays server-side."""
    from surface.admin import _load_meta
    from services import places

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, "tenant not found")
    biz = meta.get("business") if isinstance(meta.get("business"), dict) else {}
    details = _live_details(str(biz.get("place_id") or ""))
    if details is None or idx < 0 or idx >= len(details.photos):
        raise HTTPException(404, "photo not found")

    media_url = places.photo_media_url(details.photos[idx]["name"], max_w=max(1, min(w, 1600)))
    if not media_url:
        raise HTTPException(404, "photo unavailable")
    try:
        with httpx.Client(timeout=10.0, follow_redirects=True) as client:
            r = client.get(media_url)
    except httpx.HTTPError:
        raise HTTPException(502, "photo fetch failed")
    if r.status_code != 200:
        raise HTTPException(502, "photo fetch failed")
    return Response(
        content=r.content,
        media_type=r.headers.get("content-type", "image/jpeg"),
        headers={"Cache-Control": "public, max-age=86400"},
    )
