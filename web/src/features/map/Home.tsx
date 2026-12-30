/**
 * The map: every shop near you (design boards 1 and 2, "plnt, clean design").
 *
 * Glass floats over a live map: the search bar (it grows into the search
 * panel), the Your bookings button, the chips, the locate button and the
 * sheet. The sheet lists the shops near you, the ones free soonest first, and
 * turns into a tapped shop's card, and the card grows into the shop's whole
 * page (/:slug) without leaving the map. On a phone it is a bottom sheet you
 * can drag; on a laptop it is a panel at the left.
 *
 * The routes under it draw over all of it: Your bookings opens here.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Outlet, useLocation, useNavigate, useParams } from "react-router-dom";

import { LogoMark } from "@/components/Logo";
import type { AreaBusiness } from "@/lib/api/discovery";
import { useAreaBusinesses } from "@/lib/queries/discovery";
import { useStorefront } from "@/lib/queries/storefront";
import { isOpenNow, openParts } from "@/features/page/hours";
import { say, useLang, type Lang, type Word } from "@/features/page/lang";
import { located } from "@/features/page/rules";
import { LangPick, ShopSheet } from "@/features/page/ShopPage";

import LiveMap, { type Cover, type MapPin } from "./LiveMap";
import Account from "./Account";
import PlaceCard from "./PlaceCard";
import { DotButton, Ico } from "./icons";
import { IN_APP, project, useBack, useSpeech, useSpeed, useToast, useViewH, useWide } from "./hooks";
import {
  KIND_CHIPS, areaOf, farWords, firstFree, kindWords, lookOf, metres, noteRecent, pinFree,
  recentPlaces, rowFree, savedPlaces, type PlaceRef, type Spot,
} from "./look";

type Detent = "peek" | "half" | "full";

/** The chips that are not a kind. */
const FREE: Word = "chipFree";
const OPEN: Word = "chipOpen";

/** What the search panel offers before anything is typed: a kind and a
 *  chip, for each kind the map has. */
const TRIES: { word: Word; kind: Word; chip: Word }[] = [
  { word: "tryDoctor", kind: "chipClinics", chip: FREE },
  { word: "tryHair", kind: "chipSalons", chip: FREE },
  { word: "tryTable", kind: "chipFood", chip: FREE },
  { word: "tryOpen", kind: "chipShops", chip: OPEN },
];

/** How much map a shop's page leaves in view above it, on a phone. */
const PAGE_MAP = 196;

export default function Home() {
  const lang = useLang();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const back = useBack();
  // A shop's page: /sanjeevani, and /sanjeevani/book with the booking sheet over it.
  const { slug } = useParams();
  const booking = !!slug && pathname.endsWith("/book");
  const store = useStorefront(slug ?? null);
  const wide = useWide();
  const viewH = useViewH();
  const [toast, showToast] = useToast();

  const area = useAreaBusinesses(true);
  const shops = useMemo(() => area.data ?? [], [area.data]);

  const [sel, setSel] = useState<string | null>(null);
  const [on, setOn] = useState<Set<Word>>(new Set());
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [me, setMe] = useState<Spot | null>(null);
  const [goTo, setGoTo] = useState<Spot | null>(null);
  const [detent, setDetent] = useState<Detent>("half");
  const [drag, setDrag] = useState<number | null>(null);
  const [cardH, setCardH] = useState(400);
  const [account, setAccount] = useState(false);

  const picked = slug ? null : shops.find((b) => b.tenant_id === sel) ?? null;
  const onPhonePage = !!slug && !wide;

  // Where the phone is, when it has already said it may tell us.
  const locate = useCallback((pan: boolean) => {
    navigator.geolocation?.getCurrentPosition(
      (pos) => {
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setMe(p);
        if (pan) setGoTo(p);
      },
      () => {},
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 },
    );
  }, []);
  useEffect(() => {
    navigator.permissions?.query({ name: "geolocation" as PermissionName })
      .then((s) => { if (s.state === "granted") locate(false); })
      .catch(() => {});
  }, [locate]);

  const now = new Date();
  const kinds = useMemo(() => KIND_CHIPS.filter((k) => shops.some((b) => lookOf(b.kind, b.category).chip === k)), [shops]);
  const chips: Word[] = [FREE, OPEN, ...(kinds.length > 1 ? kinds : [])];
  const pickedKinds = kinds.filter((k) => on.has(k));
  const match = (b: AreaBusiness) =>
    (pickedKinds.length === 0 || pickedKinds.includes(lookOf(b.kind, b.category).chip))
    && (!on.has(FREE) || (b.free ?? []).length > 0)
    && (!on.has(OPEN) || isOpenNow(b.hours, now) === true);

  const far = (b: AreaBusiness) => (me ? farWords(metres(me, b)) : areaOf(b.address));

  const rows = shops.filter(match).sort((a, b) => {
    const fa = firstFree(a)?.getTime() ?? Infinity;
    const fb = firstFree(b)?.getTime() ?? Infinity;
    if (fa !== fb) return fa - fb;
    const oa = isOpenNow(a.hours, now) ? 0 : 1;
    const ob = isOpenNow(b.hours, now) ? 0 : 1;
    if (oa !== ob) return oa - ob;
    if (!!a.listing !== !!b.listing) return a.listing ? 1 : -1;
    return me ? metres(me, a) - metres(me, b) : a.name.localeCompare(b.name);
  });

  const pins: MapPin[] = shops.map((b) => {
    const look = lookOf(b.kind, b.category);
    const free = b.listing ? "" : pinFree(lang, b);
    return {
      id: b.tenant_id, lat: b.lat, lng: b.lng, cls: look.cls, icon: look.icon, name: b.name, free,
      plain: !!b.listing, dim: !match(b), aria: free ? `${b.name}, ${free}` : b.name,
    };
  });
  // A page opened from its link, for a shop further off than the map's list.
  const own = store.data?.business;
  if (slug && own && located(own) && !shops.some((b) => b.tenant_id === slug)) {
    const look = lookOf(own.kind, own.category ?? "");
    pins.push({ id: slug, lat: own.lat as number, lng: own.lng as number, cls: look.cls, icon: look.icon, name: own.name, aria: own.name });
  }

  const pick = (id: string | null) => {
    if (slug) nav("/", { replace: true });
    setSel(id);
    setSearching(false);
    if (id) {
      const b = shops.find((x) => x.tenant_id === id);
      if (b) noteRecent({ id, name: b.name, where: areaOf(b.address) });
    }
  };
  /** From a shop's page back to its card: the way the person came, if
   *  they came from the map. */
  const closePage = () => {
    setSel(slug ?? null);
    back("/");
  };
  const flip = (w: Word) => setOn((s) => {
    const next = new Set(s);
    if (next.has(w)) next.delete(w);
    else next.add(w);
    return next;
  });

  /* ── the sheet's height on a phone ── */
  const topRoom = 118;
  const heights: Record<Detent, number> = {
    peek: 112,
    half: Math.max(300, Math.round(viewH * 0.42)),
    full: Math.max(320, viewH - topRoom - 16),
  };
  const pageH = Math.max(320, viewH - PAGE_MAP - 8);
  const sheetH = drag ?? (slug ? pageH : picked ? Math.min(cardH, viewH - topRoom - 16) : heights[detent]);

  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    // The card's own height, not its scroller's: the scroller grows with
    // the sheet, and measuring it would grow the sheet without end.
    const ro = new ResizeObserver(() => setCardH(el.offsetHeight + 16));
    ro.observe(el);
    return () => ro.disconnect();
  }, [sel, slug]);

  const start = useRef<{ y: number; h: number } | null>(null);
  const speed = useSpeed();
  const onDown = (e: React.PointerEvent) => {
    if (wide) return;
    start.current = { y: e.clientY, h: sheetH };
    speed.reset();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!start.current) return;
    speed.add(e.clientY);
    const h = start.current.h + (start.current.y - e.clientY);
    setDrag(Math.max(80, Math.min(heights.full, h)));
  };
  const onUp = () => {
    const s = start.current;
    start.current = null;
    if (!s || drag === null) {
      setDrag(null);
      return;
    }
    // Where the sheet would come to rest if the finger's speed carried it
    // on: a quick flick decides as much as a long pull.
    const end = drag - project(speed.get());
    if (Math.abs(drag - s.h) < 6) {
      // A tap on the handle: open the list wider, or close it back down.
      if (!picked && !slug) setDetent(detent === "full" ? "half" : "full");
    } else if (slug) {
      if (end < s.h * 0.8) closePage();
    } else if (picked) {
      // Up opens the shop's whole page; down puts the card away.
      if (end > s.h + 60) nav(`/${picked.tenant_id}`, { state: IN_APP });
      else if (end < s.h * 0.7) pick(null);
    } else {
      const near = (Object.keys(heights) as Detent[]).reduce((a, b) => (Math.abs(heights[b] - end) < Math.abs(heights[a] - end) ? b : a));
      setDetent(near);
    }
    setDrag(null);
  };

  const cover: Cover = wide
    ? { top: 72, right: 0, bottom: 0, left: 414 }
    : { top: onPhonePage ? 0 : topRoom, right: 0, bottom: sheetH + 8, left: 0 };
  const fitKey = pins.map((p) => p.id).join(",");

  const speech = useSpeech(lang, (text) => {
    setSearching(true);
    setQuery(text);
  });

  const q = query.trim().toLowerCase();
  const results = q
    ? shops.filter((b) => [b.name, b.name_local ?? "", b.category, b.address].some((t) => t.toLowerCase().includes(q))).slice(0, 8)
    : [];
  const tries = TRIES.filter((t) => kinds.includes(t.kind) || (kinds.length <= 1 && t.kind === "chipShops"));
  const recent = searching ? recentPlaces().filter((r) => shops.some((b) => b.tenant_id === r.id)) : [];
  const saved = searching ? savedPlaces().filter((r) => shops.some((b) => b.tenant_id === r.id)) : [];

  const closeSearch = () => {
    setSearching(false);
    setQuery("");
  };

  return (
    <div className="p screen home">
      <LiveMap
        pins={pins}
        selected={slug ?? sel}
        focusKey={slug ? "page" : "card"}
        onPick={pick}
        onBlank={() => { if (searching) closeSearch(); else if (slug) closePage(); else pick(null); }}
        me={me}
        cover={cover}
        fitKey={fitKey}
        goTo={goTo}
      />

      {!onPhonePage && <div className={searching ? "search glass open" : "search glass"} role="search">
        <div className="search-row">
          <span className="brand" aria-hidden><LogoMark size={19} color="currentColor" />plnt</span>
          <input
            type="search"
            enterKeyHint="search"
            placeholder={say(lang, "searchShops")}
            aria-label={say(lang, "searchNear")}
            value={query}
            onFocus={() => setSearching(true)}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") closeSearch();
              if (e.key === "Enter" && results[0]) pick(results[0].tenant_id);
            }}
          />
          {speech.supported && (
            <button className={speech.listening ? "ibtn mic on" : "ibtn mic"} type="button" aria-label={say(lang, "speakSearch")} aria-pressed={speech.listening} onClick={speech.listen}>
              <Ico name="mic" size={20} />
            </button>
          )}
          {searching && <DotButton onClick={closeSearch} label={say(lang, "closeSearch")} />}
        </div>
        {searching && (
          <div className="sheet-body search-results">
            {q ? (
              results.length ? results.map((b) => <ShopLine key={b.tenant_id} b={b} far={far(b)} onPick={() => pick(b.tenant_id)} />)
                : <p className="t-sub" style={{ padding: "8px 0" }}>{say(lang, "noMatch")}</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                {tries.length > 0 && (
                  <div>
                    <p className="t-foot" style={{ paddingBottom: 4 }}>{say(lang, "tryThese")}</p>
                    {tries.map((t) => (
                      <button key={t.word} className="res" type="button" onClick={() => { setOn(new Set([t.kind, t.chip])); closeSearch(); setSel(null); }}>
                        <Ico name="search" size={18} style={{ color: "var(--ink-3)" }} />
                        {say(lang, t.word)}
                      </button>
                    ))}
                  </div>
                )}
                <Places title={say(lang, "recent")} icon="recent" list={recent} onPick={pick} />
                <Places title={say(lang, "savedPlaces")} icon="save" list={saved} onPick={pick} />
              </div>
            )}
          </div>
        )}
      </div>}

      {/* Your bookings, and beside it the person's own account. */}
      <button
        className="gbtn glass bk-btn"
        type="button"
        aria-label={say(lang, "yourBookings")}
        onClick={() => nav("/bookings", { state: IN_APP })}
        style={{ opacity: searching || onPhonePage ? 0 : 1, pointerEvents: searching || onPhonePage ? "none" : "auto" }}
      >
        <Ico name="book" size={21} sw={1.9} />
      </button>
      <button
        className="gbtn glass me-btn"
        type="button"
        aria-label={say(lang, "yourAccount")}
        aria-expanded={account}
        onClick={() => setAccount(!account)}
        style={{ opacity: searching || onPhonePage ? 0 : 1, pointerEvents: searching || onPhonePage ? "none" : "auto" }}
      >
        <Ico name="person" size={22} sw={1.9} />
      </button>
      {account && <Account onClose={() => setAccount(false)} />}

      <div className="chips" role="group" aria-label="Show only" style={{ opacity: (searching && !wide) || onPhonePage ? 0 : 1, pointerEvents: (searching && !wide) || onPhonePage ? "none" : "auto" }}>
        {chips.map((c) => (
          <button key={c} className={on.has(c) ? "chip glass on" : "chip glass"} type="button" aria-pressed={on.has(c)} onClick={() => flip(c)}>
            {say(lang, c)}
          </button>
        ))}
      </div>

      {!picked && !searching && !onPhonePage && (
        <button
          className="gbtn glass loc loc-btn"
          type="button"
          aria-label={say(lang, "showMe")}
          onClick={() => locate(true)}
          style={wide ? undefined : { top: viewH - 8 - sheetH - 60 }}
        >
          <Ico name="locate" size={20} />
        </button>
      )}

      <section
        className={["sheet glass thick", drag !== null && "dragging", picked && "card-mode"].filter(Boolean).join(" ")}
        aria-label={own && slug ? own.name : picked ? picked.name : say(lang, "nearYou")}
        style={wide ? undefined : { height: sheetH }}
      >
        <div className="grip" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <div className="grab" />
          {!picked && !slug && (
            <div className="sheet-body" style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", padding: "6px 20px 2px" }}>
              <h2 className="t-sec">{say(lang, "nearYou")}</h2>
              <span className="t-foot">{say(lang, "freeSoonest")}</span>
            </div>
          )}
        </div>

        {slug ? (
          <div key={slug} className="sheet-scroll">
            <ShopSheet slug={slug} store={store} booking={booking} onClose={closePage} onToast={showToast} />
          </div>
        ) : picked ? (
          <div key={picked.tenant_id} className="sheet-scroll">
            <div ref={cardRef}>
              <PlaceCard b={picked} far={far(picked)} onClose={() => pick(null)} onToast={showToast} />
            </div>
          </div>
        ) : (
          <div className="sheet-body sheet-scroll" style={{ padding: "0 16px 8px" }}>
            {area.isPending && <Skeleton />}
            {area.isError && (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 10, padding: "16px 4px" }}>
                <p className="t-sub">{say(lang, "pageFailed")}</p>
                <button className="btn plain" type="button" onClick={() => void area.refetch()} style={{ minHeight: 44 }}>{say(lang, "tryAgain")}</button>
              </div>
            )}
            {area.isSuccess && shops.length === 0 && <p className="t-sub" style={{ padding: "16px 4px" }}>{say(lang, "noShopsYet")}</p>}
            <div className="rows">
              {rows.map((b) => <Row key={b.tenant_id} b={b} far={far(b)} lang={lang} onPick={() => pick(b.tenant_id)} />)}
            </div>
            {area.isSuccess && shops.length > 0 && rows.length === 0 && (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 10, padding: "16px 4px" }}>
                <p className="t-sub">{say(lang, "noMatch")}</p>
                <button className="btn plain" type="button" onClick={() => setOn(new Set())} style={{ minHeight: 44 }}>{say(lang, "showAll")}</button>
              </div>
            )}
            <LangPick />
          </div>
        )}
      </section>

      {toast && (
        <div className="toast glass dark" role="status">
          <Ico name="check" size={18} sw={2.4} />
          {toast}
        </div>
      )}
      <Outlet />
    </div>
  );
}

function Row({ b, far, lang, onPick }: { b: AreaBusiness; far: string; lang: Lang; onPick: () => void }) {
  const look = lookOf(b.kind, b.category);
  const free = b.listing ? "" : rowFree(lang, b);
  const st = free ? null : openParts(b.hours, new Date(), lang);
  return (
    <button className="row" type="button" onClick={onPick}>
      <span className={`thumb ${look.cls}`}>
        {b.photo ? <img src={b.photo} alt="" loading="lazy" /> : <Ico name={look.icon} size={24} />}
      </span>
      <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        <span className="t-head" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{b.name}</span>
        <span className="meta">
          {b.rating != null && <span className="star">{b.rating.toFixed(1)}<Ico name="star" size={12} fill /></span>}
          <span>{[b.sample && say(lang, "sampleShop"), kindWords(b), far].filter(Boolean).join(", ")}</span>
        </span>
        {free ? (
          <span className="free-t" style={{ fontSize: 15, lineHeight: "20px" }}>{free}</span>
        ) : st ? (
          <span className="t-sub"><span className={st.open ? "open" : "closed"}>{st.word}</span> {st.rest}</span>
        ) : null}
      </span>
    </button>
  );
}

function ShopLine({ b, far, onPick }: { b: AreaBusiness; far: string; onPick: () => void }) {
  const look = lookOf(b.kind, b.category);
  return (
    <button className="res" type="button" onClick={onPick}>
      <span className={`thumb ${look.cls}`} style={{ width: 32, height: 32, borderRadius: 10 }}>
        <Ico name={look.icon} size={16} />
      </span>
      <span style={{ minWidth: 0 }}>
        {b.name}
        <span className="sub">{[kindWords(b), far].filter(Boolean).join(", ")}</span>
      </span>
    </button>
  );
}

function Places({ title, icon, list, onPick }: { title: string; icon: "recent" | "save"; list: PlaceRef[]; onPick: (id: string) => void }) {
  if (list.length === 0) return null;
  return (
    <div>
      <p className="t-foot" style={{ paddingBottom: 4 }}>{title}</p>
      {list.map((r) => (
        <button key={r.id} className="res" type="button" onClick={() => onPick(r.id)}>
          <Ico name={icon} size={18} style={{ color: "var(--ink-3)" }} />
          {[r.name, r.where].filter(Boolean).join(", ")}
        </button>
      ))}
    </div>
  );
}

function Skeleton() {
  return (
    <div className="rows" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div key={i} className="row" style={{ opacity: 0.5 }}>
          <span className="thumb" style={{ background: "var(--fill-2)" }} />
          <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={{ height: 14, width: "60%", borderRadius: 7, background: "var(--fill-2)" }} />
            <span style={{ height: 12, width: "40%", borderRadius: 6, background: "var(--fill)" }} />
          </span>
        </div>
      ))}
    </div>
  );
}
