"""Public storefront — the consumer-facing view of a tenant.

No auth: this is what a customer landing on `<tenant>.plnt.chat` sees before
any conversation. Returns the merchant's business card plus the agents they
have installed + enabled, joined with catalog display metadata.

Contract (Agent A3's consumer map codes against this shape exactly):

    GET /v1/tenants/{tid}/storefront →
    {
      "tenant_id": "...",
      "business": {"name","address","lat","lng","category"} | null,
      "agents": [{"slug","display_name","vertical"}]
    }
"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException

router = APIRouter(prefix="/v1/tenants", tags=["storefront"])


def _business(meta: dict[str, Any]) -> dict[str, Any] | None:
    biz = meta.get("business")
    if not isinstance(biz, dict):
        return None
    return {
        "name": biz.get("name"),
        "address": biz.get("address"),
        "lat": biz.get("lat"),
        "lng": biz.get("lng"),
        # `category` isn't captured at onboard today; surface it when present.
        "category": biz.get("category"),
    }


@router.get("/{tid}/storefront")
def get_storefront(tid: str) -> dict[str, Any]:
    from surface.admin import _load_meta
    from surface.admin_v2 import _catalog_entry
    from microagents.loader import installed_enabled_slugs

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, f"tenant {tid!r} not found")

    agents: list[dict[str, Any]] = []
    for slug in installed_enabled_slugs(tid):
        entry = _catalog_entry(slug) or {}
        agents.append({
            "slug": slug,
            "display_name": str(entry.get("display_name") or slug),
            "vertical": str(entry.get("vertical") or ""),
        })

    return {
        "tenant_id": tid,
        "business": _business(meta),
        "agents": agents,
    }
