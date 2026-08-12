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

/** Structured opening hours from Google Place Details. */
export interface StorefrontHours {
  weekday_descriptions?: string[];
  periods?: unknown[];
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
}

export interface StorefrontResponse {
  tenant_id: string;
  business: StorefrontBusiness | null;
  agents: StorefrontAgent[];
  /** Merchant-curated suggestion chips (questions the enquiry agent can
   *  answer). Empty → the client uses its per-agent defaults. */
  faq_questions: string[];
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
  };
}
