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
        "id",                                     # same value as the map pin's place_id
        "name","address","lat","lng","category","phone","website",
        "price_level","summary","hours",
        "rating","user_rating_count",            # live, may be null
        "photos": [{"url","attribution"}]         # proxied, may be []
      } | null,
      "agents": [{"slug","display_name","vertical","allow_guest",
                  "books"}],                      # books: it can take a booking
      "faq_questions": ["..."],
      "page": {"sign","actions","sections"} | null   # tenancy/page.py; null with no business
    }
"""
from __future__ import annotations

import re
from typing import Any

import httpx
from fastapi import APIRouter, Header, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel

router = APIRouter(prefix="/v1/tenants", tags=["storefront"])

# Merchant-editable profile fields persisted in tenant.json.
_SEED_FIELDS = (
    "name", "address", "lat", "lng", "category",
    "phone", "website", "price_level", "summary", "hours", "closed_dates",
)


def _live_details(place_id: str):
    """Live Place Details (rating/photos) — None when unavailable."""
    if not place_id:
        return None
    from services import places
    return places.details(place_id)


def business_id(tid: str, biz: dict[str, Any]) -> str:
    """Public id of a tenant's business: its Google place id, or a synthetic
    one for a manual claim. The map pin (`/v1/places/area`) and the storefront
    carry the same value, which is how the client matches a picked pin to its
    storefront."""
    return str(biz.get("place_id") or f"tenant:{tid}")


# A photo the owner added is kept under a name made from what is in it: 16
# hex characters and the kind of picture.
PHOTO_NAME = re.compile(r"[0-9a-f]{16}\.(jpg|png|webp)")
_PHOTO_TYPES = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}


def own_photos(tid: str, biz: dict[str, Any]) -> list[dict[str, str]]:
    """The photos the owner added, in the order they added them."""
    names = biz.get("own_photos") if isinstance(biz.get("own_photos"), list) else []
    return [{"name": n, "url": f"/v1/tenants/{tid}/media/{n}", "attribution": ""}
            for n in names if isinstance(n, str) and PHOTO_NAME.fullmatch(n)]


def _business(tid: str, meta: dict[str, Any]) -> dict[str, Any] | None:
    from surface.onboard import is_verified

    biz = meta.get("business")
    if not isinstance(biz, dict):
        return None

    profile: dict[str, Any] = {f: biz.get(f) for f in _SEED_FIELDS}
    profile["id"] = business_id(tid, biz)
    # Ownership-proof signal for the customer surface — the trust cue that
    # tells a stranger this business is who it says it is (the moat, made
    # legible exactly where the customer decides whether to book/pay).
    profile["verified"] = is_verified(meta)
    # restaurant, clinic, salon, gym or shop: the page's wording and pin follow it.
    from tenancy.page import kind_of
    profile["kind"] = kind_of(meta)
    # A real place nobody has claimed: its page says so, and offers the claim.
    profile["listing"] = bool(meta.get("listing"))
    # A made up shop for trying plnt: its page and card say so.
    profile["sample"] = bool(meta.get("sample"))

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
    # The owner's own photos come first, then the ones on the Google listing.
    profile["photos"] = [{"url": p["url"], "attribution": ""} for p in own_photos(tid, biz)] + profile["photos"]

    return profile


def _may_open(meta: dict[str, Any], request: Request, authorization: str) -> bool:
    """A page is for customers once its claim is approved. Until then it opens
    only for the people who run the business, and for operators: a claim that
    nobody has checked must not be able to pass itself off as the business."""
    from surface.auth_deps import SESSION_COOKIE, is_admin, manages, verify_session_cookie
    from surface.onboard import is_verified

    if is_verified(meta) or meta.get("listing") or is_admin(request, authorization):
        return True
    return manages(meta, verify_session_cookie(request.cookies.get(SESSION_COOKIE, "")))


@router.get("/{tid}/storefront")
def get_storefront(tid: str, request: Request, authorization: str = Header(default="")) -> dict[str, Any]:
    from surface.admin import _load_meta
    from surface.admin_v2 import _catalog_entry, _agents_dir, _installed_bundles, _read_config
    from tenancy import page
    from workflows.activities import agent_slugs, party_range

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    if not _may_open(meta, request, authorization):
        raise HTTPException(404, "this page is not live yet")

    bundles = _installed_bundles(_agents_dir(tid))
    agents: list[dict[str, Any]] = []
    # In the order they are tried: the page books with the first that can. A
    # listing has none: nobody can book or chat on behalf of a business that
    # has not joined.
    for slug in ([] if meta.get("listing") else agent_slugs(tid)):
        entry = _catalog_entry(slug) or {}
        bundle = bundles.get(slug)
        cfg = _read_config(bundle) if bundle is not None else {}
        books = "create_booking" in (entry.get("tools") or [])
        agents.append({
            "slug": slug,
            "display_name": str(entry.get("display_name") or slug),
            "vertical": str(entry.get("vertical") or ""),
            # Booking policy the merchant set — the client uses it to shape the
            # booking UX (e.g. hide guest checkout when the agent forbids it).
            "allow_guest": bool(cfg.get("allow_guest", True)),
            # The page shows its Book button only when an agent can book.
            "books": books,
            # [fewest, most] people a booking may be for; null when times are per
            # stylist, or the agent takes no bookings.
            "party": party_range(slug, cfg) if books else None,
        })

    faqs = meta.get("faqs") if isinstance(meta.get("faqs"), list) else []
    business = _business(tid, meta)
    return {
        "tenant_id": tid,
        "business": business,
        "page": page.public(meta) if business is not None else None,
        "agents": agents,
        # Curated suggestion chips — questions the enquiry agent can actually
        # answer (from the same Q&A bank). Empty → the client uses its defaults.
        "faq_questions": [str(f.get("q") or "") for f in faqs if f.get("q")],
    }


class Seen(BaseModel):
    kind: str


@router.post("/{tid}/seen", status_code=204)
def post_seen(tid: str, body: Seen) -> Response:
    """Count one thing a customer did on this business's page: opened it
    (`view`) or pressed one of its buttons. Feeds the owner's stats. Only the
    count is kept, per day; nothing about the visitor is."""
    from surface.admin import _load_meta
    from tenancy import stats

    if body.kind not in stats.KINDS:
        raise HTTPException(422, "unknown kind")
    meta = _load_meta(tid)
    if meta is None or not isinstance(meta.get("business"), dict):
        raise HTTPException(404, "no such business")
    stats.count(tid, body.kind)
    return Response(status_code=204)


@router.get("/{tid}/slots")
def get_slots(
    tid: str, date: str, request: Request, agent: str = "", service: str = "", owner: bool = False,
) -> dict[str, Any]:
    """One day's times for the page's booking screen, each with the places
    left in it (0: already booked, shown struck out). `agent` picks which of
    the business's booking agents; the first one when it is not named.
    `service` is the line of the price list picked: its booking fee is the
    deposit named.

        {"date", "agent", "slots": [{"time": ISO, "left": n}], "deposit_cents", "currency"}

    Times are the business's local clock times. Those that have already
    passed by the business's own clock are left out. On a day the owner
    stopped taking bookings, customers see none. The owner's own screens ask
    with `owner` and still get them, for walk ins, when the caller runs the
    business; the page itself shows them what customers see.
    """
    from services import payments
    from surface.admin import _load_meta
    from surface.auth_deps import runs_business
    from workflows.activities import booking_slugs, day_slots

    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
        raise HTTPException(422, "date must be YYYY-MM-DD")
    if _load_meta(tid) is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    slugs = booking_slugs(tid)
    slug = agent if agent in slugs else (slugs[0] if slugs else "")
    if not slug:
        raise HTTPException(404, "this business does not take bookings here")
    day = day_slots(tid, slug, date, service_name=" ".join(service.split())[:80], owner=owner and runs_business(tid, request))
    return {
        "date": date,
        "agent": slug,
        "slots": [{"time": t, "left": max(0, n)} for t, n in sorted(day["left"].items())],
        "deposit_cents": day["deposit_cents"],
        "currency": payments.default_currency(),
    }


@router.get("/{tid}/media/{name}")
def get_media(tid: str, name: str) -> Response:
    """A photo the owner added to their page. Only a photo that is on the
    business's list is served: not one that was removed, and no other file."""
    from fastapi.responses import FileResponse
    from surface.admin import _load_meta
    from tenancy.factory import for_tenant

    meta = _load_meta(tid) or {}
    biz = meta.get("business") if isinstance(meta.get("business"), dict) else {}
    if name not in {p["name"] for p in own_photos(tid, biz)}:
        raise HTTPException(404, "photo not found")
    path = for_tenant(tid).home / "media" / name
    if not path.is_file():
        raise HTTPException(404, "photo not found")
    return FileResponse(path, media_type=_PHOTO_TYPES[name.rsplit(".", 1)[1]], headers={
        # The name is made from the content, so the same name is always the same picture.
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
    })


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
