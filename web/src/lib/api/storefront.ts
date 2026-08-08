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

/** Business as the backend knows it — a narrower shape than the seed's
 *  `Business` type (no rating/photos/menu, which are seed-only for now). */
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
  web?: string;
  hours?: string;
}

/** An installed + enabled agent for this tenant. `slug` is the routing key
 *  serialized into the outgoing envelope; `vertical`/`display_name` are
 *  backend-provided but we join against the local registry for icons/prompts. */
export interface StorefrontAgent {
  slug: string;
  display_name: string;
  vertical?: string;
}

export interface StorefrontResponse {
  tenant_id: string;
  business: StorefrontBusiness | null;
  agents: StorefrontAgent[];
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
  };
}
