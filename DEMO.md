# plnt-cloud — demo runbook

Two end-to-end demos (restaurant + salon), start to finish. Assumes the stack
is up (`docker compose up -d` or the bare-metal recipe in CLAUDE.md) with a
worker running and Vite on :5173.

## 0. Seed the demo tenants (30s)

```bash
python scripts/demo_seed.py
```

Creates two **published, configured** businesses in Colaba, Mumbai:
- **Bistro Colaba** (`demo-bistro`) — restaurant, `booking-restaurant`, ₹200 deposit
- **Studio Fringe** (`demo-salon`) — salon, `booking-salon`, ₹300 deposit

Both appear as real pins on the map immediately (Phase 6 discovery).

## 1. Customer view — book with a deposit

Open `http://localhost:5173/atlas`.

- Both businesses show as pins (real data, not the seed — that's behind `?demo=1`).
- Click **Bistro Colaba** → the rail shows the profile: photos/rating/hours load
  live from Google when `PLNT_CLOUD_PLACES_KEY` is set; phone/summary always show.
- Chat: "a table for 4 tomorrow at 8pm" → the agent offers **real slots**
  (config-driven, not invented) → tap a slot.
- With Stripe test keys set, a **deposit card** appears → pay with test card
  `4242 4242 4242 4242` (any future expiry / CVC) → booking confirms.
- Repeat for **Studio Fringe** ("a haircut on Saturday") to show the salon flow.

## 2. Merchant view — the console is real

Open `http://localhost:5173/console?tenant=demo-bistro`.

- **Overview** — live 7-day totals + today's bookings (no mock data anywhere).
- **Reservations** — the booking you just made, with **party size**, deposit
  status, and slot. Open a row for name/contact/type.
- **Agents** — the booking agent, its config form (hours, party range, deposit).
- **Settings** — Business profile editor, map location, and the **Publish**
  toggle (draft ↔ live). The Google-verified owner email shows as the trust
  signal. Users tab → a user row → **Delete data (GDPR)**.

## 3. Onboarding a new business (optional)

Open `http://localhost:5173/onboard`.

- Continue with Google (needs `GOOGLE_OAUTH_CLIENT_ID/SECRET`) → search & claim a
  business → the profile seeds from Google Place Details → drop a map pin →
  install agents → publish. It then shows on the map like the demos.

## Keys needed for the full experience

| Feature | Env var | Without it |
|---|---|---|
| Rich profiles / claim search | `PLNT_CLOUD_PLACES_KEY` | phone/summary only; no live photos/rating |
| Deposits | `STRIPE_SECRET_KEY` + `STRIPE_PUBLISHABLE_KEY` | booking confirms with no charge |
| Merchant onboarding | `GOOGLE_OAUTH_CLIENT_ID` + `_SECRET` | onboarding sign-in disabled |
| Map tiles | `web/.env.local` `VITE_GOOGLE_MAPS_KEY` | map shows a "set the key" panel |

All are optional — the app degrades gracefully to a working (if plainer) state.
