"""Transactional email via Resend — customer confirmations + reminders.

Reuses the same `PLNT_CLOUD_RESEND_KEY` the merchant notifications use. When
unset, `is_enabled()` is False and `send_email` is a no-op returning False, so
the booking flow degrades gracefully (feed/console still work; the customer
just doesn't get an email). httpx is already a dependency + sandbox-passthrough.
"""
from __future__ import annotations

import logging
import os

import httpx

log = logging.getLogger("plnt_cloud.email")

_ENDPOINT = "https://api.resend.com/emails"


def is_enabled() -> bool:
    return bool(os.environ.get("PLNT_CLOUD_RESEND_KEY"))


def _sender() -> str:
    return os.environ.get("PLNT_CLOUD_NOTIFY_FROM") or "bookings@plnt.work"


def send_email(*, to: str, subject: str, body: str) -> bool:
    """Send a plain-text email. Returns True on a 2xx, False when disabled /
    no recipient / errored (never raises — email must not break a booking)."""
    key = os.environ.get("PLNT_CLOUD_RESEND_KEY") or ""
    if not key or not to or "@" not in to:
        return False
    try:
        resp = httpx.post(
            _ENDPOINT,
            headers={"Authorization": f"Bearer {key}"},
            json={"from": _sender(), "to": [to], "subject": subject, "text": body},
            timeout=10.0,
        )
    except httpx.HTTPError as exc:
        log.warning("resend send failed: %s", exc)
        return False
    if resp.status_code // 100 != 2:
        log.warning("resend send → %s: %s", resp.status_code, resp.text[:200])
        return False
    return True
