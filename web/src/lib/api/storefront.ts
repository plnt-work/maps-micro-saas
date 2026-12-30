/**
 * Storefront client — the public, per-tenant consumer surface payload.
 *
 * `GET /v1/tenants/{tid}/storefront` (public, no auth) returns the tenant's
 * claimed business plus the agents they've installed + enabled. This is what
 * makes /atlas real per-tenant instead of the local SAMPLE_BUSINESSES seed.
 *
 * Shape matches the MA-stream contract exactly; if the backend renames a
 * field, this is the one file to edit. `business` may be null (the tenant
 * hasn't claimed one yet) and `agents` may be empty (nothing installed).
 *
 * Same-origin fetch (Vite proxies /v1 → uvicorn in dev). The endpoint may
 * 404 or not exist yet while it's being built — callers degrade gracefully
 * off a thrown error rather than assuming the payload is present.
 */

import type { PageDoc } from "../../features/page/types";

/** One end of an opening period, Google's shape. `day` 0 is Sunday. */
export interface HoursPoint { day: number; hour: number; minute?: number }

/** Structured opening hours from Google Place Details. */
export interface StorefrontHours {
  weekday_descriptions?: string[];
  /** A period with no `close` is a place that never closes. */
  periods?: { open: HoursPoint; close?: HoursPoint }[];
  open_now?: boolean | null;
}

/** Business as the backend knows it — a hybrid of merchant-editable seed
 *  fields and live Google-owned fields (rating/photos, which may be null). */
export interface StorefrontBusiness {
  /** Backend business id — flows into the `[biz:<id> …]` envelope. */
  id?: string;
  name: string;
  address: string;
  /** May be 0/absent — treat missing coords as "no location yet". */
  lat?: number | null;
  lng?: number | null;
  category?: string;
  phone?: string;
  website?: string;
  summary?: string;
  price_level?: string;
  hours?: StorefrontHours | null;
  /** Live Google fields — null when Places is disabled or the place is manual. */
  rating?: number | null;
  user_rating_count?: number | null;
  photos?: { url: string; attribution?: string }[];
  /** Ownership-proof gate — true when the merchant passed OTP verification. */
  verified?: boolean;
  /** restaurant, clinic, salon, gym or shop, from the category; may be empty. */
  kind?: string;
  /** Days the business is closed besides its weekly hours, YYYY-MM-DD. */
  closed_dates?: string[];
  /** A real place nobody has claimed yet: its page offers the claim, and has
   *  no booking or chat. */
  listing?: boolean;
  /** A made up shop for trying plnt. */
  sample?: boolean;
}

/** An installed + enabled agent for this tenant. `slug` is the routing key
 *  serialized into the outgoing envelope; `vertical`/`display_name` are
 *  backend-provided but we join against the local registry for icons/prompts. */
export interface StorefrontAgent {
  slug: string;
  display_name: string;
  vertical?: string;
  /** Booking policy — false when the merchant forbids guest checkout on this
   *  agent (Google sign-in required). Absent → allowed. */
  allow_guest?: boolean;
  /** It can take a booking. The page's Book button needs one such agent. */
  books?: boolean;
  /** [fewest, most] people one booking may be for; null where times are per stylist. */
  party?: [number, number] | null;
}

export interface StorefrontResponse {
  tenant_id: string;
  business: StorefrontBusiness | null;
  agents: StorefrontAgent[];
  /** Merchant-curated suggestion chips (questions the enquiry agent can
   *  answer). Empty → the client uses its per-agent defaults. */
  faq_questions: string[];
  /** The business's page. Null when the tenant has no business. */
  page: PageDoc | null;
}

/**
 * Fetch a tenant's storefront. Throws on non-2xx (including 404 before the
 * endpoint ships) so the query hook can surface loading/error and fall back
 * to the local seed.
 */
export async function getStorefront(
  tenantId: string,
  signal?: AbortSignal,
): Promise<StorefrontResponse> {
  const url = new URL(
    `/v1/tenants/${encodeURIComponent(tenantId)}/storefront`,
    window.location.origin,
  );
  const r = await fetch(url.toString(), {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!r.ok) throw new Error(`getStorefront ${r.status}`);
  const body = (await r.json()) as StorefrontResponse;
  // Defensive normalization — the endpoint is being built in parallel, so
  // tolerate a missing `agents` array rather than crashing the rail.
  return {
    tenant_id: String(body.tenant_id ?? tenantId),
    business: body.business ?? null,
    agents: Array.isArray(body.agents) ? body.agents : [],
    faq_questions: Array.isArray(body.faq_questions) ? body.faq_questions : [],
    page: body.page ?? null,
  };
}

/** One bookable time of a day. `left` 0 means it is already booked. */
export interface DaySlot {
  /** The business's local clock time, ISO without a zone. */
  time: string;
  left: number;
}

export interface DaySlots {
  date: string;
  /** The booking agent these times belong to. */
  agent: string;
  slots: DaySlot[];
  /** The booking fee for the service asked about (or the agent's own), in minor units; 0 for none. */
  deposit_cents: number;
  currency: string;
}

/** `GET /v1/tenants/{tid}/slots?date=YYYY-MM-DD&agent=` (public). Without
 *  `agent` the times are those of the business's first booking agent.
 *  `owner` asks for the times the people who run the business see: a day
 *  they stopped taking bookings on still has its times, for their walk ins. */
export async function getSlots(
  tenantId: string,
  date: string,
  agent?: string,
  signal?: AbortSignal,
  service?: string,
  owner = false,
): Promise<DaySlots> {
  const q = new URLSearchParams({ date });
  if (agent) q.set("agent", agent);
  if (service) q.set("service", service);
  if (owner) q.set("owner", "1");
  const r = await fetch(`/v1/tenants/${encodeURIComponent(tenantId)}/slots?${q.toString()}`, {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!r.ok) throw new Error(`getSlots ${r.status}`);
  return r.json();
}

/** Something a customer did on a business's page: opened it, or pressed one
 *  of its buttons. */
export type SeenKind = "view" | "book" | "ask" | "call" | "directions" | "whatsapp" | "link";

/**
 * Count one thing a customer did, for the owner's stats. Only the count is
 * kept. Sent as a beacon so it survives the page being left (a tap on Call or
 * Directions leaves it at once), and never awaited: a lost count must not
 * slow or break the page.
 */
export function seen(tenantId: string, kind: SeenKind): void {
  const url = `/v1/tenants/${encodeURIComponent(tenantId)}/seen`;
  const body = new Blob([JSON.stringify({ kind })], { type: "application/json" });
  try {
    if (!navigator.sendBeacon?.(url, body)) {
      void fetch(url, { method: "POST", body, keepalive: true }).catch(() => {});
    }
  } catch {
    // counting is best effort
  }
}
