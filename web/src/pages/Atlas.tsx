/**
 * Atlas — the consumer surface.
 *
 * Layout (FE-A3):
 *
 *   ┌──────────────────────────────────────────────────────────┐
 *   │ AppNav (global)                                           │
 *   ├────────────────────────────────────┬─────────────────────┤
 *   │                                    │ BusinessHeader      │
 *   │   <Map> from @vis.gl/react-google- │                     │
 *   │   maps fills the left column.      │ AgentStrip          │
 *   │                                    │                     │
 *   │   Floating MapSearch panel pinned  │ ChatPanel           │
 *   │   top-left (search + chips).       │  (scoped to biz     │
 *   │                                    │   + agent)          │
 *   │   AdvancedMarker per Business,     │                     │
 *   │   Pin colored by vertical.         │ SessionBar          │
 *   └────────────────────────────────────┴─────────────────────┘
 *
 * Right rail is fixed-width (420px); the map gets every remaining pixel.
 *
 * Per-tenant storefront (FE-A3): the primary business + the agent set come
 * from `GET /v1/tenants/{tid}/storefront`, resolved via `useStorefront`. When
 * a tenant has a claimed business we render that as the single primary pin,
 * center on it, and drive the AgentStrip from its installed+enabled agents.
 * `SAMPLE_BUSINESSES` is kept ONLY as an explicit fallback (endpoint down, or
 * the tenant hasn't claimed a business) and is surfaced as such — never faked
 * as the tenant's real data.
 *
 * One WS connection lives at this level so swapping the selected business
 * or agent doesn't tear down replies; the envelope on each send is what
 * tells the backend "this turn is about biz X, agent Y".
 */
import { useCallback, useEffect, useMemo, useState } from "react";

import AppNav from "../components/AppNav";
import MapSurface from "../features/places/MapSurface";
import MapSearch from "../features/places/MapSearch";
import BusinessHeader from "../features/places/BusinessHeader";
import BusinessDetails from "../features/places/BusinessDetails";
import EmptyState from "../features/places/EmptyState";
import SearchResultBanner from "../features/places/SearchResultBanner";
import AgentStrip from "../features/agents/AgentStrip";
import ChatPanel, { type ChatAction, type SearchMatch } from "../features/chat/ChatPanel";
import { getMe } from "../lib/api/onboard";
import SessionBar, { type LocStatus } from "../features/chat/SessionBar";
import YourBookings from "../features/chat/YourBookings";
import { useWsChat, type TimelineItem } from "../features/chat/useWsChat";

import { SAMPLE_BUSINESSES } from "../features/places/sample-businesses";
import type { Business, Vertical } from "../features/places/types";
import { metaFor } from "../features/places/verticals";
import { businessFromStorefront, businessFromArea } from "../features/places/storefront-adapter";
import {
  agentDisplayFor,
  agentsFor,
  type AgentDef,
  type AgentSlug,
} from "../features/agents/registry";
import { useStorefront } from "../lib/queries/storefront";
import { useAreaBusinesses } from "../lib/queries/discovery";
import { resolveTenant } from "../lib/tenant";

export default function Atlas() {
  // ?tenant= > subdomain > VITE_DEFAULT_TENANT. Stable for the page's
  // lifetime (query/hostname don't change under the router here).
  const [tenantId] = useState<string>(() => resolveTenant());

  // ─── storefront (per-tenant business + installed agents) ─────────────
  const store = useStorefront(tenantId);

  // The tenant's real business, adapted to the app's Business shape. Null
  // when the tenant hasn't claimed one or the endpoint is unavailable.
  const storefrontBusiness = useMemo<Business | null>(() => {
    const b = store.data?.business;
    if (!b) return null;
    return businessFromStorefront(b, tenantId);
  }, [store.data, tenantId]);

  // Installed+enabled agents, display-joined against the local registry.
  const storefrontAgents = useMemo<AgentDef[]>(() => {
    const agents = store.data?.agents ?? [];
    return agents.map((a) => ({
      ...agentDisplayFor(a.slug, a.display_name),
      // Merchant's guest-checkout policy (default allowed) → drives IdentityGate.
      allowGuest: a.allow_guest !== false,
    }));
  }, [store.data]);

  const usingStorefront = !!storefrontBusiness;
  // Fallback mode = we couldn't load a real business (error, still loading
  // with no data, or tenant hasn't claimed one). The seed is surfaced as an
  // explicit demo, not passed off as the tenant's data.
  const fallbackActive = !usingStorefront;

  // ─── identity ──────────────────────────────────────────────────────
  // `useState` with a lazy initializer is React's pure way to do
  // mount-time work; we don't write to refs during render or mutate
  // sessionStorage outside of it.
  const [userId] = useState<string>(() => readOrCreateId("atlas_user_id"));
  const [sessionId, setSessionId] = useState<string>(() =>
    readOrCreateId("atlas_session_id"),
  );

  // ─── selection ─────────────────────────────────────────────────────
  // Selection lives near the top so callbacks declared below can clear it
  // without forward-referencing the setter.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [agentSelection, setAgentSelection] = useState<AgentSlug | null>(null);

  const newSession = useCallback(() => {
    const fresh = freshId();
    sessionStorage.setItem("atlas_session_id", fresh);
    setSessionId(fresh);
    setSelectedId(null);
  }, []);

  // ─── ws ────────────────────────────────────────────────────────────
  // Each business gets its OWN conversation: the workflow + timeline are keyed
  // by (tenant, user, session) and we fold the selected business into the
  // session. Switching business → a fresh chat; returning → the old one
  // resumes (same workflow replays). "+ new" rotates the base for all.
  const chatSessionId = useMemo(() => {
    if (!selectedId) return sessionId;
    const slug = selectedId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 48);
    return `${sessionId}~${slug}`;
  }, [sessionId, selectedId]);
  const { status, items, send: rawSend, sendContact } = useWsChat({
    tenantId, sessionId: chatSessionId, userId,
  });

  // Customer email for booking confirmations/reminders. Persisted per browser
  // once captured (Google sign-in or guest). Re-sent to each new session so
  // the workflow's set_contact signal fires.
  const [customerEmail, setCustomerEmail] = useState<string | null>(
    () => sessionStorage.getItem("atlas_customer_email"),
  );
  // A slot the customer picked but that's waiting on their email before it
  // can confirm. Drives the inline IdentityGate.
  const [slotAwaitingIdentity, setSlotAwaitingIdentity] = useState<string | null>(null);

  // ─── geolocation ───────────────────────────────────────────────────
  const [userLoc, setUserLoc] = useState<{ lat: number; lng: number } | null>(null);
  const [locStatus, setLocStatus] = useState<LocStatus>("idle");

  const requestLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setLocStatus("denied");
      return;
    }
    setLocStatus("asking");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserLoc({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocStatus("granted");
      },
      () => setLocStatus("denied"),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 5 * 60 * 1000 },
    );
  }, []);

  // Mount-once geolocation request. We call the browser API directly inside
  // the effect (no setState in the sync body) so the
  // react-hooks/set-state-in-effect rule stays satisfied — only the async
  // permission callbacks touch React state.
  useEffect(() => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserLoc({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocStatus("granted");
      },
      () => setLocStatus("denied"),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 5 * 60 * 1000 },
    );
  }, []);

  // ─── filters (fallback/seed only) ────────────────────────────────────
  const [query, setQuery] = useState("");
  const [verticalFilter, setVerticalFilter] = useState<Vertical | null>(null);

  // Discovery mode = no single-tenant storefront → the map shows every
  // published business from /v1/places/area. `?demo=1` swaps in the local
  // seed for pitch screenshots. Real area pins never mix with the seed.
  const demoMode = useMemo(
    () => new URLSearchParams(window.location.search).get("demo") === "1",
    [],
  );
  const areaQ = useAreaBusinesses(!usingStorefront && !demoMode);
  const areaBusinesses = useMemo<Business[]>(
    () => (areaQ.data ?? []).map(businessFromArea),
    [areaQ.data],
  );

  // Map dataset. Real storefront → the tenant's single business (skip the
  // pin when it has no coords). Discovery → real published pins (or the seed
  // under ?demo=1), filtered by the MapSearch chips/query.
  const businesses = useMemo<Business[]>(() => {
    if (usingStorefront) {
      return storefrontBusiness && !storefrontBusiness.noLocation
        ? [storefrontBusiness]
        : [];
    }
    const source = demoMode ? SAMPLE_BUSINESSES : areaBusinesses;
    const q = query.trim().toLowerCase();
    return source.filter((b) => {
      if (verticalFilter && b.vertical !== verticalFilter) return false;
      if (q && !b.display_name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [usingStorefront, storefrontBusiness, demoMode, areaBusinesses, query, verticalFilter]);

  // Effective selection: in storefront mode the rail always opens on the
  // tenant's real business (derived, no click needed — even when it's
  // locationless and thus has no map pin); otherwise the user's map pick
  // clamped to the filtered seed.
  const selected: Business | null = useMemo(() => {
    if (usingStorefront) return storefrontBusiness;
    if (!selectedId) return null;
    return businesses.find((b) => b.place_id === selectedId) || null;
  }, [usingStorefront, storefrontBusiness, businesses, selectedId]);

  // Agents available for the current selection. Storefront mode → the
  // tenant's installed agents; fallback seed → the vertical's registry
  // agents (display-joined so the demo keeps working).
  const agentOptions: AgentDef[] = useMemo(() => {
    if (!selected) return [];
    if (usingStorefront) return storefrontAgents;
    return agentsFor(selected.vertical);
  }, [selected, usingStorefront, storefrontAgents]);

  // Effective agent slug: the user's pick clamped to the available set;
  // first option (or the vertical default for the seed) otherwise. Derived;
  // `agentSelection` only holds intent.
  const agentSlug: AgentSlug | null = useMemo(() => {
    if (!selected || agentOptions.length === 0) return null;
    if (agentSelection && agentOptions.some((a) => a.slug === agentSelection)) {
      return agentSelection;
    }
    if (usingStorefront) return agentOptions[0].slug;
    const def = metaFor(selected.vertical).defaultAgent;
    return agentOptions.some((a) => a.slug === def) ? def : agentOptions[0].slug;
  }, [selected, agentOptions, agentSelection, usingStorefront]);

  const activeAgent: AgentDef | null = useMemo(() => {
    if (!agentSlug) return null;
    return agentOptions.find((a) => a.slug === agentSlug) || null;
  }, [agentOptions, agentSlug]);

  const onSelect = useCallback((id: string) => setSelectedId(id), []);

  // ─── inline action (booking flow) derived from replies ─────────────
  const action = useMemo(() => deriveAction(items), [items]);

  // Thinking: between the last user turn and the next say/system reply.
  const thinking = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.kind === "reply") {
        if (it.reply.role === "say" || it.reply.role === "system") return false;
      } else if (it.kind === "user") {
        return true;
      }
    }
    return false;
  }, [items]);

  const onSendRaw = useCallback(
    (text: string) => {
      const decorated = userLoc
        ? `${text} [@${userLoc.lat.toFixed(5)},${userLoc.lng.toFixed(5)}]`
        : text;
      return rawSend(decorated);
    },
    [rawSend, userLoc],
  );

  // ─── optimistic booking-slot state ────────────────────────────────
  // The MA stream takes ~10s to return a booking_confirmed, so the chip
  // looks dead in the meantime. We capture the items.length at pick-time;
  // the derived `pendingBookingSlot` clears itself once any booking_*
  // reply lands beyond that mark. Pure derivation — no effect-based
  // state syncing, which the project's react-hooks lint forbids.
  const [pendingPick, setPendingPick] = useState<{ slot: string; markItemsLen: number } | null>(null);

  const pendingBookingSlot = useMemo(() => {
    if (!pendingPick) return null;
    for (let i = pendingPick.markItemsLen; i < items.length; i++) {
      const it = items[i];
      if (it.kind !== "reply") continue;
      const r = it.reply;
      if (r.role !== "say") continue;
      const a = (r.content as { action?: unknown }).action as Record<string, unknown> | null;
      if (!a) continue;
      const kind = String(a.kind || "");
      if (kind === "booking_confirmed" || kind === "booking_failed") return null;
    }
    return pendingPick.slot;
  }, [items, pendingPick]);

  // Send the actual confirm turn for a slot (identity already handled).
  const confirmSlot = useCallback(
    (slot: string) => {
      if (!selected || !agentSlug) return;
      setPendingPick({ slot, markItemsLen: items.length });
      onSendRaw(`[biz:${selected.place_id} agent:${agentSlug}] yes book ${slot}`);
    },
    [selected, agentSlug, items.length, onSendRaw],
  );

  // Tapping a slot gates on the customer's email — captured once, then every
  // future booking this session confirms straight through.
  const pickSlot = (slot: string) => {
    if (!selected || !agentSlug) return;
    if (customerEmail) {
      confirmSlot(slot);
    } else {
      setSlotAwaitingIdentity(slot);
    }
  };

  // Identity captured (Google or guest) → persist, attach to the booking, and
  // confirm the slot that was waiting on it.
  const onIdentity = useCallback(
    (email: string) => {
      setCustomerEmail(email);
      sessionStorage.setItem("atlas_customer_email", email);
      sendContact(email);
      const slot = slotAwaitingIdentity;
      setSlotAwaitingIdentity(null);
      if (slot) confirmSlot(slot);
    },
    [sendContact, slotAwaitingIdentity, confirmSlot],
  );

  // Pick up a Google sign-in (returning from OAuth): if a session email is
  // present and we don't have one yet, adopt it as the customer identity.
  useEffect(() => {
    if (customerEmail) return;
    let cancelled = false;
    getMe()
      .then((me) => {
        if (!cancelled && me?.email) {
          setCustomerEmail(me.email);
          sessionStorage.setItem("atlas_customer_email", me.email);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [customerEmail]);

  // Re-attach the email to the workflow whenever the socket (re)connects —
  // set_contact is idempotent and a fresh session needs it re-sent.
  useEffect(() => {
    if (status === "connected" && customerEmail) sendContact(customerEmail);
  }, [status, customerEmail, sendContact]);

  // Tappable menu / service / class chips dispatch a real chat message
  // through the same envelope so the MA stream gets `[biz: agent:]` scoped
  // context. Keeps the no-vibe-code rule: nothing decorative, every chip
  // sends a real turn.
  const askAboutBusiness = useCallback(
    (text: string) => {
      if (!selected || !agentSlug) return;
      onSendRaw(`[biz:${selected.place_id} agent:${agentSlug}] ${text}`);
    },
    [selected, agentSlug, onSendRaw],
  );

  // ─── search-result banner dismissal ───────────────────────────────
  // Signature = sorted place_ids; when the agent emits a new set we
  // reset and show again. Dismissing zeroes the MapSearch query too,
  // per W1 spec.
  const [dismissedBannerSig, setDismissedBannerSig] = useState<string | null>(null);
  const searchAction = action?.kind === "search_results" ? action : null;
  const bannerSig = searchAction ? searchAction.place_ids.slice().sort().join(",") : null;
  const showBanner =
    !usingStorefront && !selectedId && !!searchAction && bannerSig !== dismissedBannerSig;
  const highlightedPlaceIds = useMemo(
    () => (showBanner && searchAction ? new Set(searchAction.place_ids) : undefined),
    [showBanner, searchAction],
  );
  const bannerMatches: SearchMatch[] = useMemo(() => {
    if (!searchAction) return [];
    if (searchAction.matches && searchAction.matches.length > 0) return searchAction.matches;
    // Fallback: hydrate display_name from the local seed if the MA stream
    // only sent place_ids. Anything unmatched gets the bare id as label.
    return searchAction.place_ids.map((pid) => {
      const b = SAMPLE_BUSINESSES.find((x) => x.place_id === pid);
      return {
        place_id: pid,
        display_name: b?.display_name || pid,
        vertical: b?.vertical || "",
      };
    });
  }, [searchAction]);

  const dismissBanner = useCallback(() => {
    setDismissedBannerSig(bannerSig);
    setQuery("");
  }, [bannerSig]);

  // Storefront still resolving on first paint → show a loading rail rather
  // than flashing the seed and then swapping it out.
  const storefrontLoading = store.isLoading;
  // Tenant loaded a storefront but hasn't claimed a business.
  const storefrontClaimedNothing = !storefrontLoading && !store.isError && store.data && !store.data.business;

  // Google-Maps feel: in discovery mode the map is full-bleed until the user
  // picks a place — only then does the 420px chat rail slide in. A tenant
  // storefront is chat-first, so its rail is always shown.
  const showRail = usingStorefront || storefrontLoading || !!selected;

  return (
    <div className="h-full flex flex-col bg-paper-100 overflow-hidden">
      <AppNav active="atlas">
        <YourBookings email={customerEmail} />
        <span className="text-[12px] text-ink-200 truncate max-w-[160px]" title={tenantId}>{tenantId}</span>
      </AppNav>

      <div className={`flex-1 min-h-0 grid ${showRail ? "grid-cols-[1fr_420px]" : "grid-cols-[1fr]"}`}>
        {/* ─── LEFT: map ─── */}
        <section className="relative min-w-0 bg-[var(--color-map-land)] overflow-hidden">
          <MapSurface
            businesses={businesses}
            selectedId={selected?.place_id ?? selectedId}
            onSelect={onSelect}
            userLoc={userLoc}
            highlightedPlaceIds={highlightedPlaceIds}
          />
          {/* Search/filter chips only make sense against the multi-business
              seed; a single-business storefront has nothing to filter. When the
              rail is collapsed (nothing picked) the search goes prominent,
              Google-Maps style. */}
          {!usingStorefront && (
            <MapSearch
              query={query}
              onQueryChange={setQuery}
              vertical={verticalFilter}
              onVerticalChange={setVerticalFilter}
              resultCount={businesses.length}
              prominent={!showRail}
            />
          )}
          {fallbackActive && !storefrontLoading && (
            <FallbackNotice claimedNothing={!!storefrontClaimedNothing} error={store.isError} demo={demoMode} />
          )}
          {showBanner && searchAction && (
            <SearchResultBanner
              note={searchAction.note}
              matches={bannerMatches}
              onPick={setSelectedId}
              onDismiss={dismissBanner}
            />
          )}
        </section>

        {/* ─── RIGHT: 420px rail — only when a place is picked (or storefront) ─── */}
        {showRail && (
        <aside className="flex flex-col min-h-0 bg-white border-l border-paper-500/60">
          {storefrontLoading ? (
            <RailLoading />
          ) : selected && activeAgent && agentSlug ? (
            <>
              <BusinessHeader business={selected} />
              <BusinessDetails business={selected} onAsk={askAboutBusiness} />
              <AgentStrip
                options={agentOptions}
                active={agentSlug}
                accent={metaFor(selected.vertical).color}
                onPick={setAgentSelection}
              />
              <ChatPanel
                business={selected}
                agent={activeAgent}
                status={status}
                items={items}
                thinking={thinking}
                action={action}
                tenantId={tenantId}
                faqQuestions={usingStorefront ? store.data?.faq_questions : undefined}
                pendingBookingSlot={pendingBookingSlot}
                identityForSlot={slotAwaitingIdentity}
                onIdentity={onIdentity}
                onCancelIdentity={() => setSlotAwaitingIdentity(null)}
                onSendRaw={onSendRaw}
                onPickSlot={pickSlot}
                onPickSearchResult={setSelectedId}
              />
            </>
          ) : selected && agentOptions.length === 0 ? (
            <>
              <BusinessHeader business={selected} />
              <NoAgentsState businessName={selected.display_name} />
            </>
          ) : (
            <EmptyState />
          )}

          <SessionBar
            tenantId={tenantId}
            status={status}
            locStatus={locStatus}
            userLoc={userLoc}
            onNewSession={newSession}
            onRequestLocation={requestLocation}
          />
        </aside>
        )}
      </div>
    </div>
  );
}

/* ───────────────────────────── subviews ──────────────────────────── */

/** Rail skeleton while the storefront request is in flight. */
function RailLoading() {
  return (
    <div className="flex-1 min-h-0 p-4 space-y-3" aria-busy>
      <div className="h-32 rounded-lg bg-paper-200 animate-pulse-soft" />
      <div className="h-5 w-2/3 rounded bg-paper-200 animate-pulse-soft" />
      <div className="h-3.5 w-1/2 rounded bg-paper-200 animate-pulse-soft" />
      <div className="flex gap-2 pt-1">
        <div className="h-7 w-20 rounded-full bg-paper-200 animate-pulse-soft" />
        <div className="h-7 w-24 rounded-full bg-paper-200 animate-pulse-soft" />
      </div>
    </div>
  );
}

/** Clean empty state when the tenant's business has zero installed agents. */
function NoAgentsState({ businessName }: { businessName: string }) {
  return (
    <div className="flex-1 min-h-0 flex flex-col items-center justify-center text-center p-6 gap-2">
      <h3 className="text-base font-semibold text-ink-700">No agents yet</h3>
      <p className="text-sm text-ink-100 max-w-[280px]">
        {businessName} hasn&apos;t set up any agents yet. Once they install one
        from the console, it&apos;ll show up here to chat with.
      </p>
    </div>
  );
}

/** Small floating notice over the map when we're showing the demo seed
 *  because the tenant's real storefront isn't available. Never dressed up
 *  as the tenant's own data. */
function FallbackNotice({
  claimedNothing,
  error,
  demo,
}: {
  claimedNothing: boolean;
  error: boolean;
  demo: boolean;
}) {
  // Discovery pins are REAL published businesses now — only ?demo=1 shows the
  // local sample seed, and the copy must not confuse the two.
  const source = demo ? "sample places (demo mode)" : "verified businesses nearby";
  const msg = claimedNothing
    ? `This tenant hasn't claimed a business yet — showing ${source}.`
    : error
    ? `Couldn't load this tenant's storefront — showing ${source}.`
    : `Showing ${source}.`;
  return (
    <div className="absolute bottom-4 left-4 z-10 max-w-[320px] rounded-lg border border-paper-500 bg-white/90 px-3 py-2 text-[12px] text-ink-200 shadow-md backdrop-blur">
      {msg}
    </div>
  );
}

/* ───────────────────────────── helpers ───────────────────────────── */

function freshId(): string {
  // crypto.randomUUID is pure under React's rules; Math.random isn't.
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `web-${crypto.randomUUID().slice(0, 8)}`;
  }
  // Fallback for ancient environments — still pure across renders because
  // we only call this in event handlers, not in render bodies.
  const arr = new Uint8Array(4);
  crypto.getRandomValues(arr);
  return `web-${Array.from(arr).map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function readOrCreateId(key: string): string {
  const existing = sessionStorage.getItem(key) || localStorage.getItem(key);
  if (existing) return existing;
  const fresh = freshId();
  sessionStorage.setItem(key, fresh);
  return fresh;
}

function deriveAction(items: TimelineItem[]): ChatAction {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind !== "reply") continue;
    const r = it.reply;
    if (r.role !== "say") continue;
    const a = (r.content as { action?: unknown }).action as Record<string, unknown> | null;
    if (!a) continue;
    const kind = String(a.kind || "");
    if (kind === "offer_slots") {
      return {
        kind,
        slots: Array.isArray(a.slots) ? (a.slots as unknown[]).map(String) : [],
        business_name: a.business_name ? String(a.business_name) : undefined,
      };
    }
    if (kind === "booking_confirmed") {
      return {
        kind,
        business_name: String(a.business_name || ""),
        slot: String(a.slot || ""),
        booking_id: String(a.booking_id || ""),
      };
    }
    if (kind === "booking_failed") {
      return { kind, reason: String(a.reason || "unknown error") };
    }
    if (kind === "search_results") {
      const place_ids = Array.isArray(a.place_ids) ? (a.place_ids as unknown[]).map(String) : [];
      const rawMatches = Array.isArray(a.matches) ? (a.matches as unknown[]) : [];
      const matches: SearchMatch[] = rawMatches
        .map((m) => {
          const o = (m || {}) as Record<string, unknown>;
          return {
            place_id: String(o.place_id || ""),
            display_name: String(o.display_name || ""),
            vertical: String(o.vertical || ""),
          };
        })
        .filter((m) => m.place_id);
      return {
        kind,
        note: a.note ? String(a.note) : undefined,
        place_ids,
        matches: matches.length > 0 ? matches : undefined,
      };
    }
    if (kind === "collect_deposit") {
      return {
        kind,
        booking_id: String(a.booking_id || ""),
        business_name: String(a.business_name || ""),
        slot: String(a.slot || ""),
        client_secret: String(a.client_secret || ""),
        publishable_key: String(a.publishable_key || ""),
        amount_cents: Number(a.amount_cents || 0),
        currency: String(a.currency || ""),
      };
    }
  }
  return null;
}
