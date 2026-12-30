"""What the site says to a link preview and a search engine: a business's page
named in the head of the shell, a sitemap of the pages that are live, and a
robots file. And the built web app served by the API, with nothing else on
the disk reachable through it."""
from __future__ import annotations

import json
import re

import pytest
from fastapi.testclient import TestClient

SHELL = ('<!doctype html><html><head><meta charset="UTF-8"><title>Atlas</title></head>'
         '<body><div id="root"></div><script type="module" src="/assets/app.js"></script></body></html>')
# A name that would break out of a tag, or of the script holding the listing, if it were pasted in raw.
NAME = 'Sanjeevani "Clinic" </script><b>'


@pytest.fixture()
def site(tmp_path, monkeypatch):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text(SHELL)
    (dist / "assets" / "app.js").write_text("console.log('app')")
    (dist / "favicon.svg").write_text("<svg/>")
    (dist / "plnt").mkdir()
    (dist / "plnt" / "side-map.svg").write_text("<svg id='map'/>")
    (tmp_path / "secret.txt").write_text("the session secret")
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path / "home"))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    monkeypatch.setenv("PLNT_CLOUD_WEB_DIST", str(dist))
    monkeypatch.setenv("PLNT_CLOUD_SESSION_SECRET", "s3cret")
    monkeypatch.setenv("CORS_ORIGINS", "https://example.test")
    monkeypatch.delenv("PLNT_CLOUD_PLACES_KEY", raising=False)
    monkeypatch.delenv("PLNT_CLOUD_API_KEY", raising=False)
    from tenancy import factory as tf
    tf.clear_cache()
    from surface.admin import provision_tenant_record
    from surface.app import create_app

    provision_tenant_record("sanjeevani", display_name="Sanjeevani", extra={
        "published": True, "verification": {"status": "verified"},
        "business": {"name": NAME, "category": "Acupressure clinic", "address": "Karve Road, Pune",
                     "summary": "Pain relief without medicine.", "phone": "+91 20 2543 1234",
                     "lat": 18.5, "lng": 73.8}})
    provision_tenant_record("draft-shop", display_name="Draft", extra={"business": {"name": "Draft Shop"}})
    provision_tenant_record("off-the-map", display_name="Off", extra={
        "verification": {"status": "verified"}, "business": {"name": "Off The Map"}})
    # Marked as on the map, by a claim nobody has approved.
    provision_tenant_record("unchecked-shop", display_name="Unchecked", extra={
        "published": True, "verification": {"status": "review"}, "business": {"name": "Unchecked Shop"}})
    yield TestClient(create_app())
    tf.clear_cache()


def test_a_live_page_names_itself_to_a_link_preview(site):
    """Every page had the one title, "Atlas", and nothing else in its head: a
    link pasted into a chat showed no name and no picture, and a search engine
    had nothing to list."""
    page = site.get("/sanjeevani")
    assert page.status_code == 200 and page.headers["content-type"].startswith("text/html")
    doc = page.text
    assert re.findall(r"<title>(.*?)</title>", doc) == [
        "Sanjeevani &quot;Clinic&quot; &lt;/script&gt;&lt;b&gt;, Acupressure clinic"]
    assert '<meta property="og:description" content="Pain relief without medicine.">' in doc
    assert '<link rel="canonical" href="https://example.test/sanjeevani">' in doc
    assert '<meta property="og:url" content="https://example.test/sanjeevani">' in doc
    # The app itself is still there to draw the page.
    assert '<div id="root"></div>' in doc and "/assets/app.js" in doc

    # The name is text wherever it lands: it opens no tag and closes no script.
    assert "<b>" not in doc
    listing = re.search(r'<script type="application/ld\+json">(.*?)</script>', doc, re.S).group(1)
    assert "<" not in listing
    data = json.loads(listing)
    assert data["@type"] == "LocalBusiness" and data["name"] == NAME
    assert data["url"] == "https://example.test/sanjeevani" and data["telephone"] == "+91 20 2543 1234"
    assert data["geo"] == {"@type": "GeoCoordinates", "latitude": 18.5, "longitude": 73.8}


@pytest.mark.parametrize("path", ["/draft-shop", "/off-the-map", "/unchecked-shop", "/nobody-here"])
def test_a_page_that_is_not_live_asks_not_to_be_listed(site, path):
    doc = site.get(path).text
    assert '<meta name="robots" content="noindex">' in doc
    # It is not named, and the shell keeps its own title.
    assert "Draft Shop" not in doc and "Off The Map" not in doc and "Unchecked Shop" not in doc
    assert re.findall(r"<title>(.*?)</title>", doc) == ["Atlas"]


def test_the_apps_own_screens_get_the_shell_as_built(site):
    for path in ("/", "/atlas", "/console", "/operator", "/your-page", "/onboard"):
        r = site.get(path)
        assert r.status_code == 200 and r.text == SHELL, path


def test_the_build_is_served_and_nothing_else_on_the_disk(site):
    assert site.get("/favicon.svg").text == "<svg/>"
    assert site.get("/assets/app.js").text == "console.log('app')"
    # It came back as the page's HTML, and the laptop sidebar map never showed.
    side = site.get("/plnt/side-map.svg")
    assert side.text == "<svg id='map'/>" and side.headers["content-type"].startswith("image/svg+xml")
    for path in ("/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/assets/../../secret.txt",
                 "/plnt/../../secret.txt", "/plnt/%2e%2e/%2e%2e/secret.txt"):
        assert "the session secret" not in site.get(path).text, path
    # A path of the API that does not exist is not answered with a web page.
    missing = site.get("/v1/no-such-thing")
    assert missing.status_code == 404 and missing.headers["content-type"].startswith("application/json")
    assert site.get("/v1/health").json() == {"status": "ok"}
    # The public is given no list of the API's routes.
    for path in ("/docs", "/openapi.json", "/redoc"):
        assert "openapi" not in site.get(path).text.lower(), path


def test_the_sitemap_lists_the_pages_that_are_live(site):
    listed = re.findall(r"<loc>(.*?)</loc>", site.get("/sitemap.xml").text)
    assert listed == ["https://example.test/", "https://example.test/sanjeevani"]
    robots = site.get("/robots.txt").text.splitlines()
    assert "Disallow: /console" in robots and "Disallow: /v1/" in robots
    assert "Sitemap: https://example.test/sitemap.xml" in robots


def test_a_business_cannot_take_one_of_the_apps_screens_as_its_link():
    """The link is a path on the site. A business called "console" would be
    unreachable, or would hide the dashboard."""
    from pathlib import Path
    from surface.onboard import RESERVED_SLUGS

    tenant_ts = (Path(__file__).parent.parent / "web" / "src" / "lib" / "tenant.ts").read_text()
    app_routes = set(re.findall(r'"([a-z-]+)"', re.search(r"APP_ROUTES = new Set\(\[(.*?)\]\)", tenant_ts).group(1)))
    assert {"atlas", "console", "onboard", "operator", "your-page"} <= app_routes
    assert app_routes <= RESERVED_SLUGS
    main_tsx = (Path(__file__).parent.parent / "web" / "src" / "main.tsx").read_text()
    assert set(re.findall(r'<Route path="([a-z-]+)"', main_tsx)) <= RESERVED_SLUGS
    # A folder of the build answers every path under it: /plnt/ask would be a file.
    public = Path(__file__).parent.parent / "web" / "public"
    assert {p.name for p in public.iterdir() if p.is_dir()} <= RESERVED_SLUGS


def test_the_privacy_notice_is_told_who_runs_the_site(site, monkeypatch):
    assert site.get("/v1/site").json() == {"operator": "", "contact": ""}
    monkeypatch.setenv("PLNT_CLOUD_OPERATOR_NAME", " Example Maps Pvt Ltd ")
    monkeypatch.setenv("PLNT_CLOUD_CONTACT_EMAIL", "privacy@example.test")
    assert site.get("/v1/site").json() == {"operator": "Example Maps Pvt Ltd", "contact": "privacy@example.test"}
    # The notice is one of the app's own screens, and nobody's business link.
    assert site.get("/privacy").text == SHELL
