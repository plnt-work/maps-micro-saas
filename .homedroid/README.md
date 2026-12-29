# Running plnt-cloud on a phone with Homedroid

For a while, not for good: one old Android phone runs the whole service, and a
Cloudflare tunnel puts it on a public address. This branch adds only what the
phone needs: `requirements.txt` (Homedroid installs it) and the two scripts here.

## The deployment

| Field | Value |
|---|---|
| Repository | `https://github.com/plnt-work/maps-micro-saas` |
| Branch | `phone-homedroid` |
| Port | `8100` (8080 is taken by Homedroid) |
| Runtime | Python |
| Build command | `sh .homedroid/build.sh` |
| Start command | `sh .homedroid/start.sh` |
| Redeploy when the branch changes | on |

The first build takes a while: it installs Python packages, fetches the
Temporal server and builds the web app. Later builds reuse most of it.

## Environment variables

Needed:

| Name | Value |
|---|---|
| `PLNT_CLOUD_PUBLIC_URL` | `https://chat.plnt.work` |
| `CORS_ORIGINS` | `https://chat.plnt.work` |
| `PLNT_CLOUD_SESSION_SECRET` | a new long random text, not the one on your laptop |
| `PLNT_CLOUD_OPERATORS` | the Google emails that approve claims and show the samples, comma separated |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | Google sign in |
| `PLNT_CLOUD_PLACES_KEY` | finding a business on Google Maps |
| `VITE_GOOGLE_MAPS_KEY` | the map in the browser; read at build time |

For the chat agents: `PLNT_FORCE=cloud`, `PLNT_CLOUD_URL`, `PLNT_CLOUD_API_KEY`,
`PLNT_CLOUD_SMALL_MODEL`, `PLNT_CLOUD_DEEP_MODEL`.

Optional: `PLNT_CLOUD_RESEND_KEY` and `PLNT_CLOUD_NOTIFY_FROM` (email),
`PLNT_CLOUD_OPERATOR_NAME` and `PLNT_CLOUD_CONTACT_EMAIL` (the privacy notice).

Never on the phone: `PLNT_CLOUD_DEV_OPEN`, `PLNT_CLOUD_DEV_OTP`, Stripe keys.

## Outside the phone

- Cloudflare tunnel: public hostname `chat.plnt.work`, service `http://localhost:8100`.
- Google Cloud, the OAuth client: add the redirect address
  `https://chat.plnt.work/v1/onboard/google/callback`, and publish the consent screen.
- Google Cloud, the Maps key: allow `https://chat.plnt.work/*`.

## The businesses it starts with

On every start, `seed.py` adds what is missing and leaves the rest alone:

- **Samples**: Sanjeevani Acupressure Clinic from the laptop and three made up shops
  in Kothrud (`samples.json`), marked Sample, on the map and taking bookings.
- **Demos** (`demos.json`): a sample of the page of a real business we show plnt
  to, built from its Google listing, so it needs `PLNT_CLOUD_PLACES_KEY`. It does
  not hold the place: the business can still claim it, and once their own page is
  live it takes the pin. Reva Ayurved in Jalgaon opens at `/reva-ayurved`.
- Every sample is owned by the first address in `PLNT_CLOUD_OPERATORS`, and every
  other address there is added to its people, so each of you sees its bookings at
  `/business`. An address added later gets them at the next start.
- **Real places from Google Maps** (the ones in `scripts/demo_seed.py`), on the map
  as businesses that have not joined: no Verified owner, no booking or chat, and an
  invitation to claim the page. They need `PLNT_CLOUD_PLACES_KEY`.

## What it keeps, and where

Every business and Temporal's own data (which holds the reminders) live in
`/root/.plnt-cloud` inside Homedroid's Linux, outside the code folder, so a
redeploy keeps them. If one part of the service stops, `start.sh` stops the
rest and Homedroid starts everything again.
