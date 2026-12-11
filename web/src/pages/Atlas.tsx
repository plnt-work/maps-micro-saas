/**
 * Atlas — the consumer surface.
 *
 * Layout (FE-A3):
 *
 *   ┌──────────────────────────────────────────────────────────┐
 *   │ AppNav (brand, your bookings, for businesses)             │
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
 * A real business (the page tenant's own, or a picked pin's) fills the rail
 * with its page (features/page/BusinessPage): the sign, its buttons, its
 * sections. Book swaps the rail to the booking screen and Ask to the chat,
 * each with a way back. The older stack drawn above (header, agent strip,
 * chat) is what the ?demo=1 sample places still use; they have no page.
 *
 * On a phone (under 768px) the rail is a sheet over the lower part of the
 * map, and a page opened from the business's own link is the whole screen.
 *
 * Per-tenant storefront (FE-A3): the primary business + the agent set come
 * from `GET /v1/tenants/{tid}/storefront`, resolved via `useStorefront`. When
 * a tenant has a claimed business we render that as the single primary pin,
 * center on it, and drive the AgentStrip from its installed+enabled agents.
 * `SAMPLE_BUSINESSES` is kept ONLY as an explicit fallback (endpoint down, or
 * the tenant hasn't claimed a business) and is surfaced as such — never faked
 * as the tenant's real data.
 *
 * Discovery (the page tenant has no business): the map shows every published
 * tenant as a pin. Picking one makes that pin's tenant the active one: its
 * storefront fills the rail and the chat socket connects to it, so a booking
 * lands in that business's own ledger with its own slots and deposit.
 *
 * The WS connection lives at this level and follows the active tenant and
 * the selected business; the envelope on each send still names the business
 * and the agent for the turn.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";

import AppNav from "../components/AppNav";
import { Button } from "../components/ui/Button";
import MapSurface from "../features/places/MapSurface";
import MapSearch from "../features/places/MapSearch";
import BusinessHeader from "../features/places/BusinessHeader";
import BusinessDetails from "../features/places/BusinessDetails";
import EmptyState from "../features/places/EmptyState";
import SearchResultBanner from "../features/places/SearchResultBanner";
import AgentStrip from "../features/agents/AgentStrip";
import ChatPanel, { type ChatAction, type SearchMatch } from "../features/chat/ChatPanel";
import { getMe } from "../lib/api/onboard";
import { getIdentity } from "../lib/api/reservations";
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
import BookingScreen from "../features/page/BookingScreen";
import BusinessPage from "../features/page/BusinessPage";
import { lookFromUrl } from "../features/page/look";
import { cn } from "../lib/cn";
import { seen } from "../lib/api/storefront";
import { useStorefront } from "../lib/queries/storefront";
import { useAreaBusinesses } from "../lib/queries/discovery";
import { pathTenant, resolveTenant } from "../lib/tenant";

export default function Atlas() {
  // The tenant this page was opened for: ?tenant= > the path (a business's
  // own link) > VITE_DEFAULT_TENANT. Stable for the page's lifetime.
  const [pageTenantId] = useState<string>(() => resolveTenant());
  // The visitor came for one business (its link or ?tenant=), not for the map.
  const [askedForOne] = useState(
    () => new URLSearchParams(window.location.search).has("tenant") || pathTenant() !== null,
  );
  const pageStore = useStorefront(pageTenantId);

  // Storefront mode = the page's own tenant has claimed a business: the map
  // shows that one business and the rail is always open on it.
  const usingStorefront = !!pageStore.data?.business;
  // Fallback mode = we couldn't load a real business (error, still loading
  // with no data, or tenant hasn't claimed one). The seed is surfaced as an
  // explicit demo, not passed off as the tenant's data.
  const fallbackActive = !usingStorefront;

  // ─── identity ──────────────────────────────────────────────────────
  // `useState` with a lazy initializer is React's pure way to do
  // mount-time work; we don't write to refs during render or mutate
  // sessionStorage outside of it.
  // The chat user id comes from the server: it is derived from an httponly
  // cookie only this browser holds, which is what lets "Your bookings" trust
  // that a booking made under it belongs to this browser. Empty until loaded.
  const identityQ = useQuery({
    queryKey: ["guest-identity"],
    queryFn: getIdentity,
    staleTime: Infinity,
    retry: 1,
  });
  const userId = identityQ.data ?? "";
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

  // ─── discovery ─────────────────────────────────────────────────────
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

  // A picked pin is another tenant's business. That tenant's storefront
  // drives the rail and its id is the one the chat must connect to;
  // otherwise a booking lands in the page tenant's ledger, not the
  // business's.
  const pickedTenantId = useMemo<string | null>(() => {
    if (usingStorefront || demoMode || !selectedId) return null;
    return areaQ.data?.find((b) => b.place_id === selectedId)?.tenant_id ?? null;
  }, [usingStorefront, demoMode, selectedId, areaQ.data]);
  const pickedStore = useStorefront(pickedTenantId);

  // ─── active tenant (business profile, installed agents, chat) ───────
  // The picked pin's tenant in discovery, else the page's own.
  const tenantId = pickedTenantId ?? pageTenantId;
  const store = pickedTenantId ? pickedStore : pageStore;
  // True when the rail is driven by a real storefront, not the demo seed.
  const fromStorefront = usingStorefront || !!pickedTenantId;

  // The active tenant's real business, adapted to the app's Business shape.
  // Null when it hasn't claimed one or the endpoint is unavailable.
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
  // No socket until there is a business to talk to: the map with nothing
  // picked has no composer, and connecting would open a session on the page
  // tenant for nobody.
  const { status, items, error: chatError, send: rawSend, sendContact, sendBook } = useWsChat({
    tenantId, sessionId: chatSessionId, userId,
    enabled: !!userId && (usingStorefront || !!selectedId),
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
    const pin = businesses.find((b) => b.place_id === selectedId) || null;
    // Once the picked tenant's storefront has loaded, the rail shows its
    // full profile (photos, rating, hours) in place of the bare pin.
    return pin && pickedTenantId && storefrontBusiness ? storefrontBusiness : pin;
  }, [usingStorefront, storefrontBusiness, businesses, selectedId, pickedTenantId]);

  // Agents available for the current selection. A real storefront (the
  // page's own, or a picked pin's) → that tenant's installed agents; demo
  // seed → the vertical's registry agents (display-joined so the demo keeps
  // working).
  const agentOptions: AgentDef[] = useMemo(() => {
    if (!selected) return [];
    if (fromStorefront) return storefrontAgents;
    return agentsFor(selected.vertical);
  }, [selected, fromStorefront, storefrontAgents]);

  // Effective agent slug: the user's pick clamped to the available set;
  // first option (or the vertical default for the seed) otherwise. Derived;
  // `agentSelection` only holds intent.
  const agentSlug: AgentSlug | null = useMemo(() => {
    if (!selected || agentOptions.length === 0) return null;
    if (agentSelection && agentOptions.some((a) => a.slug === agentSelection)) {
      return agentSelection;
    }
    if (fromStorefront) return agentOptions[0].slug;
    const def = metaFor(selected.vertical).defaultAgent;
    return agentOptions.some((a) => a.slug === def) ? def : agentOptions[0].slug;
  }, [selected, agentOptions, agentSelection, fromStorefront]);

  const activeAgent: AgentDef | null = useMemo(() => {
    if (!agentSlug) return null;
    return agentOptions.find((a) => a.slug === agentSlug) || null;
  }, [agentOptions, agentSlug]);

  const onSelect = useCallback((id: string) => setSelectedId(id), []);

  // ─── the business page ─────────────────────────────────────────────
  // A real business opens on its page; Book swaps the rail to the booking
  // screen and Ask to the chat. A different business (or tenant) starts on
  // its page again, with the phone sheet back at its resting height.
  const page = fromStorefront ? (store.data?.page ?? null) : null;
  const pageBusiness = fromStorefront ? (store.data?.business ?? null) : null;
  const pageAgents = useMemo(() => store.data?.agents ?? [], [store.data]);
  const [look] = useState(() => lookFromUrl());
  const [railView, setRailView] = useState<"page" | "chat" | "book">("page");
  // What the customer tapped to get to the chat ("Ask").
  const [chatLabel, setChatLabel] = useState("");
  // The agent that takes this business's bookings, and the service whose row
  // was tapped to start one.
  const bookingAgent = useMemo(() => pageAgents.find((a) => a.books) ?? null, [pageAgents]);
  const [bookAbout, setBookAbout] = useState<string | undefined>(undefined);
  const [sheetTall, setSheetTall] = useState(false);
  const viewKey = `${tenantId}:${selectedId ?? ""}`;
  const [prevViewKey, setPrevViewKey] = useState(viewKey);
  if (viewKey !== prevViewKey) {
    setPrevViewKey(viewKey);
    setRailView("page");
    setSheetTall(false);
  }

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

  const openBooking = useCallback(
    (about?: string) => {
      if (!bookingAgent) return;
      setAgentSelection(bookingAgent.slug);
      setBookAbout(about);
      setRailView("book");
    },
    [bookingAgent],
  );
  // Open the chat, sending `question` first when the customer tapped
  // something that already says what they want. Questions go to the enquiry
  // agent when the business has one.
  const openAsk = useCallback(
    (question?: string) => {
      const slug = (pageAgents.find((a) => a.slug === "enquiry-generic")
        ?? pageAgents.find((a) => !a.books)
        ?? pageAgents[0])?.slug;
      if (!selected || !slug) return;
      setAgentSelection(slug);
      setChatLabel(page?.actions.find((a) => a.type === "ask")?.label ?? "");
      setRailView("chat");
      if (question) onSendRaw(`[biz:${selected.place_id} agent:${slug}] ${question}`);
    },
    [selected, page, pageAgents, onSendRaw],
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

  // Active storefront still resolving (the page's on first paint, a picked
  // pin's after) → show a loading rail rather than flashing the seed or the
  // bare pin and then swapping it out.
  const storefrontLoading = store.isLoading;
  // A picked pin whose storefront failed to load: say so in the rail.
  const pickedFailed = !!pickedTenantId && store.isError;
  // Page tenant loaded a storefront but hasn't claimed a business.
  const storefrontClaimedNothing = !pageStore.isLoading && !pageStore.isError && pageStore.data && !pageStore.data.business;

  // Google-Maps feel: in discovery mode the map is full-bleed until the user
  // picks a place — only then does the 420px chat rail slide in. A tenant
  // storefront is chat-first, so its rail is always shown.
  const showRail = usingStorefront || storefrontLoading || !!selected;
  const showingPage = !!selected && !!page && !!pageBusiness && !storefrontLoading && !pickedFailed;
  const showingChat = showingPage && railView === "chat" && !!activeAgent && !!agentSlug;
  const showingBook = showingPage && railView === "book" && !!bookingAgent;
  // On a phone the rail takes the whole screen for a page opened from its
  // own link, for booking and the chat, and when the customer pulled the
  // sheet up.
  const phoneFull = usingStorefront || sheetTall || showingChat || showingBook;

  // For the owner's stats: one view per business per browser session, however
  // often the customer comes back to the page within it.
  useEffect(() => {
    if (!showingPage) return;
    const key = `plnt_seen:${tenantId}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    seen(tenantId, "view");
  }, [showingPage, tenantId]);

  return (
    <div className="h-full flex flex-col bg-paper-100 overflow-hidden">
      {/* A phone that opened a business's own link gets the page alone: the
          name is the first thing on the screen, as on a shop front. */}
      <AppNav className={usingStorefront ? "max-md:hidden" : undefined}>
        <YourBookings email={customerEmail} />
      </AppNav>

      <div className={cn("relative flex-1 min-h-0 grid", showRail ? "md:grid-cols-[1fr_420px]" : "grid-cols-[1fr]")}>
        {/* ─── LEFT: map ─── */}
        <section className={cn("relative min-w-0 bg-[var(--color-map-land)] overflow-hidden", usingStorefront && "max-md:hidden")}>
          <MapSurface
            businesses={businesses}
            selectedId={selected?.place_id ?? selectedId}
            onSelect={onSelect}
            userLoc={userLoc}
            highlightedPlaceIds={highlightedPlaceIds}
            coveredBottom={showRail && !usingStorefront ? PHONE_SHEET : 0}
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
          {/* Only for a visitor who came for one business and did not get it;
              the plain map needs no explaining. */}
          {(askedForOne || demoMode) && fallbackActive && !pageStore.isLoading && (
            <FallbackNotice
              claimedNothing={!!storefrontClaimedNothing}
              error={pageStore.isError}
              notLive={!!pageStore.error?.message.endsWith(" 404")}
              demo={demoMode}
            />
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

        {/* ─── RIGHT: 420px rail — only when a place is picked (or storefront).
            On a phone: a sheet over the map. `h-[58%]` is PHONE_SHEET. ─── */}
        {showRail && (
        <aside
          className={cn(
            "flex flex-col min-h-0 bg-white md:border-l md:border-paper-500/60",
            "max-md:absolute max-md:inset-x-0 max-md:bottom-0 max-md:z-20 max-md:overflow-hidden max-md:transition-[height] max-md:duration-200",
            phoneFull
              ? "max-md:h-full"
              : "max-md:h-[58%] max-md:rounded-t-[22px] max-md:shadow-[0_-6px_24px_rgba(23,25,28,0.18)]",
          )}
        >
          {storefrontLoading ? (
            <RailLoading />
          ) : selected && pickedFailed ? (
            <>
              <BusinessHeader business={selected} />
              <RailError businessName={selected.display_name} onRetry={() => void store.refetch()} />
            </>
          ) : showingBook ? (
            <BookingScreen
              // A fresh form for each business and each service picked.
              key={`${viewKey}:${bookAbout ?? ""}`}
              tenantId={tenantId}
              business={pageBusiness!}
              page={page!}
              agent={bookingAgent!}
              about={bookAbout}
              status={status}
              items={items}
              error={chatError}
              email={customerEmail}
              onEmail={onIdentity}
              onBook={sendBook}
              onBack={() => setRailView("page")}
            />
          ) : showingPage && !showingChat ? (
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
              <BusinessPage
                business={pageBusiness!}
                page={page!}
                agents={pageAgents}
                onBook={openBooking}
                onAsk={openAsk}
                onTap={(kind) => seen(tenantId, kind)}
                look={look}
                // A picked pin can be put down again; a page opened from its
                // own link has nothing behind it to go back to.
                sheet={usingStorefront ? undefined : {
                  tall: sheetTall,
                  onToggle: () => setSheetTall((t) => !t),
                  onClose: () => setSelectedId(null),
                }}
              />
              {usingStorefront && customerEmail && (
                <div className="md:hidden border-t-8 border-bp-ground px-5 py-3">
                  <YourBookings email={customerEmail} />
                </div>
              )}
            </div>
          ) : selected && activeAgent && agentSlug ? (
            <>
              {showingChat ? (
                <ChatBar
                  name={selected.display_name}
                  label={chatLabel || activeAgent.label}
                  onBack={() => setRailView("page")}
                />
              ) : (
                <>
                  <BusinessHeader business={selected} />
                  <BusinessDetails business={selected} onAsk={askAboutBusiness} />
                  <AgentStrip
                    options={agentOptions}
                    active={agentSlug}
                    accent={metaFor(selected.vertical).color}
                    onPick={setAgentSelection}
                  />
                </>
              )}
              <ChatPanel
                business={selected}
                agent={activeAgent}
                status={status}
                items={items}
                thinking={thinking}
                action={action}
                tenantId={tenantId}
                faqQuestions={fromStorefront ? store.data?.faq_questions : undefined}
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

          {/* Connection and session controls belong to the chat, not the page. */}
          {!(showingPage && !showingChat) && !showingBook && (
            <SessionBar
              status={status}
              locStatus={locStatus}
              userLoc={userLoc}
              onNewSession={newSession}
              onRequestLocation={requestLocation}
            />
          )}
        </aside>
        )}
      </div>
    </div>
  );
}

/* ───────────────────────────── subviews ──────────────────────────── */

/** How much of the map a phone's sheet covers at rest. The rail's
 *  `max-md:h-[58%]` class is this number; the map uses it to keep a picked
 *  pin in the part still showing. */
const PHONE_SHEET = 0.58;

/** Top of the chat when it was opened from a business page: whose chat this
 *  is, which agent, and the way back to the page. */
function ChatBar({ name, label, onBack }: { name: string; label: string; onBack: () => void }) {
  return (
    <div className="flex h-14 shrink-0 items-center gap-1 border-b border-bp-line bg-white pl-1.5 pr-4 font-page text-bp-ink">
      <button
        type="button"
        onClick={onBack}
        aria-label={`Back to ${name}`}
        className="grid size-11 place-items-center rounded-full outline-none hover:bg-bp-ground focus-visible:ring-2 focus-visible:ring-bp-ink"
      >
        <ArrowLeft className="size-5" aria-hidden />
      </button>
      <div className="min-w-0">
        <div className="truncate text-[16px] leading-5 font-semibold [font-stretch:92%]">{name}</div>
        <div className="truncate text-[13px] leading-[18px] text-bp-ink-2">{label}</div>
      </div>
    </div>
  );
}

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

/** A picked business whose storefront did not load: say so and offer a retry
 *  (never the "no agents" state, which would blame the business). */
function RailError({ businessName, onRetry }: { businessName: string; onRetry: () => void }) {
  return (
    <div className="flex-1 min-h-0 flex flex-col items-center justify-center text-center p-6 gap-3" role="alert">
      <h3 className="text-base font-semibold text-ink-700">Could not load {businessName}</h3>
      <p className="text-sm text-ink-100 max-w-[280px]">
        Its page did not load, so you cannot chat or book yet.
      </p>
      <Button size="sm" variant="outline" onClick={onRetry}>Try again</Button>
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
  notLive,
  demo,
}: {
  claimedNothing: boolean;
  error: boolean;
  /** There is no such page for customers: it never existed, or its claim has
   *  not been approved yet. */
  notLive: boolean;
  demo: boolean;
}) {
  // Discovery pins are REAL published businesses now — only ?demo=1 shows the
  // local sample seed, and the copy must not confuse the two.
  const source = demo ? "sample places (demo mode)" : "the businesses on the map";
  const msg = claimedNothing
    ? `That business has no page yet. Here are ${source}.`
    : notLive
    ? `That page is not live yet. Here are ${source}.`
    : error
    ? `That page did not load. Here are ${source}.`
    : `Showing ${source}.`;
  return (
    <div className="absolute bottom-4 left-4 z-10 max-w-[320px] rounded-[10px] border border-bp-line bg-white px-3 py-2 font-page text-[13px] leading-[18px] text-bp-ink-2 shadow-md">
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
