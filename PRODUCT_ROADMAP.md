# plnt-cloud — product-hardening roadmap

Single source of truth. Supersedes the old `DASHBOARD_REBUILD.md` and
`CLAIM_TO_WORKING_PLAN.md` (deleted; their Phase-1 work landed, their Phase-2
"custom agent builder" is deferred here).

## Goal
Turn the working slice-1 core into an end-to-end product a merchant and a
customer can both trust — claim → real profile → working agents → book → deposit —
with UI good enough to raise on.

## Product decisions (locked)
1. **Two verticals deep:** restaurants (table booking) + salons (appointments).
2. **Payments = Stripe deposits / no-show protection** (refundable hold or fee). No
   Connect payouts yet.
3. **Profiles = hybrid:** seed from Google Place Details at claim, merchant edits.
   Reviews/photos shown live (not stored, per Google ToS); merchant media stored.
4. **Booking-first:** ordering (menu→cart) deferred.

## Phases
- **P0 — Cut dead weight.** Remove stale `.claude/worktrees`, gitignore `.claude/`,
  consolidate plan docs. NOTE: `surface/admin.py` is **kept** — it owns tenant
  lifecycle (provision/list/delete/rotate/metrics), not superseded by `admin_v2`.
- **P1 — Real hybrid profiles.** `places.details()` + rich `business` block at claim;
  storefront/venues serve real data; console profile editor (hours/photos/contact).
- **P2 — Console real data.** Ship remaining `admin_v2` endpoints; kill `admin-mocks.ts`
  + OverviewTab seed; hard-live `LIVE_MODE`.
- **P3 — Booking fidelity + availability.** party/name/contact on bookings; default
  availability per vertical; config_schema→real_availability for both verticals.
- **P4 — Stripe deposits.** `services/payments.py`; saga step create→collect_deposit→notify
  with refund compensation; Atlas deposit step; console deposit config.
- **P5 — Trust.** ownership verification (OTP) gating go-live; customer identity;
  rate-limit + moderation; GDPR delete.
- **P6 — Map discovery.** `/v1/places/area` real claimed pins; parse `[@lat,lng]` envelope.
- **P7 — UI unification + demo polish.** shared AppNav/Logo; empty/error states; two
  runnable end-to-end demo scripts (restaurant + salon).

Deferred: ordering, Stripe Connect payouts, custom agent builder, extra verticals,
SMS/WhatsApp, real provider integrations (Resy/OpenTable).

Full detail: `~/.claude/plans/unified-snacking-lerdorf.md`.
