"""Shared auth dependencies — merchant session cookie + tenant-scoped access.

The `plnt_onboard` cookie primitives were extracted from surface/onboard.py
so admin_v2 and docs_upload can grant merchants access to their own tenant.
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import os
import secrets
import time
from typing import Any

from fastapi import HTTPException, Header, Request

from surface.admin import _expected_token, _load_meta, dev_open


log = logging.getLogger("plnt_cloud.auth_deps")

SESSION_COOKIE = "plnt_onboard"
SESSION_TTL = 7 * 24 * 3600

# A guest browser's own cookie: an opaque random token, httponly. The chat
# user id is derived from it one way (guest_user_id), so the id can travel in
# socket URLs and show in the merchant console without letting anyone who
# sees it act as that browser.
GUEST_COOKIE = "plnt_guest"
GUEST_TTL = 365 * 24 * 3600

_EPHEMERAL_SECRET: str | None = None


def _session_secret() -> bytes:
    global _EPHEMERAL_SECRET
    configured = os.environ.get("PLNT_CLOUD_SESSION_SECRET", "")
    if configured:
        return configured.encode()
    if _EPHEMERAL_SECRET is None:
        _EPHEMERAL_SECRET = secrets.token_hex(32)
        log.warning(
            "PLNT_CLOUD_SESSION_SECRET unset — using an ephemeral secret; "
            "onboarding sessions will not survive a restart"
        )
    return _EPHEMERAL_SECRET.encode()


def _sign(payload: str) -> str:
    return hmac.new(_session_secret(), payload.encode(), hashlib.sha256).hexdigest()


def sign_code(value: str) -> str:
    """Public HMAC over `value` (e.g. an OTP) so verification codes are stored
    hashed, never in the clear. Same secret as the session cookie."""
    return _sign(value)


def guest_user_id(token: str) -> str:
    """The chat user id that belongs to a guest cookie token. Bookings made
    in a chat carry this id, so holding the cookie is what proves a booking
    is yours; the id alone proves nothing."""
    return "web-" + _sign(f"guest|{token}")[:24]


def make_session_cookie(email: str, *, ttl: int = SESSION_TTL) -> str:
    payload = f"{email}|{int(time.time()) + ttl}"
    return f"{payload}|{_sign(payload)}"


def verify_session_cookie(value: str) -> str | None:
    """HMAC + expiry check. Returns the merchant email, or None if invalid."""
    parts = value.split("|")
    if len(parts) != 3:
        return None
    email, expiry_raw, sig = parts
    if not hmac.compare_digest(_sign(f"{email}|{expiry_raw}"), sig):
        return None
    try:
        expiry = int(expiry_raw)
    except ValueError:
        return None
    if expiry < time.time():
        return None
    return email


def require_onboard_session(request: Request) -> str:
    """FastAPI dependency — returns the signed-in merchant email or 401s."""
    raw = request.cookies.get(SESSION_COOKIE, "")
    email = verify_session_cookie(raw) if raw else None
    if not email:
        raise HTTPException(401, "onboarding session required")
    return email


def manages(meta: dict[str, Any], email: str | None) -> bool:
    """Whether `email` may run this business: its owner, or someone the owner
    has added."""
    staff = meta.get("staff_emails")
    return bool(email) and (
        email == str(meta.get("owner_email") or "")
        or (isinstance(staff, list) and email in staff)
    )


def require_owned(tenant_id: str, email: str) -> dict[str, Any]:
    """404 if the tenant doesn't exist, 403 if `email` does not run it."""
    meta = _load_meta(tenant_id)
    if not meta:
        raise HTTPException(404, f"tenant {tenant_id!r} not found")
    if not manages(meta, email):
        raise HTTPException(403, "you do not own this tenant")
    return meta


def secure_cookies() -> bool:
    """Cookies are marked secure once the site is served over https."""
    return os.environ.get("PLNT_CLOUD_PUBLIC_URL", "").startswith("https://")


def operators() -> set[str]:
    """The Google accounts that run the service: PLNT_CLOUD_OPERATORS, comma
    separated."""
    raw = os.environ.get("PLNT_CLOUD_OPERATORS", "")
    return {e.strip().lower() for e in raw.split(",") if e.strip()}


def is_operator(email: str | None) -> bool:
    return bool(email) and email in operators()


def _admin_bearer_ok(authorization: str) -> bool | None:
    """True = valid admin token, False = bad token, None = no bearer sent."""
    if not authorization.startswith("Bearer "):
        return None
    expected = _expected_token()
    sent = authorization.split(" ", 1)[1].strip()
    return bool(expected) and hmac.compare_digest(sent.encode(), expected.encode())


def is_admin(request: Request, authorization: str = "") -> bool:
    """Whether the caller may act on every business: the admin token, a signed
    in operator, or a developer's open machine. A server with none of these
    configured admits nobody."""
    if dev_open() or _admin_bearer_ok(authorization) is True:
        return True
    return is_operator(verify_session_cookie(request.cookies.get(SESSION_COOKIE, "")))


def require_tenant_access(
    tid: str, request: Request, authorization: str = Header(default=""),
) -> None:
    """Per-tenant gate: an admin, or the owning merchant's session cookie."""
    if is_admin(request, authorization):
        return
    if _admin_bearer_ok(authorization) is False:
        raise HTTPException(401, "invalid token")
    email = verify_session_cookie(request.cookies.get(SESSION_COOKIE, ""))
    if not email:
        raise HTTPException(401, "admin token or merchant session required")
    require_owned(tid, email)


def runs_business(tid: str, request: Request) -> bool:
    """Whether the caller runs this business, or every business, turning
    nobody away: for routes open to all that show its own people more."""
    if is_admin(request):
        return True
    return manages(_load_meta(tid) or {}, verify_session_cookie(request.cookies.get(SESSION_COOKIE, "")))


def require_admin_or_merchant(
    request: Request, authorization: str = Header(default=""),
) -> None:
    """An admin, or any signed in merchant. No tenant scoping."""
    if is_admin(request, authorization):
        return
    if _admin_bearer_ok(authorization) is False:
        raise HTTPException(401, "invalid token")
    if not verify_session_cookie(request.cookies.get(SESSION_COOKIE, "")):
        raise HTTPException(401, "admin token or merchant session required")
