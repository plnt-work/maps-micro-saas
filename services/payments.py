"""Stripe deposits / no-show protection — thin REST wrapper over httpx.

We talk to Stripe's REST API directly (httpx is already a dependency and on the
workflow sandbox passthrough list) rather than pull in the `stripe` SDK. Scope
is deliberately small: create a deposit PaymentIntent, read its status, and
refund it. No Connect/payouts yet.

Activates when `STRIPE_SECRET_KEY` is set (use a `sk_test_…` key in dev). When
unset, `is_enabled()` is False and callers skip the deposit step entirely — a
booking without a configured deposit still confirms normally.

Card data never touches this server: the PaymentIntent's `client_secret` is
handed to the browser, which collects and confirms the card via Stripe's
Payment Element. We only ever see the intent id + status.
"""
from __future__ import annotations

import logging
import os
from typing import Any

import httpx

log = logging.getLogger("plnt_cloud.payments")

_API_BASE = "https://api.stripe.com/v1"
_DEFAULT_CURRENCY = "inr"


class PaymentUnavailable(RuntimeError):
    """Stripe was unreachable or returned a 5xx — a *retryable* outage, distinct
    from a clean decline/404 (which returns None). Callers should surface this
    as 'try again', not as 'not paid', and alert the merchant."""


def _secret_key() -> str:
    return os.environ.get("STRIPE_SECRET_KEY", "")


def is_enabled() -> bool:
    return bool(_secret_key())


def publishable_key() -> str:
    """The `pk_…` key the browser needs to mount the Payment Element."""
    return os.environ.get("STRIPE_PUBLISHABLE_KEY", "")


def default_currency() -> str:
    return os.environ.get("PLNT_CLOUD_DEPOSIT_CURRENCY", _DEFAULT_CURRENCY).lower()


def _post(path: str, data: dict[str, Any]) -> dict[str, Any] | None:
    key = _secret_key()
    if not key:
        return None
    try:
        with httpx.Client(timeout=15.0) as client:
            r = client.post(
                f"{_API_BASE}/{path}",
                data=data,
                auth=(key, ""),  # Stripe uses the secret key as basic-auth username
            )
    except httpx.HTTPError as exc:
        log.warning("stripe %s failed: %s", path, exc)
        return None
    if r.status_code // 100 != 2:
        log.warning("stripe %s → %s: %s", path, r.status_code, r.text[:300])
        return None
    return r.json()


def _get(path: str) -> dict[str, Any] | None:
    key = _secret_key()
    if not key:
        return None
    try:
        with httpx.Client(timeout=15.0) as client:
            r = client.get(f"{_API_BASE}/{path}", auth=(key, ""))
    except httpx.HTTPError as exc:
        log.warning("stripe GET %s failed: %s", path, exc)
        return None
    if r.status_code // 100 != 2:
        return None
    return r.json()


def create_deposit_intent(
    *, amount_cents: int, currency: str = "", metadata: dict[str, str] | None = None,
) -> dict[str, Any] | None:
    """Create a deposit PaymentIntent. Returns {id, client_secret, status} or
    None when Stripe is disabled / errored / amount is non-positive."""
    if not is_enabled() or amount_cents <= 0:
        return None
    data: dict[str, Any] = {
        "amount": int(amount_cents),
        "currency": (currency or default_currency()),
        "automatic_payment_methods[enabled]": "true",
        # A deposit we intend to release/refund on no-show; capture immediately
        # so the hold is real. (manual capture is a later refinement.)
        "capture_method": "automatic",
    }
    for k, v in (metadata or {}).items():
        data[f"metadata[{k}]"] = str(v)
    resp = _post("payment_intents", data)
    if resp is None:
        return None
    return {
        "id": str(resp.get("id") or ""),
        "client_secret": str(resp.get("client_secret") or ""),
        "status": str(resp.get("status") or ""),
    }


def _get_strict(path: str) -> dict[str, Any] | None:
    """Like `_get`, but a transport error or Stripe 5xx raises
    PaymentUnavailable instead of being flattened to None — so a real outage is
    distinguishable from a clean 4xx (unknown intent → None)."""
    key = _secret_key()
    if not key:
        return None
    try:
        with httpx.Client(timeout=15.0) as client:
            r = client.get(f"{_API_BASE}/{path}", auth=(key, ""))
    except httpx.HTTPError as exc:
        log.warning("stripe GET %s unreachable: %s", path, exc)
        raise PaymentUnavailable(str(exc)) from exc
    if r.status_code // 100 == 5:
        log.warning("stripe GET %s → %s: %s", path, r.status_code, r.text[:300])
        raise PaymentUnavailable(f"stripe returned {r.status_code}")
    if r.status_code // 100 != 2:
        return None
    return r.json()


def intent_status(payment_intent_id: str) -> str | None:
    """Current PaymentIntent status (e.g. 'succeeded', 'requires_payment_method')
    or None when disabled/unknown. Raises PaymentUnavailable on a Stripe outage
    (5xx / unreachable) so callers don't misread it as 'not paid'."""
    if not is_enabled() or not payment_intent_id:
        return None
    resp = _get_strict(f"payment_intents/{payment_intent_id}")
    return str(resp.get("status")) if resp else None


def refund(payment_intent_id: str, *, reason: str = "") -> dict[str, Any] | None:
    """Refund a paid deposit. Returns {id, status} or None when
    disabled/errored. Stripe reasons are constrained; we map free text to
    'requested_by_customer'."""
    if not is_enabled() or not payment_intent_id:
        return None
    data: dict[str, Any] = {"payment_intent": payment_intent_id}
    if reason:
        data["reason"] = "requested_by_customer"
        data["metadata[note]"] = reason[:200]
    resp = _post("refunds", data)
    if resp is None:
        return None
    return {"id": str(resp.get("id") or ""), "status": str(resp.get("status") or "")}
