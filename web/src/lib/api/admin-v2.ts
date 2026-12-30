/**
 * Admin v2 client — typed wrappers around the live admin-v2 endpoints. Shape
 * matches the backend exactly; if the backend renames a field, this is the one
 * file to edit.
 *
 * Each function returns the parsed body or throws. The query hooks in
 * lib/queries/ wrap these with react-query for caching/polling. There is no
 * mock fallback — the endpoints are live and a fresh tenant renders empty
 * states, not seeded demo data.
 */
const BASE = "/v1/admin";
const MARKETPLACE = "/v1/marketplace";

/** Who is asking is carried by the sign in cookie, never by a token in the page. */
function headers(): HeadersInit {
  return { "Content-Type": "application/json" };
}

/* ─── Overview (Merchant Home) ──────────────────────────────────── */

/** One of today's bookings, as shown in the Merchant Home "Today" list. */
export interface OverviewTodayBooking {
  /** ISO 8601 timestamp of the reserved slot. */
  time: string;
  /** Guest name / identifier as the tenant knows them. */
  user: string;
  party: number;
  status: BookingStatus;
}

export interface OverviewNextBooking {
  /** ISO 8601 timestamp of the next upcoming booking today. */
  time: string;
  party: number;
  name: string;
}

export interface OverviewToday {
  bookings_count: number;
  /** null when there is no upcoming booking left today. */
  next_booking: OverviewNextBooking | null;
  bookings: OverviewTodayBooking[];
}

export interface OverviewAgent {
  slug: string;
  display_name: string;
  chats_7d: number;
  enabled: boolean;
}

export type NeedsAttentionKind = "booking_failed" | "unanswered" | string;

export interface OverviewAttentionItem {
  kind: NeedsAttentionKind;
  detail: string;
  /** Epoch seconds (float) — consistent with other admin_v2 timestamps. */
  ts: number;
}

export interface OverviewTotals {
  conversations_7d: number;
  bookings_7d: number;
  users_7d: number;
  /** No-show deposits captured (paid) in the window, minor units. */
  deposits_7d_cents: number;
}

/** GET /v1/admin/tenants/:tid/overview — the Merchant Home payload. */
export interface OverviewResponse {
  today: OverviewToday;
  agents: OverviewAgent[];
  needs_attention: OverviewAttentionItem[];
  totals: OverviewTotals;
}

export async function getOverview(tenantId: string): Promise<OverviewResponse> {
  const r = await fetch(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/overview`,
    { headers: headers() },
  );
  if (!r.ok) throw new Error(`getOverview ${r.status}`);
  return r.json();
}

/* ─── Stats ─────────────────────────────────────────────────────── */

/** Sums over one 7 day window. */
export interface StatsWeek {
  /** Times the business page was opened. */
  views: number;
  /** Times a button on the page was pressed. */
  taps: number;
  bookings: number;
  chats: number;
  customers: number;
}

export interface StatsUpcoming {
  booking_id: string;
  /** The business's local clock time, ISO without a zone. */
  slot: string;
  /** The customer's name, else their email, else empty. */
  name: string;
  /** What the booking is for, when the customer picked a service. */
  service: string;
  status: string;
}

/** GET /v1/admin/tenants/:tid/stats — the numbers the dashboard is drawn from.
 *  `days` is oldest first and ends today; the three series line up with it. */
export interface StatsResponse {
  days: string[];
  views: number[];
  bookings: number[];
  chats: number[];
  this_week: StatsWeek;
  last_week: StatsWeek;
  /** What customers pressed on the page in the last 7 days, by button kind. */
  taps: Record<"book" | "ask" | "call" | "directions" | "whatsapp" | "link", number>;
  upcoming_total: number;
  upcoming: StatsUpcoming[];
  top_services: { name: string; count: number }[];
  /** People marked as did not come, on the day of their visit. */
  no_shows: number[];
  /** What customers pressed, over `range` days. */
  taps_range: Record<"book" | "ask" | "call" | "directions" | "whatsapp" | "link", number>;
  /** Questions to the helper over `range` days, those it handed on, and those still waiting. */
  questions: { asked: number; handed_on: number; waiting: number };
}

/** `days` of daily series; `range` narrows the breakdowns to the last so many days. */
export async function getStats(tenantId: string, days?: number, range?: number): Promise<StatsResponse> {
  const q = new URLSearchParams();
  if (days) q.set("days", String(days));
  if (range) q.set("range", String(range));
  const r = await fetch(`${BASE}/tenants/${encodeURIComponent(tenantId)}/stats${q.size ? `?${q}` : ""}`, { headers: headers() });
  if (!r.ok) throw new Error(`getStats ${r.status}`);
  return r.json();
}

/* ─── Bookings ──────────────────────────────────────────────────── */

/** confirmed: it stands. pending_payment: waiting for its deposit. no_show:
 *  the business recorded that the customer did not come. */
export type BookingStatus = "pending" | "pending_payment" | "confirmed" | "failed" | "cancelled" | "no_show";

export interface Booking {
  booking_id: string;
  user_id: string;
  business_id: string;
  /** ISO 8601 timestamp of the slot the user actually booked. */
  slot: string;
  status: BookingStatus;
  idempotency_key: string;
  /** Unix seconds (per backend convention). */
  created_at: number;
  /** Fidelity — what the merchant needs to prep. null when not captured. */
  party_size?: number | null;
  customer_name?: string | null;
  customer_email?: string | null;
  /** Digits, with the plus the customer typed if any. */
  customer_phone?: string | null;
  vertical?: string | null;
  /** What the customer told the business with the booking: the service picked
   *  and their answers to the questions on the page's Book button, one per line. */
  notes?: string | null;
  /** No-show deposit — amount in minor units, its capture state, currency. */
  deposit_cents?: number | null;
  payment_status?: string | null;
  currency?: string | null;
  /** The business marked that the customer came. */
  came?: boolean;
}

/** A refused change, carrying the server's own sentence when it gave one. */
export class RefusedError extends Error {
  status: number;
  /** The server's sentence, written to be read by the owner; empty when it gave none. */
  detail: string;
  constructor(status: number, detail: string) {
    super(detail || `request failed (${status})`);
    this.status = status;
    this.detail = detail;
  }
}

async function refused(r: Response): Promise<never> {
  const detail: unknown = (await r.json().catch(() => null))?.detail;
  // A refusal the server wrote for the owner is a plain sentence. One of its
  // own checks on a field arrives in a list, marked "Value error, "; any
  // other entry in that list is written for a developer and is not shown.
  const first = Array.isArray(detail) ? String((detail[0] as { msg?: unknown })?.msg ?? "") : "";
  const said = typeof detail === "string" ? detail
    : first.startsWith("Value error, ") ? `${first.slice(13, 14).toUpperCase()}${first.slice(14)}.`
    : "";
  throw new RefusedError(r.status, said);
}

async function change<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: headers(),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) return refused(r);
  return r.json();
}

/** A booking the business takes itself: someone rang, or walked in. */
export interface BookingAdd {
  /** A free time, as the slots endpoint gave it. */
  slot: string;
  name: string;
  phone?: string;
  /** What it is for. */
  service?: string;
  note?: string;
}

const bookingPath = (tenantId: string, bookingId = "") =>
  `/tenants/${encodeURIComponent(tenantId)}/bookings${bookingId && `/${encodeURIComponent(bookingId)}`}`;

export const addBooking = (tenantId: string, body: BookingAdd) =>
  change<Booking>(bookingPath(tenantId), body);

/** Cancel as the business: a paid deposit goes back, and the customer is emailed. */
export const cancelBooking = (tenantId: string, bookingId: string) =>
  change<{ status: "cancelled"; refunded: boolean }>(`${bookingPath(tenantId, bookingId)}/cancel`);

/** Move to another free time: the customer is emailed and their reminder set again. */
export const moveBooking = (tenantId: string, bookingId: string, slot: string) =>
  change<Booking>(`${bookingPath(tenantId, bookingId)}/move`, { slot });

/** How a visit went: came, did not come, or "" to take the mark back. */
export const markVisit = (tenantId: string, bookingId: string, outcome: "came" | "no_show" | "") =>
  change<Booking>(`${bookingPath(tenantId, bookingId)}/visit`, { outcome });

/** Record that the customer did not come, or take that back. */
export const markNoShow = (tenantId: string, bookingId: string, noShow: boolean) =>
  change<Booking>(`${bookingPath(tenantId, bookingId)}/no-show`, { no_show: noShow });

export interface BookingsQuery {
  status?: BookingStatus;
  user_id?: string;
  /** Unix seconds — created_at >= since. */
  since?: number;
  limit?: number;
}

export interface BookingsResponse {
  bookings: Booking[];
  total: number;
}

export async function listBookings(
  tenantId: string,
  q: BookingsQuery = {},
): Promise<BookingsResponse> {
  const url = new URL(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/bookings`,
    window.location.origin,
  );
  if (q.status) url.searchParams.set("status", q.status);
  if (q.user_id) url.searchParams.set("user_id", q.user_id);
  if (q.since !== undefined) url.searchParams.set("since", String(q.since));
  if (q.limit !== undefined) url.searchParams.set("limit", String(q.limit));
  const r = await fetch(url.toString(), { headers: headers() });
  if (!r.ok) throw new Error(`listBookings ${r.status}`);
  return r.json();
}

/* ─── Sessions ──────────────────────────────────────────────────── */

export type SessionStatus = "active" | "idle" | "closed";

export interface SessionRow {
  session_id: string;
  user_id: string;
  /** The name and email this customer gave with a booking; empty for a
   *  visitor who never booked. Shown through `who()`, never the user id. */
  name: string;
  email: string;
  business_id: string | null;
  /** Things said by the customer and the agent, not the agent's working steps. */
  message_count: number;
  /** The last thing the customer said. */
  preview: string;
  /** Unix seconds. */
  last_message_at: number;
  started_at: number;
  status: SessionStatus;
}

export interface SessionsResponse {
  sessions: SessionRow[];
  total: number;
}

export async function listSessions(
  tenantId: string,
  q: { user_id?: string; limit?: number } = {},
): Promise<SessionsResponse> {
  const url = new URL(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/sessions`,
    window.location.origin,
  );
  if (q.user_id) url.searchParams.set("user_id", q.user_id);
  if (q.limit !== undefined) url.searchParams.set("limit", String(q.limit));
  const r = await fetch(url.toString(), { headers: headers() });
  if (!r.ok) throw new Error(`listSessions ${r.status}`);
  return r.json();
}

/**
 * One thing said in a chat. `role` is user (the customer), agent (what the
 * agent replied) or system (a status line). `ts` is unix seconds.
 */
export interface TranscriptEntry {
  role: string;
  text: string;
  /** Unix seconds. */
  ts: number;
}

export interface TranscriptResponse {
  business: { name: string } | null;
  transcript: TranscriptEntry[];
  /** The question in this chat the helper handed to the owner, while it waits. */
  waiting?: WaitingAsk | null;
}

/** A question the helper could not answer, waiting for the owner. */
export interface WaitingAsk {
  id: string;
  text: string;
  /** Unix seconds. */
  ts: number;
}

/** One chat, newest first, with who it is as far as the business knows. */
export interface ChatRow {
  session_id: string;
  user_id: string;
  message_count: number;
  preview: string;
  /** Unix seconds. */
  last_message_at: number;
  started_at: number;
  name: string;
  email: string;
  phone: string;
  waiting: WaitingAsk | null;
}

export async function listChats(tenantId: string): Promise<{ chats: ChatRow[]; waiting_count: number }> {
  const r = await fetch(`${BASE}/tenants/${encodeURIComponent(tenantId)}/chats`, { headers: headers() });
  if (!r.ok) throw new Error(`listChats ${r.status}`);
  return r.json();
}

/** Write in a chat as the business. It answers the question waiting there,
 *  if one is, and `keep` puts that answer on the page as well. */
export const replyInChat = (tenantId: string, sessionId: string, text: string, keep: boolean) =>
  change<{ answered: string | null; kept: boolean }>(
    `/tenants/${encodeURIComponent(tenantId)}/sessions/${encodeURIComponent(sessionId)}/reply`, { text, keep });

export async function getTranscript(
  tenantId: string,
  sessionId: string,
): Promise<TranscriptResponse> {
  const r = await fetch(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/sessions/${encodeURIComponent(sessionId)}/transcript`,
    { headers: headers() },
  );
  if (!r.ok) throw new Error(`getTranscript ${r.status}`);
  return r.json();
}

/* ─── Notifications ─────────────────────────────────────────────── */

export interface NotificationEntry {
  id: string;
  /** Unix seconds. */
  ts: number;
  /** booking_confirmed, booking_cancelled, booking_compensated, … */
  kind: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  read: boolean;
  /** Who booked and for when, for a notice about a booking that still exists. */
  booking: { name: string; slot: string } | null;
}

export interface NotificationsResponse {
  notifications: NotificationEntry[];
  unread_count: number;
}

export async function listNotifications(
  tenantId: string,
  q: { limit?: number; unread?: boolean } = {},
): Promise<NotificationsResponse> {
  const url = new URL(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/notifications`,
    window.location.origin,
  );
  if (q.limit !== undefined) url.searchParams.set("limit", String(q.limit));
  if (q.unread) url.searchParams.set("unread", "true");
  const r = await fetch(url.toString(), { headers: headers() });
  if (!r.ok) throw new Error(`listNotifications ${r.status}`);
  return r.json();
}

export async function markNotificationsRead(
  tenantId: string,
  ids: string[],
): Promise<{ updated: number }> {
  const r = await fetch(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/notifications/read`,
    { method: "POST", headers: headers(), body: JSON.stringify({ ids }) },
  );
  if (!r.ok) throw new Error(`markNotificationsRead ${r.status}`);
  return r.json();
}

/* ─── Users ─────────────────────────────────────────────────────── */

export interface UserSummary {
  user_id: string;
  /** What they gave with a booking; empty for a visitor who never booked. */
  name: string;
  email: string;
  phone: string;
  first_seen: number;
  last_seen: number;
  sessions: number;
  bookings: number;
}

export interface UsersResponse {
  users: UserSummary[];
}

export async function listUsers(tenantId: string): Promise<UsersResponse> {
  const r = await fetch(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/users`,
    { headers: headers() },
  );
  if (!r.ok) throw new Error(`listUsers ${r.status}`);
  return r.json();
}

export interface UserDetail {
  user_id: string;
  name: string;
  email: string;
  phone: string;
  bookings: Booking[];
  sessions: SessionRow[];
}

export async function getUser(tenantId: string, userId: string): Promise<UserDetail> {
  const r = await fetch(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/users/${encodeURIComponent(userId)}`,
    { headers: headers() },
  );
  if (!r.ok) throw new Error(`getUser ${r.status}`);
  return r.json();
}

/* ─── Marketplace + installed agents ────────────────────────────── */

/**
 * What an agent can be set up with, from its skill.toml. AgentConfigForm
 * draws one control per field:
 *   number   a count, with its `unit` ("minutes", "people")
 *   money    an amount kept in minor units (paise), typed in rupees
 *   boolean  on or off
 *   hours    a week of opening times: {mon: [["11:00", "23:00"]], …}
 *   services [{name, duration_min}]
 *   stylists [{name, hours}] with `hours` shaped as above
 */
export type ConfigFieldType = "number" | "money" | "boolean" | "hours" | "services" | "stylists";

export interface ConfigField {
  type: ConfigFieldType;
  /** In the owner's words. */
  label: string;
  /** One line of help under the field. */
  hint?: string;
  /** What a number counts. */
  unit?: string;
  default?: unknown;
}

export type ConfigSchema = Record<string, ConfigField>;

export interface MarketplaceAgent {
  slug: string;
  /** Name and one line on what it does, in the owner's words. */
  display_name: string;
  description: string;
  vertical: string;
  tools: string[];
  default_config: Record<string, unknown>;
  /** What the owner can set it up with. */
  config_schema?: ConfigSchema;
  /** Bundle version the catalog would install (semver). */
  version?: string;
  /** false = coming-soon; install returns 409. Absent = installable. */
  available?: boolean;
}

export interface MarketplaceResponse {
  agents: MarketplaceAgent[];
}

export async function listMarketplace(vertical?: string): Promise<MarketplaceResponse> {
  const url = new URL(`${MARKETPLACE}/agents`, window.location.origin);
  if (vertical) url.searchParams.set("vertical", vertical);
  const r = await fetch(url.toString(), { headers: headers() });
  if (!r.ok) throw new Error(`listMarketplace ${r.status}`);
  return r.json();
}

export interface InstalledAgent {
  slug: string;
  /** Installed bundle version (from the `<slug>@<version>` dir name). */
  version?: string;
  enabled: boolean;
  config: Record<string, unknown>;
  installed_at: number;
  last_used_at: number | null;
  conversation_count: number;
}

export interface InstalledAgentsResponse {
  agents: InstalledAgent[];
}

export async function listInstalledAgents(tenantId: string): Promise<InstalledAgentsResponse> {
  const r = await fetch(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/agents`,
    { headers: headers() },
  );
  if (!r.ok) throw new Error(`listInstalledAgents ${r.status}`);
  return r.json();
}

export async function installAgent(
  tenantId: string,
  slug: string,
  config?: Record<string, unknown>,
): Promise<InstalledAgent> {
  const r = await fetch(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/agents/${encodeURIComponent(slug)}`,
    {
      method: "POST",
      headers: headers(),
      // Only send a body when the install carries config — keeps the
      // no-config common path a bare POST.
      body: config ? JSON.stringify({ config }) : undefined,
    },
  );
  if (!r.ok) {
    // Surface the backend detail (e.g. 409 "coming soon") verbatim so the
    // UI can show a real message instead of a silent no-op.
    let detail = "";
    try {
      detail = ((await r.json()) as { detail?: string }).detail ?? "";
    } catch {
      /* non-JSON body */
    }
    throw new Error(detail || `installAgent ${r.status}`);
  }
  return r.json();
}

export async function patchAgent(
  tenantId: string,
  slug: string,
  body: { enabled?: boolean; config?: Record<string, unknown> },
): Promise<InstalledAgent> {
  const r = await fetch(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/agents/${encodeURIComponent(slug)}`,
    { method: "PATCH", headers: headers(), body: JSON.stringify(body) },
  );
  if (!r.ok) throw new Error(`patchAgent ${r.status}: ${await r.text()}`);
  return r.json();
}

export async function uninstallAgent(tenantId: string, slug: string): Promise<void> {
  const r = await fetch(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/agents/${encodeURIComponent(slug)}`,
    { method: "DELETE", headers: headers() },
  );
  if (!r.ok && r.status !== 404) throw new Error(`uninstallAgent ${r.status}`);
}

/* ─── Business (location + address) ─────────────────────────────── */

export interface Business {
  name: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  category?: string | null;
  /** What the category makes it: restaurant, clinic, salon, gym or shop;
   *  empty when it says none of them. */
  kind?: string;
  phone?: string | null;
  website?: string | null;
  summary?: string | null;
  price_level?: string | null;
  /** Structured Google hours ({weekday_descriptions, periods, open_now}); the
   *  merchant edits contact/summary here, hours stay as seeded for now. */
  hours?: Record<string, unknown> | null;
  /** The week's opening hours as an owner edits them: day ("mon") to
   *  [[from, until]], times as "HH:MM". A closed day is left out. */
  open_hours?: Record<string, [string, string][]>;
  /** The time zone booking times are in ("Asia/Kolkata"). */
  tz?: string;
  /** Days the business is closed and takes no bookings ("2026-12-25"). */
  closed_dates?: string[];
  /** A day it is open but takes no more bookings from customers; "" when none. */
  paused_on?: string;
  /** Go-live gate — false until the merchant publishes; only published
   *  tenants appear in public map discovery. */
  published?: boolean;
  /** The Google account that claimed the tenant (identity, NOT ownership proof). */
  owner_email?: string | null;
  /** Where the claim stands. Customers see the page, and it can go on the
   *  map, only once this is "verified": unverified, pending (a code was sent
   *  to the contact address), review (waiting for the service to check the
   *  claim), verified, or declined. */
  verification?: "verified" | "review" | "pending" | "declined" | "unverified";
}

/** Merchant-editable business fields. lat/lng/address drive the map pin;
 *  the rest are the profile. Only sent keys are patched. */
export interface BusinessPatch {
  lat?: number;
  lng?: number;
  address?: string;
  name?: string;
  category?: string;
  phone?: string;
  website?: string;
  summary?: string;
  price_level?: string;
  hours?: Record<string, unknown>;
  open_hours?: Record<string, [string, string][]>;
  closed_dates?: string[];
  /** "" takes bookings again. */
  paused_on?: string;
}

/** The photos an owner has added to their page. */
export interface OwnPhotos {
  photos: { name: string; url: string }[];
  /** How many a page can hold. */
  max: number;
}

const photosPath = (tenantId: string, name = "") =>
  `${BASE}/tenants/${encodeURIComponent(tenantId)}/photos${name && `/${encodeURIComponent(name)}`}`;

export async function listOwnPhotos(tenantId: string): Promise<OwnPhotos> {
  const r = await fetch(photosPath(tenantId), { headers: headers() });
  if (!r.ok) return refused(r);
  return r.json();
}

export async function addOwnPhoto(tenantId: string, file: File): Promise<OwnPhotos> {
  const form = new FormData();
  form.append("file", file);
  // No Content-Type header: the browser sets the multipart boundary.
  const r = await fetch(photosPath(tenantId), { method: "POST", body: form });
  if (!r.ok) return refused(r);
  return r.json();
}

export async function removeOwnPhoto(tenantId: string, name: string): Promise<OwnPhotos> {
  const r = await fetch(photosPath(tenantId, name), { method: "DELETE", headers: headers() });
  if (!r.ok) return refused(r);
  return r.json();
}

/** Who can sign in to run a business. */
export interface People {
  /** The Google account that claimed it. */
  owner: string;
  /** The addresses the owner has added. */
  people: string[];
  /** Whether the one asking may change the list: the owner, or an operator. */
  can_change: boolean;
}

export async function getPeople(tenantId: string): Promise<People> {
  const r = await fetch(`${BASE}/tenants/${encodeURIComponent(tenantId)}/people`, { headers: headers() });
  if (!r.ok) return refused(r);
  return r.json();
}

export async function putPeople(tenantId: string, emails: string[]): Promise<People> {
  const r = await fetch(`${BASE}/tenants/${encodeURIComponent(tenantId)}/people`, {
    method: "PUT", headers: headers(), body: JSON.stringify({ emails }),
  });
  if (!r.ok) return refused(r);
  return r.json();
}

/** GET the tenant's business record. Falls back gracefully (the caller
 *  treats a 404 as "no business row yet" → empty location card). */
export async function getBusiness(tenantId: string): Promise<Business> {
  const r = await fetch(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/business`,
    { headers: headers() },
  );
  if (!r.ok) throw new Error(`getBusiness ${r.status}`);
  return r.json();
}

/** PATCH the editable business fields. Returns the updated business. */
export async function patchBusiness(
  tenantId: string,
  body: BusinessPatch,
): Promise<Business> {
  const r = await fetch(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/business`,
    { method: "PATCH", headers: headers(), body: JSON.stringify(body) },
  );
  if (!r.ok) return refused(r);
  return r.json();
}

/** Publish / unpublish the tenant (go live on the map). */
export async function setPublished(
  tenantId: string,
  published: boolean,
): Promise<{ published: boolean }> {
  const r = await fetch(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/publish`,
    { method: "PATCH", headers: headers(), body: JSON.stringify({ published }) },
  );
  if (!r.ok) throw new Error(`setPublished ${r.status}: ${await r.text()}`);
  return r.json();
}

export interface Faq {
  q: string;
  a: string;
}

/** GET the merchant's curated Q&A bank. */
export async function getFaqs(tenantId: string): Promise<Faq[]> {
  const r = await fetch(`${BASE}/tenants/${encodeURIComponent(tenantId)}/faqs`, {
    headers: headers(),
  });
  if (!r.ok) throw new Error(`getFaqs ${r.status}`);
  return (await r.json()).faqs ?? [];
}

/** Replace the whole Q&A bank. */
export async function putFaqs(tenantId: string, faqs: Faq[]): Promise<Faq[]> {
  const r = await fetch(`${BASE}/tenants/${encodeURIComponent(tenantId)}/faqs`, {
    method: "PUT",
    headers: headers(),
    body: JSON.stringify({ faqs }),
  });
  if (!r.ok) throw new Error(`putFaqs ${r.status}`);
  return (await r.json()).faqs ?? [];
}

/** GDPR erasure — purge one user's bookings + audit history from a tenant. */
export async function deleteUserData(
  tenantId: string,
  userId: string,
): Promise<{ bookings_removed: number; audit_events_removed: number }> {
  const r = await fetch(
    `${BASE}/tenants/${encodeURIComponent(tenantId)}/users/${encodeURIComponent(userId)}`,
    { method: "DELETE", headers: headers() },
  );
  if (!r.ok) throw new Error(`deleteUserData ${r.status}`);
  return r.json();
}

/* ─── Docs (menu upload — slice 8 backend, slice 6 merchant auth) ── */

export interface UploadedDoc {
  name: string;
  size: number;
  uploaded_at: number;
  chunks: number;
}

export async function uploadDoc(tenantId: string, file: File): Promise<UploadedDoc> {
  const form = new FormData();
  form.append("file", file);
  // No Content-Type header: the browser sets the multipart boundary.
  const r = await fetch(`${BASE}/tenants/${encodeURIComponent(tenantId)}/docs`, {
    method: "POST",
    body: form,
  });
  if (!r.ok) {
    let detail = "";
    try {
      detail = ((await r.json()) as { detail?: string }).detail ?? "";
    } catch {
      /* non-JSON body */
    }
    throw new Error(detail || `uploadDoc ${r.status}`);
  }
  return r.json();
}
