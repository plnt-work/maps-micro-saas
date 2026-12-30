"""What the site says to readers that are not a person at a keyboard: a
messaging app unfurling a link, a search engine.

A business's page lives at /<slug>. The page is drawn in the browser, and
neither of those readers runs it. So the server answers /<slug> with the web
app's own shell and the business's name, summary and picture written into its
head, lists the pages that are live in /sitemap.xml, and says in /robots.txt
what is not for listing.

The web app is the build in PLNT_CLOUD_WEB_DIST (index.html and assets/). On a
developer's machine that is unset: the Vite dev server draws the pages, and
only the sitemap and robots routes here answer.
"""
from __future__ import annotations

import html
import json
import os
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

from fastapi import APIRouter, FastAPI, HTTPException
from fastapi.responses import FileResponse, HTMLResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles

router = APIRouter(tags=["site"])

_SLUG_RE = re.compile(r"[a-z0-9][a-z0-9-]{2,40}")
# Screens for people who are signed in; nothing a search engine should list.
_PRIVATE = ("console", "onboard", "operator", "your-page", "v1/")


def site_origin() -> str:
    from surface.onboard import _frontend_origin

    return _frontend_origin()


def page_url(tenant_id: str) -> str:
    """The link a business shares: its own path on the site."""
    return f"{site_origin()}/{tenant_id}"


def _live(meta: dict[str, Any] | None) -> bool:
    """A page customers can be sent to: its claim approved, and put on the map."""
    from surface.onboard import is_verified

    return bool(meta) and bool(meta.get("published")) and is_verified(meta)


@router.get("/v1/site")
def site() -> dict[str, str]:
    """Who runs this site and how to write to them, for the privacy notice.
    Either is empty until it is set (PLNT_CLOUD_OPERATOR_NAME,
    PLNT_CLOUD_CONTACT_EMAIL)."""
    return {
        "operator": os.environ.get("PLNT_CLOUD_OPERATOR_NAME", "").strip(),
        "contact": os.environ.get("PLNT_CLOUD_CONTACT_EMAIL", "").strip(),
    }


@router.get("/robots.txt", include_in_schema=False)
def robots() -> PlainTextResponse:
    lines = ["User-agent: *", *(f"Disallow: /{p}" for p in _PRIVATE), f"Sitemap: {site_origin()}/sitemap.xml"]
    return PlainTextResponse("\n".join(lines) + "\n")


@router.get("/sitemap.xml", include_in_schema=False)
def sitemap() -> Response:
    """Every page that is live, for search engines."""
    from surface.admin import _list_tenant_ids, _load_meta

    urls = [f"{site_origin()}/"] + [page_url(t) for t in _list_tenant_ids() if _live(_load_meta(t))]
    body = "".join(f"<url><loc>{html.escape(u)}</loc></url>" for u in urls)
    return Response(
        f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{body}</urlset>',
        media_type="application/xml",
    )


def head_for(tenant_id: str) -> str:
    """The tags that name a business's page to a link preview and a search
    engine, or a request not to list it when the page is not live."""
    from surface.admin import _load_meta
    from surface.storefront import _business

    meta = _load_meta(tenant_id)
    biz = _business(tenant_id, meta) if _live(meta) else None
    if not biz or not biz.get("name"):
        return '<meta name="robots" content="noindex">'
    name = str(biz["name"])
    title = f"{name}, {biz['category']}" if biz.get("category") else name
    said = str(biz.get("summary") or "") or f"Book with {name}." + (f" {biz['address']}" if biz.get("address") else "")
    url = page_url(tenant_id)
    photos = biz.get("photos") or []
    image = f"{site_origin()}{photos[0]['url']}" if photos else ""
    listing: dict[str, Any] = {"@context": "https://schema.org", "@type": "LocalBusiness", "name": name, "url": url}
    if biz.get("address"):
        listing["address"] = str(biz["address"])
    if biz.get("phone"):
        listing["telephone"] = str(biz["phone"])
    if biz.get("lat") is not None and biz.get("lng") is not None:
        listing["geo"] = {"@type": "GeoCoordinates", "latitude": biz["lat"], "longitude": biz["lng"]}
    if image:
        listing["image"] = image

    e = html.escape
    tags = [
        f"<title>{e(title)}</title>",
        f'<meta name="description" content="{e(said)}">',
        f'<link rel="canonical" href="{e(url)}">',
        '<meta property="og:type" content="website">',
        f'<meta property="og:title" content="{e(title)}">',
        f'<meta property="og:description" content="{e(said)}">',
        f'<meta property="og:url" content="{e(url)}">',
        f'<meta name="twitter:card" content="{"summary_large_image" if image else "summary"}">',
    ]
    if image:
        tags.append(f'<meta property="og:image" content="{e(image)}">')
    # No "<" inside the script element, whatever a business is called: it could
    # close the script or open a comment.
    tags.append('<script type="application/ld+json">' + json.dumps(listing).replace("<", "\\u003c") + "</script>")
    return "".join(tags)


def web_dist() -> Path | None:
    """The folder holding the built web app, when this server is the one that
    serves it."""
    raw = os.environ.get("PLNT_CLOUD_WEB_DIST", "")
    dist = Path(raw) if raw else None
    return dist if dist and (dist / "index.html").is_file() else None


@lru_cache(maxsize=2)
def _shell(path: str, mtime: float) -> str:
    return Path(path).read_text(encoding="utf-8")


def shell(dist: Path, tenant_id: str | None = None) -> HTMLResponse:
    """The web app's index.html; for a business's page, with its head."""
    index = dist / "index.html"
    page = _shell(str(index), index.stat().st_mtime)
    if tenant_id:
        head = head_for(tenant_id)
        if "<title>" in head:
            page = re.sub(r"<title>.*?</title>", "", page, count=1, flags=re.S)
        page = page.replace("</head>", head + "</head>", 1)
    return HTMLResponse(page, headers={"Cache-Control": "no-cache"})


def mount_web(app: FastAPI) -> None:
    """Serve the built web app from this server. Called last, so every API
    route is matched first."""
    dist = web_dist()
    if dist is None:
        return
    # Every folder of the build (assets/, plnt/ with the map and the chat
    # wallpaper), so its files are not answered with the page.
    for folder in sorted(p for p in dist.iterdir() if p.is_dir()):
        app.mount(f"/{folder.name}", StaticFiles(directory=folder), name=folder.name)

    @app.get("/{path:path}", include_in_schema=False)
    def web(path: str) -> Response:
        if path.startswith("v1/"):
            raise HTTPException(404, "not found")
        # A file at the top of the build (the icon), and nothing above it.
        if path and "/" not in path and (dist / path).is_file() and path != "index.html":
            return FileResponse(dist / path)
        from surface.onboard import RESERVED_SLUGS

        is_page = bool(_SLUG_RE.fullmatch(path)) and path not in RESERVED_SLUGS
        return shell(dist, path if is_page else None)
