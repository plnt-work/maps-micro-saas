# plnt-cloud — product state & path to fundable

_Honest map of what's real, what's still prototype, and the model that raises. Written 2026-08-12 after a code audit + competitor research. Supersedes ad-hoc status notes; pair with the roadmap at `~/.claude/plans/unified-snacking-lerdorf.md`._

## Surface decision (2026-08-12)

**Web (Atlas) is the primary customer surface + demo. The native Expo app
(`mobile/`) is PARKED** (frozen, not deleted) — it diverged from web on the two
claims that define the product (it took no Stripe deposit and read a hardcoded
fake seed for discovery). All customer-surface work lands on `web/`; a responsive
Atlas (map + bottom-sheet rail) replaces the native mobile story. See
`UI_PRODUCT_PLAN.md` for the full rationale and ranked backlog.

## The one-line thesis (validated by a funded comp)

**A marketplace of _pretrained_ vertical agents that already know the job — the merchant claims a _verified_ business and sets _policy_, not training.**

This is Sagar's instinct ("all this should come as a pretrained bot… not every agent will do the same things") and it's the exact shape **Enso** raised a **$6M seed** on: a "vertical AI agents marketplace for SMBs," pretrained across ~70 industries, 1,000+ bots, persistent per-business memory, $49/mo ([TechCrunch](https://techcrunch.com/2024/07/09/with-6m-in-seed-funding-enso-plans-to-bring-ai-agents-to-smbs/)). Adjacent funded proof: Vox AI ($8.7M, drive-thru voice), SoundHound×OpenTable in-car reservations. Category math for the deck: vertical AI agents **$7.84B (2025) → $52.6B (2030), ~41% CAGR**.

**Zelvix is not a build path** — it's a Shopify _dev agency_ (zelvix.click), no plugin/SDK/API. For embedded commerce, integrate Shopify's Storefront API directly, not an agency.

## What's genuinely built (the real spine — do not rebuild)

- **classify → resolve → availability → saga booking** loop, per-tenant isolation, onboarding + Google-OAuth claim.
- **Live Google Place Details** (photos/hours/rating) proxied on the storefront; not stored (ToS-safe).
- **Config → behavior IS wired for both verticals.** `real_availability` (`workflows/activities.py:273`) reads the installed agent's `config.json`, builds a real house-rules schedule (restaurant hours/turns/party; salon services/stylists), and threads `deposit_cents / reminder_minutes / confirm_customer` policy to the saga. Unconfigured → bounded per-vertical default, never LLM guessing.
- **Stripe deposits** created + settled + refunded via real API (`services/payments.py`), graceful no-op without keys.
- **Resend confirmation email + durable Temporal `ReminderWorkflow`** (sleeps until slot−N, survives worker restart).
- **Curated FAQ bank** feeds the enquiry agent (`microagents/skills/enquiry-generic`); suggestion chips pull from the same bank.
- **Google-default + guest-email identity gate** at booking, email threaded into the saga.
- **Per-business chat scoping** — switching business no longer leaks the old chat; returning resumes.
- ~160+ pytest tests green.

## What's still prototype (ordered by fundability impact)

### Blockers — cannot launch live
1. **No ownership verification.** OAuth proves a Google account, not that you own the business. Anyone can claim the Taj and take bookings (`surface/onboard.py` create-tenant accepts a client-supplied `place_id`, no proof). **This is the trust moat, not a chore** — Enso/OpenTable both gate it.
2. **Map discovery is fake.** Pins still come from `sample-businesses.ts`; the frontend's appended `[@lat,lng]` is never parsed into a Places `locationBias`. "Find businesses near me" doesn't actually work.
3. **Money/identity path is the least-tested code.** Zero end-to-end test on identity → deposit → confirm → reminder — the exact path customer money + PII flow through.

### Major — erode merchant/customer trust
- Stripe 5xx failures degrade silently — customer isn't told why, merchant isn't alerted.
- No API-key rotation; rate limiting misses admin + marketplace endpoints (scrapeable).
- No moderation on FAQ / business text / uploaded media; no prod session-secret validation.
- Onboarding's agent-install step is thin — no "what does this agent do / how to configure."
- **Framing debt:** the agent is presented as blank + a config form. Recast as a _pretrained_ agent with _policy toggles_ (guest-checkout on/off, deposit, reminder lead) to match the thesis above.

### Minor — friction, not blockers
- No explicit "deposit received" beat before the booking flips to confirmed.
- No in-chat error recovery if the WS `set_contact` send fails.
- No in-chat agent install (must leave to console).

## The path to fundable (four must-dos, then defer the rest)

1. **Ownership verification** → OTP/email to the Google-listed business contact (or GBP link). Gate go-live; unverified = draft. _Sell this as the moat._
2. **Reframe config as policy on a pretrained agent** (rip the blank-agent UX; the wiring already exists).
3. **Real map discovery** — parse geoloc → Places bias; pins = verified claimed tenants.
4. **Harden + E2E-test the money/identity path** — surface Stripe failures loudly.

**Explicitly deferred (name in the deck as roadmap, not gaps):** SMS/WhatsApp channels, Stripe Connect payouts, ordering (menu→cart), custom no-code agent builder, additional verticals, real provider integrations (Resy/OpenTable per `project_provider_landscape`).
