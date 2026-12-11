/**
 * Admin REST client.
 *
 * Hits the same origin (Vite proxies /v1 → uvicorn). These routes act on every
 * business: the server answers them for a signed in operator only.
 */
const BASE = "/v1/admin";

/** Who is asking is carried by the sign in cookie, never by a token in the page. */
function headers(): HeadersInit {
  return { "Content-Type": "application/json" };
}

export interface TenantSummary {
  tenant_id: string;
  display_name: string;
  created_at: number;
  home: string;
  /** Present only on first provisioning (POST /v1/admin/tenants). Subsequent
   *  list responses never include it. */
  api_key?: string;
}

export interface SessionSummary {
  session_id: string;
  first_ts: number;
  last_ts: number;
  user_id: string;
  message_count: number;
  roles: string[];
}

export interface TenantMetrics {
  tenant_id: string;
  conversation_count: number;
  micro_agent_calls: Record<string, number>;
  memory_turns: number;
  bookings: Record<string, number>;
  last_activity_ts: number | null;
  recent_sessions: SessionSummary[];
}

export interface PlacesStatus {
  enabled: boolean;
  cache: { text_search_rows: number };
  hint: string;
}

export async function listTenants(): Promise<TenantSummary[]> {
  const r = await fetch(`${BASE}/tenants`, { headers: headers() });
  if (!r.ok) throw new Error(`listTenants ${r.status}`);
  return r.json();
}

export async function createTenant(tenantId: string, displayName: string): Promise<TenantSummary> {
  const r = await fetch(`${BASE}/tenants`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ tenant_id: tenantId, display_name: displayName }),
  });
  if (!r.ok) throw new Error(`createTenant ${r.status}: ${await r.text()}`);
  return r.json();
}

export async function getMetrics(tenantId: string): Promise<TenantMetrics> {
  const r = await fetch(`${BASE}/tenants/${encodeURIComponent(tenantId)}/metrics`, {
    headers: headers(),
  });
  if (!r.ok) throw new Error(`getMetrics ${r.status}`);
  return r.json();
}

export async function getPlacesStatus(): Promise<PlacesStatus> {
  const r = await fetch(`${BASE}/services/places`, { headers: headers() });
  if (!r.ok) throw new Error(`getPlacesStatus ${r.status}`);
  return r.json();
}

export async function deleteTenant(tenantId: string): Promise<void> {
  const r = await fetch(`${BASE}/tenants/${encodeURIComponent(tenantId)}`, {
    method: "DELETE", headers: headers(),
  });
  if (!r.ok && r.status !== 404) {
    throw new Error(`deleteTenant ${r.status}: ${await r.text()}`);
  }
}

/* ─── claims: the operator's queue ──────────────────────────────── */

/** A refused or failed admin call, with the status the server gave. */
export class AdminError extends Error {
  status: number;
  constructor(status: number, what: string) {
    super(`${what} ${status}`);
    this.status = status;
  }
}

/** A business whose claim is waiting for a person at the service to check it. */
export interface Claim {
  tenant_id: string;
  name: string;
  address: string;
  /** The Google account that claimed it. */
  owner_email: string;
  /** The address they confirmed they can be reached at. */
  contact: string;
  /** Unix seconds. */
  asked_at: number;
  /** The business's Google listing, the thing to check the claim against.
   *  Empty for a business that is not on Google Maps. */
  maps_url: string;
  /** Other businesses here that say they are the same place. */
  same_place: string[];
}

export async function listClaims(): Promise<Claim[]> {
  const r = await fetch(`${BASE}/claims`, { headers: headers() });
  if (!r.ok) throw new AdminError(r.status, "listClaims");
  return ((await r.json()) as { claims: Claim[] }).claims;
}

export async function decideClaim(tenantId: string, approve: boolean): Promise<void> {
  const r = await fetch(`${BASE}/claims/${encodeURIComponent(tenantId)}`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ approve }),
  });
  if (!r.ok) throw new AdminError(r.status, "decideClaim");
}
