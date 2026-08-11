"""Google Places API (New) Text Search — real business data for resolve_business.

Activates automatically when the env var `PLNT_CLOUD_PLACES_KEY` is set
(falls back to `PLNT_CLOUD_API_KEY` since the same Google API key works for
both Gemini and Places when both are enabled on the project).

Caching strategy (TOS-aligned):
  * Place IDs may be stored indefinitely.
  * Place Details: 30 days max.

We cache the full text-search result for 30 days, keyed by the normalized
query. SQLite-backed, shared across tenants (place data is public).

Public API:
  is_enabled()                  → True when PLACES_KEY is set
  search(query, max_results=5)  → list[PlaceResult] | [] (empty on error)
"""
from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
from dataclasses import dataclass, asdict
from functools import lru_cache
from pathlib import Path
from typing import Any

import httpx


PLACES_ENDPOINT = "https://places.googleapis.com/v1/places:searchText"
PLACE_DETAILS_ENDPOINT = "https://places.googleapis.com/v1/places/"  # + place_id
PLACE_PHOTO_ENDPOINT = "https://places.googleapis.com/v1/"  # + photo.name + /media
# Field mask drives BILLING tier. Stay in "Essentials" (cheapest) by only
# requesting basic fields. Pro fields (rating, opening hours, reviews) add
# ~3× cost — opt in per skill when worth it.
ESSENTIAL_FIELD_MASK = (
    "places.id,places.displayName,places.formattedAddress,"
    "places.location,places.types"
)
# Rich profile fields for a claimed storefront. Single-place lookups (Place
# Details) are billed once per claim/view, not per search, so the richer mask
# is affordable here. Google ToS: this data may be cached ≤30 days.
DETAILS_FIELD_MASK = (
    "id,displayName,formattedAddress,location,types,primaryTypeDisplayName,"
    "internationalPhoneNumber,nationalPhoneNumber,websiteUri,"
    "regularOpeningHours,rating,userRatingCount,priceLevel,"
    "editorialSummary,photos"
)
CACHE_TTL_SECONDS = 30 * 24 * 3600  # 30 days


def _places_key() -> str:
    return (
        os.environ.get("PLNT_CLOUD_PLACES_KEY")
        or os.environ.get("PLNT_CLOUD_API_KEY")
        or ""
    )


def is_enabled() -> bool:
    return bool(_places_key())


@dataclass(frozen=True)
class PlaceResult:
    place_id: str
    name: str
    address: str
    latitude: float
    longitude: float
    types: list[str]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class PlaceDetails:
    """Rich single-place profile for a claimed storefront.

    `photos` and `rating`/`user_rating_count` are Google-owned and MUST NOT be
    persisted long-term (ToS) — the storefront fetches them live (cache ≤30d)
    and merges them over the merchant-editable seed. `hours` is the raw
    `regularOpeningHours` subset (`weekdayDescriptions` for display, `periods`
    for open-now / availability math)."""
    place_id: str
    name: str
    address: str
    latitude: float
    longitude: float
    types: list[str]
    category: str  # primaryTypeDisplayName, human-readable
    phone: str
    website: str
    price_level: str
    summary: str
    hours: dict[str, Any]  # {weekday_descriptions:[...], periods:[...], open_now:bool|None}
    rating: float | None
    user_rating_count: int | None
    photos: list[dict[str, Any]]  # [{name, width, height, attribution}]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    def seed(self) -> dict[str, Any]:
        """The merchant-editable subset persisted in tenant.json at claim.
        Excludes Google-owned rating/photos (fetched live on view)."""
        return {
            "place_id": self.place_id,
            "name": self.name,
            "address": self.address,
            "lat": self.latitude,
            "lng": self.longitude,
            "category": self.category or _first_type(self.types),
            "phone": self.phone,
            "website": self.website,
            "price_level": self.price_level,
            "summary": self.summary,
            "hours": self.hours,
        }


def _first_type(types: list[str]) -> str:
    generic = {"point_of_interest", "establishment"}
    for t in types:
        if t not in generic:
            return t.replace("_", " ")
    return (types[0].replace("_", " ") if types else "")


def photo_media_url(photo_name: str, *, max_w: int = 800) -> str | None:
    """Server-side Google Place Photo media URL (includes the API key).
    NEVER return this to the browser — the key is referrer-restricted and must
    stay server-side. The photo proxy streams from here instead."""
    key = _places_key()
    if not key or not photo_name:
        return None
    return f"{PLACE_PHOTO_ENDPOINT}{photo_name}/media?maxWidthPx={int(max_w)}&key={key}"


# ─────────────────────────────────────────────────────── cache


_CACHE_SCHEMA = """
    CREATE TABLE IF NOT EXISTS text_search (
        query_norm  TEXT PRIMARY KEY,
        fetched_at  REAL NOT NULL,
        results_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS place_details (
        place_id    TEXT PRIMARY KEY,
        fetched_at  REAL NOT NULL,
        details_json TEXT NOT NULL
    );
"""


def _cache_path() -> Path:
    from tenancy.factory import cloud_home
    p = cloud_home() / "places_cache.db"
    p.parent.mkdir(parents=True, exist_ok=True)
    return p


_db_lock = threading.Lock()


def _connect() -> sqlite3.Connection:
    cx = sqlite3.connect(str(_cache_path()), check_same_thread=False, isolation_level=None)
    cx.execute("PRAGMA journal_mode=WAL")
    cx.execute("PRAGMA synchronous=NORMAL")
    cx.executescript(_CACHE_SCHEMA)
    return cx


def _norm(query: str) -> str:
    return " ".join(query.lower().strip().split())


def _cache_get(query: str) -> list[PlaceResult] | None:
    with _db_lock, _connect() as cx:
        row = cx.execute(
            "SELECT fetched_at, results_json FROM text_search WHERE query_norm = ?",
            (_norm(query),),
        ).fetchone()
    if not row:
        return None
    fetched_at, results_json = row
    if time.time() - float(fetched_at) > CACHE_TTL_SECONDS:
        return None
    try:
        data = json.loads(results_json)
    except json.JSONDecodeError:
        return None
    return [PlaceResult(**r) for r in data]


def _cache_put(query: str, results: list[PlaceResult]) -> None:
    payload = json.dumps([r.to_dict() for r in results])
    with _db_lock, _connect() as cx:
        cx.execute(
            "INSERT OR REPLACE INTO text_search (query_norm, fetched_at, results_json) "
            "VALUES (?, ?, ?)",
            (_norm(query), time.time(), payload),
        )


def _details_cache_get(place_id: str) -> PlaceDetails | None:
    with _db_lock, _connect() as cx:
        row = cx.execute(
            "SELECT fetched_at, details_json FROM place_details WHERE place_id = ?",
            (place_id,),
        ).fetchone()
    if not row:
        return None
    fetched_at, details_json = row
    if time.time() - float(fetched_at) > CACHE_TTL_SECONDS:
        return None
    try:
        data = json.loads(details_json)
    except json.JSONDecodeError:
        return None
    return PlaceDetails(**data)


def _details_cache_put(details: PlaceDetails) -> None:
    payload = json.dumps(details.to_dict())
    with _db_lock, _connect() as cx:
        cx.execute(
            "INSERT OR REPLACE INTO place_details (place_id, fetched_at, details_json) "
            "VALUES (?, ?, ?)",
            (details.place_id, time.time(), payload),
        )


def cache_stats() -> dict[str, int]:
    """Used by admin metrics to surface cache hit ratio over time."""
    try:
        with _db_lock, _connect() as cx:
            n = cx.execute("SELECT COUNT(*) FROM text_search").fetchone()[0]
        return {"text_search_rows": int(n)}
    except sqlite3.DatabaseError:
        return {"text_search_rows": 0}


# ─────────────────────────────────────────────────── HTTP


def _do_request(
    query: str, max_results: int, bias: tuple[float, float] | None = None,
) -> list[PlaceResult]:
    """Synchronous HTTP — the Activity is async but the underlying network
    call is short and httpx.Client is fine in a worker thread. `bias` is an
    optional (lat, lng) that nudges results toward the user's location."""
    key = _places_key()
    if not key:
        return []
    headers = {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": ESSENTIAL_FIELD_MASK,
    }
    body: dict[str, Any] = {"textQuery": query, "maxResultCount": int(max_results)}
    if bias is not None:
        lat, lng = bias
        body["locationBias"] = {
            "circle": {"center": {"latitude": lat, "longitude": lng}, "radius": 5000.0},
        }
    try:
        with httpx.Client(timeout=10.0) as client:
            r = client.post(PLACES_ENDPOINT, json=body, headers=headers)
    except httpx.HTTPError:
        return []
    if r.status_code != 200:
        # 403 = API not enabled, 401 = bad key, 429 = rate-limited.
        # Caller falls back to Gemini-derived candidates silently.
        return []
    payload = r.json()
    out: list[PlaceResult] = []
    for p in payload.get("places", []):
        loc = p.get("location") or {}
        out.append(PlaceResult(
            place_id=str(p.get("id") or ""),
            name=str((p.get("displayName") or {}).get("text") or ""),
            address=str(p.get("formattedAddress") or ""),
            latitude=float(loc.get("latitude") or 0.0),
            longitude=float(loc.get("longitude") or 0.0),
            types=list(p.get("types") or []),
        ))
    return out


def _parse_details(p: dict[str, Any]) -> PlaceDetails:
    loc = p.get("location") or {}
    hours_raw = p.get("regularOpeningHours") or {}
    hours = {
        "weekday_descriptions": list(hours_raw.get("weekdayDescriptions") or []),
        "periods": list(hours_raw.get("periods") or []),
        "open_now": hours_raw.get("openNow"),
    }
    photos = [
        {
            "name": str(ph.get("name") or ""),
            "width": int(ph.get("widthPx") or 0),
            "height": int(ph.get("heightPx") or 0),
            "attribution": "; ".join(
                str(a.get("displayName") or "")
                for a in (ph.get("authorAttributions") or [])
            ),
        }
        for ph in (p.get("photos") or [])
        if ph.get("name")
    ]
    return PlaceDetails(
        place_id=str(p.get("id") or ""),
        name=str((p.get("displayName") or {}).get("text") or ""),
        address=str(p.get("formattedAddress") or ""),
        latitude=float(loc.get("latitude") or 0.0),
        longitude=float(loc.get("longitude") or 0.0),
        types=list(p.get("types") or []),
        category=str((p.get("primaryTypeDisplayName") or {}).get("text") or ""),
        phone=str(p.get("internationalPhoneNumber") or p.get("nationalPhoneNumber") or ""),
        website=str(p.get("websiteUri") or ""),
        price_level=str(p.get("priceLevel") or ""),
        summary=str((p.get("editorialSummary") or {}).get("text") or ""),
        hours=hours,
        rating=(float(p["rating"]) if p.get("rating") is not None else None),
        user_rating_count=(int(p["userRatingCount"]) if p.get("userRatingCount") is not None else None),
        photos=photos,
    )


def _do_details_request(place_id: str) -> PlaceDetails | None:
    key = _places_key()
    if not key or not place_id:
        return None
    headers = {
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": DETAILS_FIELD_MASK,
    }
    try:
        with httpx.Client(timeout=10.0) as client:
            r = client.get(f"{PLACE_DETAILS_ENDPOINT}{place_id}", headers=headers)
    except httpx.HTTPError:
        return None
    if r.status_code != 200:
        return None
    return _parse_details(r.json())


# ─────────────────────────────────────────────────── public


def details(place_id: str) -> PlaceDetails | None:
    """Cached Place Details for a claimed storefront. Returns None when
    disabled/errored — callers fall back to whatever seed they already hold.
    Synthetic `manual:` place_ids (manual-entry claims) never hit the API."""
    if not place_id.strip() or place_id.startswith("manual:") or not is_enabled():
        return None
    cached = _details_cache_get(place_id)
    if cached is not None:
        return cached
    fetched = _do_details_request(place_id)
    if fetched is not None:
        _details_cache_put(fetched)
    return fetched


def search(
    query: str, *, max_results: int = 5, bias: tuple[float, float] | None = None,
) -> list[PlaceResult]:
    """Cached Places Text Search. Returns [] when disabled, errored,
    or rate-limited — caller falls back to Gemini knowledge. `bias` is an
    optional (lat, lng) location bias; biased queries are cached separately so
    a Mumbai-biased 'pizza' doesn't serve a Delhi-biased one."""
    if not query.strip() or not is_enabled():
        return []
    cache_key = query if bias is None else f"{query}@{bias[0]:.3f},{bias[1]:.3f}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached
    results = _do_request(query, max_results, bias)
    if results:
        _cache_put(cache_key, results)
    return results


@lru_cache(maxsize=1)
def availability_summary() -> str:
    """One-line description used by the admin /health endpoint and the
    skill's prompt prefix so the LLM knows whether to trust Places-grounded
    candidates or fall back to its own world knowledge."""
    return "Places API enabled" if is_enabled() else "Places API disabled (using LLM knowledge)"
