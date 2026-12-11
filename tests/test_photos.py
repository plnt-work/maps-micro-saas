"""The owner's own photos on their page."""
from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

ADMIN = {"Authorization": "Bearer tok"}
TID = "sanjeevani"
JPEG = b"\xff\xd8\xff\xe0" + b"a jpeg, near enough" * 4
PNG = b"\x89PNG\r\n\x1a\n" + b"a png, near enough" * 4
WEBP = b"RIFF\x00\x00\x00\x00WEBP" + b"a webp, near enough" * 4


@pytest.fixture()
def c(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    monkeypatch.setenv("PLNT_CLOUD_ADMIN_TOKEN", "tok")
    monkeypatch.delenv("PLNT_CLOUD_PLACES_KEY", raising=False)
    monkeypatch.delenv("PLNT_CLOUD_API_KEY", raising=False)
    from tenancy import factory as tf
    tf.clear_cache()
    from surface.admin import provision_tenant_record
    from surface.admin_v2 import router as admin
    from surface.storefront import router as storefront

    for tid in (TID, "other-shop"):
        provision_tenant_record(tid, display_name=tid, extra={
            "business": {"name": tid}, "verification": {"status": "verified"}})
    (tmp_path / "tenants" / TID / "tenant.json.bak").write_text("the business\'s own record")
    app = FastAPI()
    app.include_router(admin)
    app.include_router(storefront)
    yield TestClient(app)
    tf.clear_cache()


def _add(c: TestClient, data: bytes, name: str = "photo.jpg", tid: str = TID):
    return c.post(f"/v1/admin/tenants/{tid}/photos", files={"file": (name, data, "image/jpeg")}, headers=ADMIN)


def _on_page(c: TestClient, tid: str = TID) -> list[str]:
    return [p["url"] for p in c.get(f"/v1/tenants/{tid}/storefront").json()["business"]["photos"]]


def test_an_owner_adds_their_own_photos_to_the_page(c):
    """A page could show only the photos on the Google listing. A business
    with none there, or with other people\'s pictures of it, could do nothing."""
    first, second = _add(c, JPEG), _add(c, PNG, "shopfront.png")
    assert first.status_code == 201 and second.status_code == 201
    urls = [p["url"] for p in second.json()["photos"]]
    assert len(urls) == 2 and urls[0].endswith(".jpg") and urls[1].endswith(".png")
    # They are on the page customers see, in the order they were added.
    assert _on_page(c) == urls
    shown = c.get(urls[0])
    assert shown.status_code == 200 and shown.content == JPEG
    assert shown.headers["content-type"] == "image/jpeg"
    assert shown.headers["x-content-type-options"] == "nosniff"
    assert _add(c, WEBP, "inside.webp").json()["photos"][2]["url"].endswith(".webp")
    # The same picture added again is the same photo, not a second one.
    assert len(_add(c, JPEG, "again.jpg").json()["photos"]) == 3

    name = urls[0].rsplit("/", 1)[1]
    gone = c.delete(f"/v1/admin/tenants/{TID}/photos/{name}", headers=ADMIN)
    assert gone.status_code == 200 and len(gone.json()["photos"]) == 2
    assert urls[0] not in _on_page(c) and c.get(urls[0]).status_code == 404
    assert c.delete(f"/v1/admin/tenants/{TID}/photos/{name}", headers=ADMIN).status_code == 404


@pytest.mark.parametrize("data", [
    b"<svg xmlns=\'http://www.w3.org/2000/svg\'><script>alert(1)</script></svg>",
    b"<html><script>alert(1)</script></html>",
    b"GIF89a not one of the kinds we show",
    b"",
])
def test_only_a_picture_is_taken_as_a_photo(c, data):
    """The name and the type an upload gives itself are the uploader\'s to
    choose. A page of script called photo.jpg must not be served from the site."""
    r = _add(c, data, "photo.jpg")
    assert r.status_code == 415 and "JPEG, PNG or WebP" in r.json()["detail"]
    assert _on_page(c) == []


def test_a_photo_has_a_size_and_a_page_has_a_number_of_them(c, tmp_path):
    assert _add(c, JPEG + b"x" * (5 * 1024 * 1024)).status_code == 413
    for n in range(12):
        assert _add(c, JPEG + bytes([n])).status_code == 201
    full = _add(c, JPEG + b"one more")
    assert full.status_code == 409 and "up to 12 photos" in full.json()["detail"]
    assert len(_on_page(c)) == 12
    assert len(list((tmp_path / "tenants" / TID / "media").iterdir())) == 12


def test_only_a_photo_on_the_list_is_served(c, tmp_path):
    url = _add(c, JPEG).json()["photos"][0]["url"]
    name = url.rsplit("/", 1)[1]
    # Not another business\'s photo under this one\'s name, and no other file of the business.
    assert c.get(f"/v1/tenants/other-shop/media/{name}").status_code == 404
    for path in ("tenant.json", "tenant.json.bak", "..%2Ftenant.json", "%2e%2e%2ftenant.json", "0" * 16 + ".jpg"):
        r = c.get(f"/v1/tenants/{TID}/media/{path}")
        assert r.status_code == 404 and b"record" not in r.content, path
    # A file that is in the folder and not on the business\'s list of photos:
    # one that was taken off the page, or was never put on it.
    stray = "a" * 16 + ".jpg"
    (tmp_path / "tenants" / TID / "media" / stray).write_bytes(JPEG)
    assert c.get(f"/v1/tenants/{TID}/media/{stray}").status_code == 404
    # Somebody who is not running the business cannot add to its page.
    assert c.post(f"/v1/admin/tenants/{TID}/photos", files={"file": ("p.jpg", PNG, "image/png")}).status_code == 401
