/**
 * Admin v2 mocks — same shape as lib/api/admin-v2.ts, served from a
 * deterministic in-memory store. Lets us land the UX before the MA
 * stream ships task #8.
 *
 * Determinism rules:
 *   - All timestamps are derived from MOCK_NOW (a fixed unix-seconds
 *     anchor) so the screenshots in PRs and the dev surface don't churn
 *     across reloads.
 *   - Random-ish picks use a small LCG seeded by record index, NOT
 *     Math.random — keeps the lint-purity rule happy and yields the
 *     same data set on every reload.
 *
 * Swap behavior: the query hooks in lib/queries/ call into here when
 * VITE_ADMIN_MOCK=1, or always if the live endpoint 404s. Either way
 * the component layer sees the same typed shape.
 */
import type {
  Booking,
  BookingsQuery,
  BookingsResponse,
  Business,
  ConfigSchema,
  InstalledAgent,
  InstalledAgentsResponse,
  MarketplaceAgent,
  MarketplaceResponse,
  NotificationEntry,
  NotificationsResponse,
  OverviewResponse,
  SessionRow,
  SessionsResponse,
  TranscriptEntry,
  TranscriptResponse,
  UserDetail,
  UserSummary,
  UsersResponse,
} from "./admin-v2";

import { SAMPLE_BUSINESSES } from "@/features/places/sample-businesses";
import { AGENTS } from "@/features/agents/registry";

const MOCK_NOW = 1_782_400_000; // June 25 2026 evening, matches the slice timeline
const HOUR = 3600;

/* ─── tiny seeded LCG ───────────────────────────────────────────── */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

/* ─── synthetic users ───────────────────────────────────────────── */
const USERS = [
  { user_id: "user-aanya", display: "Aanya" },
  { user_id: "user-rohan", display: "Rohan" },
  { user_id: "user-priya", display: "Priya" },
  { user_id: "user-kabir", display: "Kabir" },
  { user_id: "user-meera", display: "Meera" },
  { user_id: "user-arjun", display: "Arjun" },
  { user_id: "user-ishaan", display: "Ishaan" },
];

/* ─── synthetic bookings ────────────────────────────────────────── */
const BOOKING_STATUSES: Array<Booking["status"]> = ["confirmed", "confirmed", "confirmed", "pending", "failed", "cancelled"];

const BOOKINGS_STORE: Booking[] = (() => {
  const rng = lcg(42);
  const out: Booking[] = [];
  let bid = 1001;
  for (let i = 0; i < 24; i++) {
    const u = USERS[Math.floor(rng() * USERS.length)]!;
    const biz = SAMPLE_BUSINESSES[Math.floor(rng() * SAMPLE_BUSINESSES.length)]!;
    const status = BOOKING_STATUSES[Math.floor(rng() * BOOKING_STATUSES.length)]!;
    const ageHours = Math.floor(rng() * 96);
    const slotHourOffset = Math.floor(rng() * 96) - 24; // -24h to +72h from MOCK_NOW
    out.push({
      booking_id: `bkg_${bid++}`,
      user_id: u.user_id,
      business_id: biz.place_id,
      slot: new Date((MOCK_NOW + slotHourOffset * HOUR) * 1000).toISOString(),
      status,
      idempotency_key: `idem-${u.user_id}-${biz.place_id}-${i}`,
      created_at: MOCK_NOW - ageHours * HOUR,
    });
  }
  return out.sort((a, b) => b.created_at - a.created_at);
})();

/* ─── synthetic sessions ────────────────────────────────────────── */
const SESSIONS_STORE: SessionRow[] = (() => {
  const rng = lcg(7);
  const out: SessionRow[] = [];
  let sid = 5001;
  for (let i = 0; i < 28; i++) {
    const u = USERS[Math.floor(rng() * USERS.length)]!;
    const biz = SAMPLE_BUSINESSES[Math.floor(rng() * SAMPLE_BUSINESSES.length)]!;
    const ageHours = Math.floor(rng() * 120);
    const msgCount = 2 + Math.floor(rng() * 18);
    const started = MOCK_NOW - ageHours * HOUR;
    const lastAt = started + Math.floor(rng() * 1200);
    const status: SessionRow["status"] =
      ageHours < 1 ? "active" : ageHours < 12 ? "idle" : "closed";
    out.push({
      session_id: `sess_${sid++}`,
      user_id: u.user_id,
      business_id: rng() > 0.2 ? biz.place_id : null,
      message_count: msgCount,
      last_message_at: lastAt,
      started_at: started,
      status,
    });
  }
  return out.sort((a, b) => b.last_message_at - a.last_message_at);
})();

/* ─── canned transcripts (Phase-1 {role,text,ts} shape) ─────────── */
function bizNameOf(sess: SessionRow): string {
  return sess.business_id
    ? (SAMPLE_BUSINESSES.find((b) => b.place_id === sess.business_id)?.display_name ?? sess.business_id)
    : "our place";
}

function makeTranscript(sess: SessionRow): TranscriptEntry[] {
  const out: TranscriptEntry[] = [];
  const start = sess.started_at;
  const bizName = bizNameOf(sess);
  const slotIso = new Date((start + 4 * HOUR) * 1000).toISOString();
  out.push({ role: "user", text: `table for two at ${bizName} tonight at 8pm`, ts: start });
  out.push({ role: "system", text: `Looking up ${bizName}…`, ts: start + 1 });
  out.push({ role: "system", text: `Checking availability at ${bizName}…`, ts: start + 3 });
  out.push({
    role: "agent",
    text: `${bizName} has a table for two at 8pm tonight. Want me to confirm?`,
    ts: start + 6,
    action: { kind: "offer_slots", slots: [slotIso], business_name: bizName },
  });
  if (sess.message_count >= 8) {
    out.push({ role: "user", text: "yes book it", ts: start + 14 });
    out.push({
      role: "agent",
      text: `Done — your table at ${bizName} is held for 8pm.`,
      ts: start + 22,
      action: {
        kind: "booking_confirmed",
        business_name: bizName,
        slot: slotIso,
        booking_id: `bkg_${1000 + (sess.message_count % 50)}`,
      },
    });
  }
  return out;
}

/* ─── installed-agents store (mutable) ──────────────────────────── */
const INSTALLED: InstalledAgent[] = AGENTS.slice(0, 4).map((a, i) => ({
  slug: a.slug,
  enabled: true,
  config: {},
  installed_at: MOCK_NOW - (10 + i * 4) * HOUR * 24,
  last_used_at: MOCK_NOW - (1 + i * 3) * HOUR,
  conversation_count: 12 + i * 7,
}));

/** Per-slug config schemas mirroring the Phase-1 skill.toml contract:
 *  field → {type,label,default}. Exercises every field type the forms
 *  render (number / text / time-range / list-of-objects). */
const CONFIG_SCHEMAS: Record<string, ConfigSchema> = {
  reservations: {
    party_min: { type: "number", label: "Minimum party size", default: 1 },
    party_max: { type: "number", label: "Maximum party size", default: 8 },
    turn_minutes: { type: "number", label: "Table turn (minutes)", default: 90 },
    open_hours: { type: "time-range", label: "Opening hours" },
  },
  appointments: {
    services: {
      type: "list",
      label: "Services",
      item: [
        { key: "name", type: "text", label: "Service" },
        { key: "duration_min", type: "number", label: "Duration (min)" },
      ],
    },
    stylists: {
      type: "list",
      label: "Stylists",
      item: [{ key: "name", type: "text", label: "Name" }],
    },
    open_hours: { type: "time-range", label: "Opening hours" },
  },
  concierge: {
    greeting: { type: "text", label: "Custom greeting", default: "" },
  },
};

const MARKETPLACE_AGENTS: MarketplaceAgent[] = [
  // The 5 real agents from the registry — available:true, each carrying its
  // Phase-1 config_schema so the install/edit forms render real inputs.
  ...AGENTS.map((a): MarketplaceAgent => ({
    slug: a.slug,
    display_name: a.label,
    description: a.hint,
    vertical: a.verticals.join(","),
    tools: a.slug === "reservations" || a.slug === "appointments"
      ? ["check_availability", "create_booking", "cancel_booking"]
      : a.slug === "menu" ? ["fetch_menu"]
      : a.slug === "inventory" ? ["stock_query", "refill_request"]
      : a.slug === "membership" ? ["plans_query", "signup"]
      : ["lookup_hours", "lookup_address"],
    default_config: {
      confirm_before_mutation: true,
      max_steps: 1,
    },
    config_schema: CONFIG_SCHEMAS[a.slug],
    version: "1.0.0",
    available: true,
  })),
  // Coming-soon catalog entries (backend A1 flips these to available:true
  // in parallel). The UI must render them as disabled "Coming soon", never
  // a broken Install button that 409s. Keep the shape identical to live so
  // the swap is a no-op.
  {
    slug: "intake-clinic",
    display_name: "Clinic intake",
    description: "Collect patient details, triage symptoms, and pre-fill the visit form before an appointment.",
    vertical: "doctor",
    tools: ["collect_intake", "triage"],
    default_config: { confirm_before_mutation: true, max_steps: 1 },
    version: "0.9.0",
    available: false,
  },
  {
    slug: "review-responder",
    display_name: "Review responder",
    description: "Draft on-brand replies to Google reviews for the operator to approve and post.",
    vertical: "restaurant",
    tools: ["fetch_reviews", "draft_reply"],
    default_config: { tone: "warm", confirm_before_mutation: true, max_steps: 1 },
    version: "0.9.0",
    available: false,
  },
];

/* ─── delay helper to mimic network feel ────────────────────────── */
function delay<T>(value: T, ms = 250): Promise<T> {
  return new Promise((res) => setTimeout(() => res(value), ms));
}

/* ─── public mock API ───────────────────────────────────────────── */

export async function mockListBookings(_tid: string, q: BookingsQuery = {}): Promise<BookingsResponse> {
  let rows = BOOKINGS_STORE.slice();
  if (q.status) rows = rows.filter((b) => b.status === q.status);
  if (q.user_id) rows = rows.filter((b) => b.user_id === q.user_id);
  if (q.since !== undefined) rows = rows.filter((b) => b.created_at >= q.since!);
  const total = rows.length;
  if (q.limit !== undefined) rows = rows.slice(0, q.limit);
  return delay({ bookings: rows, total });
}

export async function mockListSessions(
  _tid: string,
  q: { user_id?: string; limit?: number } = {},
): Promise<SessionsResponse> {
  let rows = SESSIONS_STORE.slice();
  if (q.user_id) rows = rows.filter((s) => s.user_id === q.user_id);
  const total = rows.length;
  if (q.limit !== undefined) rows = rows.slice(0, q.limit);
  return delay({ sessions: rows, total });
}

export async function mockGetTranscript(_tid: string, sessionId: string): Promise<TranscriptResponse> {
  const sess = SESSIONS_STORE.find((s) => s.session_id === sessionId);
  if (!sess) return delay({ business: null, transcript: [] });
  return delay({ business: { name: bizNameOf(sess) }, transcript: makeTranscript(sess) });
}

export async function mockListUsers(_tid: string): Promise<UsersResponse> {
  const users: UserSummary[] = USERS.map((u) => {
    const userBookings = BOOKINGS_STORE.filter((b) => b.user_id === u.user_id);
    const userSessions = SESSIONS_STORE.filter((s) => s.user_id === u.user_id);
    return {
      user_id: u.user_id,
      first_seen: userSessions.length
        ? Math.min(...userSessions.map((s) => s.started_at))
        : MOCK_NOW,
      last_seen: userSessions.length
        ? Math.max(...userSessions.map((s) => s.last_message_at))
        : MOCK_NOW,
      sessions: userSessions.length,
      bookings: userBookings.length,
    };
  }).sort((a, b) => b.last_seen - a.last_seen);
  return delay({ users });
}

export async function mockGetUser(_tid: string, userId: string): Promise<UserDetail> {
  return delay({
    user_id: userId,
    bookings: BOOKINGS_STORE.filter((b) => b.user_id === userId),
    sessions: SESSIONS_STORE.filter((s) => s.user_id === userId),
  });
}

export async function mockListMarketplace(vertical?: string): Promise<MarketplaceResponse> {
  const agents = vertical
    ? MARKETPLACE_AGENTS.filter((a) => a.vertical.split(",").includes(vertical))
    : MARKETPLACE_AGENTS;
  return delay({ agents });
}

export async function mockListInstalledAgents(_tid: string): Promise<InstalledAgentsResponse> {
  return delay({ agents: INSTALLED.slice() });
}

export async function mockInstallAgent(
  _tid: string,
  slug: string,
  config?: Record<string, unknown>,
): Promise<InstalledAgent> {
  const market = MARKETPLACE_AGENTS.find((m) => m.slug === slug);
  // Mirror the backend 409 for coming-soon agents so the error path is
  // exercised even against mocks. The UI should never let this fire (it
  // disables the button) — this is the belt-and-suspenders guard.
  if (market && market.available === false) {
    return delay(undefined, 300).then(() => {
      throw new Error(`installAgent 409: agent "${slug}" is not yet available`);
    });
  }
  const existing = INSTALLED.find((a) => a.slug === slug);
  if (existing) {
    existing.enabled = true;
    if (config) existing.config = { ...existing.config, ...config };
    return delay(existing, 350);
  }
  const fresh: InstalledAgent = {
    slug,
    version: market?.version,
    enabled: true,
    config: { ...(market?.default_config ?? {}), ...(config ?? {}) },
    installed_at: MOCK_NOW,
    last_used_at: null,
    conversation_count: 0,
  };
  INSTALLED.push(fresh);
  return delay(fresh, 350);
}

export async function mockPatchAgent(
  _tid: string,
  slug: string,
  body: { enabled?: boolean; config?: Record<string, unknown> },
): Promise<InstalledAgent> {
  const existing = INSTALLED.find((a) => a.slug === slug);
  if (!existing) throw new Error(`mockPatchAgent: ${slug} not installed`);
  if (body.enabled !== undefined) existing.enabled = body.enabled;
  if (body.config) existing.config = { ...existing.config, ...body.config };
  return delay(existing, 200);
}

export async function mockUninstallAgent(_tid: string, slug: string): Promise<void> {
  const idx = INSTALLED.findIndex((a) => a.slug === slug);
  if (idx >= 0) INSTALLED.splice(idx, 1);
  return delay(undefined, 200);
}

/* ─── business (location) — mutable in-memory row ───────────────── */
const BUSINESS: Business = {
  name: SAMPLE_BUSINESSES[0]?.display_name ?? "Sample Business",
  address: "Colaba, Mumbai",
  lat: SAMPLE_BUSINESSES[0]?.lat ?? 18.9067,
  lng: SAMPLE_BUSINESSES[0]?.lng ?? 72.8147,
};

export async function mockGetBusiness(_tid: string): Promise<Business> {
  return delay({ ...BUSINESS });
}

export async function mockPatchBusiness(
  _tid: string,
  body: { lat?: number; lng?: number; address?: string },
): Promise<Business> {
  if (body.lat !== undefined) BUSINESS.lat = body.lat;
  if (body.lng !== undefined) BUSINESS.lng = body.lng;
  if (body.address !== undefined) BUSINESS.address = body.address;
  return delay({ ...BUSINESS }, 250);
}

/* ─── notifications derived from confirmed/cancelled bookings ───── */

const NOTIFICATIONS_STORE: NotificationEntry[] = BOOKINGS_STORE
  .filter((b) => b.status === "confirmed" || b.status === "cancelled")
  .slice(0, 8)
  .map((b, i) => {
    const kind = b.status === "confirmed" ? "booking_confirmed" as const : "booking_compensated" as const;
    return {
      id: `ntf_mock_${b.booking_id}`,
      ts: b.created_at,
      kind,
      title: kind === "booking_confirmed" ? "Booking confirmed" : "Booking cancelled (compensated)",
      body: `Booking ${b.booking_id} for ${new Date(b.slot).toLocaleString()} is ${b.status}.`,
      data: { booking_id: b.booking_id, business_name: b.business_id, slot: b.slot },
      read: i >= 3,
    };
  })
  .sort((a, b) => b.ts - a.ts);

export async function mockListNotifications(
  _tid: string,
  q: { limit?: number; unread?: boolean } = {},
): Promise<NotificationsResponse> {
  let rows = NOTIFICATIONS_STORE.slice();
  if (q.unread) rows = rows.filter((n) => !n.read);
  if (q.limit !== undefined) rows = rows.slice(0, q.limit);
  return delay({
    notifications: rows,
    unread_count: NOTIFICATIONS_STORE.filter((n) => !n.read).length,
  });
}

export async function mockMarkNotificationsRead(
  _tid: string,
  ids: string[],
): Promise<{ updated: number }> {
  let updated = 0;
  for (const n of NOTIFICATIONS_STORE) {
    if (ids.includes(n.id) && !n.read) {
      n.read = true;
      updated += 1;
    }
  }
  return delay({ updated }, 150);
}

/* ─── overview (Merchant Home) — dev-mock only ───────────────────────
 * Matches the live GET /overview contract (OverviewResponse) so the
 * VITE_ADMIN_LIVE=0 branch drives the same Merchant Home component. This
 * is NEVER reached in live mode — the live hook calls live.getOverview.
 * The synthetic guest names / businesses here are intentional dev fixtures
 * and only render behind the explicit dev flag. */
export async function mockOverview(_tid: string): Promise<OverviewResponse> {
  const displayOf = (uid: string) =>
    USERS.find((u) => u.user_id === uid)?.display ?? uid;

  // "Today" = bookings whose slot falls on the MOCK_NOW calendar day.
  const dayStart = Math.floor(MOCK_NOW / (24 * HOUR)) * 24 * HOUR;
  const dayEnd = dayStart + 24 * HOUR;
  const todays = BOOKINGS_STORE.filter((b) => {
    const t = Math.floor(new Date(b.slot).getTime() / 1000);
    return t >= dayStart && t < dayEnd;
  }).sort((a, b) => new Date(a.slot).getTime() - new Date(b.slot).getTime());

  const bookings: OverviewResponse["today"]["bookings"] = todays.map((b, i) => ({
    time: b.slot,
    user: displayOf(b.user_id),
    party: 2 + (i % 4),
    status: b.status,
  }));

  const upcoming = todays.find(
    (b) => new Date(b.slot).getTime() / 1000 >= MOCK_NOW && b.status !== "cancelled",
  );

  const agents: OverviewResponse["agents"] = INSTALLED.map((a) => {
    const market = MARKETPLACE_AGENTS.find((m) => m.slug === a.slug);
    return {
      slug: a.slug,
      display_name: market?.display_name ?? a.slug,
      chats_7d: a.conversation_count,
      enabled: a.enabled,
    };
  });

  const failed = BOOKINGS_STORE.filter((b) => b.status === "failed").slice(0, 2);
  const needs_attention: OverviewResponse["needs_attention"] = failed.map((b) => ({
    kind: "booking_failed" as const,
    detail: `Booking ${b.booking_id} for ${displayOf(b.user_id)} failed to notify.`,
    ts: Date.parse(b.slot) / 1000,
  }));

  const since7d = MOCK_NOW - 7 * 24 * HOUR;
  const totals: OverviewResponse["totals"] = {
    conversations_7d: SESSIONS_STORE.filter((s) => s.last_message_at >= since7d).length,
    bookings_7d: BOOKINGS_STORE.filter((b) => b.created_at >= since7d).length,
    users_7d: new Set(
      SESSIONS_STORE.filter((s) => s.last_message_at >= since7d).map((s) => s.user_id),
    ).size,
  };

  return delay({
    today: {
      bookings_count: bookings.length,
      next_booking: upcoming
        ? { time: upcoming.slot, party: 2 + (todays.indexOf(upcoming) % 4), name: displayOf(upcoming.user_id) }
        : null,
      bookings,
    },
    agents,
    needs_attention,
    totals,
  });
}
