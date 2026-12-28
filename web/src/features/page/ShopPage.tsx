/**
 * A shop's own page, at its link: example.com/sanjeevani (design board 3).
 *
 * It opens in the map's own sheet: the tapped card grows into the whole page.
 * On a phone the map stays in view above it; on a laptop the page fills the
 * panel beside the map. The head has the name in both scripts, rating, kind
 * and place, open or closed, the round buttons and the line that says plnt
 * checked it is theirs; then a Book card with today's free times, and the
 * owner's own sections in the order the owner put them. /:slug/book opens
 * the booking sheet over it; /:slug/ask is the chat, on its own screen.
 *
 * It draws only what works: a button with nothing behind it (Call with no
 * phone, Book with no booking helper) and a section with nothing in it are
 * left out (rules.ts). The page's own words are in the customer's language;
 * what the owner wrote is shown as they wrote it.
 */
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useParams } from "react-router-dom";
import { format } from "date-fns";

import { seen, type StorefrontAgent, type StorefrontBusiness } from "@/lib/api/storefront";
import { money } from "@/lib/format";
import { useSlots, useStorefront } from "@/lib/queries/storefront";
import { useShopChat } from "@/features/chat/useShopChat";
import AskChat from "@/features/chat/AskChat";
import LiveMap from "@/features/map/LiveMap";
import { DotButton, Ico, type IconName } from "@/features/map/icons";
import { IN_APP } from "@/features/map/hooks";
import { areaOf, isSaved, kindWords, lookOf, shareLink, toggleSaved } from "@/features/map/look";

import BookSheet from "./BookSheet";
import { openParts, weekRows } from "./hours";
import { LANGS, clockOf, dayLong, dayMonth, given, say, setLang, useLang, type Lang } from "./lang";
import { actionBlocked, directionsHref, located, sectionEmpty } from "./rules";
import type { ActionType, PageAction, PageDoc, PageSection } from "./types";

const ICON: Record<ActionType, IconName> = {
  book: "book", ask: "ask", call: "phone", directions: "directions", whatsapp: "whatsapp", link: "external",
};

type Store = ReturnType<typeof useStorefront>;

function useShopTitle(b?: StorefrontBusiness | null) {
  useEffect(() => {
    if (b) document.title = `${b.name} on plnt`;
    return () => { document.title = "plnt"; };
  }, [b]);
}

function Missing({ lang, gone }: { lang: Lang; gone: boolean }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14, textAlign: "center", padding: 24 }}>
      <p className="t-head">{say(lang, gone ? "notOnPlnt" : "pageFailed")}</p>
      <Link className="btn primary" to="/">{say(lang, "toMap")}</Link>
    </div>
  );
}

/** /:slug/ask: asking the shop, on its own screen. */
export default function ShopAsk() {
  const { slug = "" } = useParams();
  const lang = useLang();
  const store = useStorefront(slug);
  const chat = useShopChat(slug, true);
  const b = store.data?.business;
  const page = store.data?.page;
  useShopTitle(b);
  if (store.isPending) return <div className="p screen ask" aria-busy />;
  if (!b || !page) {
    return <div className="p screen" style={{ display: "grid", placeItems: "center", background: "var(--bg)" }}><Missing lang={lang} gone={store.isError} /></div>;
  }
  return <AskChat tenantId={slug} business={b} page={page} agents={store.data?.agents ?? []} chat={chat} faqs={store.data?.faq_questions ?? []} />;
}

/** The page in the map's sheet, and the booking sheet over everything (out of
 *  the sheet, whose glass would otherwise hold it). */
export function ShopSheet({ slug, store, booking, onClose, onToast }: {
  slug: string; store: Store; booking: boolean; onClose: () => void; onToast: (msg: string) => void;
}) {
  const lang = useLang();
  const chat = useShopChat(slug, booking);
  const b = store.data?.business;
  const page = store.data?.page;
  useEffect(() => { seen(slug, "view"); }, [slug]);
  useShopTitle(b);
  if (store.isPending) {
    return (
      <div className="shop-head" aria-busy>
        <span style={{ height: 28, width: "70%", borderRadius: 10, background: "var(--fill-2)" }} />
        <span style={{ height: 14, width: "45%", borderRadius: 7, background: "var(--fill)" }} />
      </div>
    );
  }
  if (!b || !page) return <Missing lang={lang} gone={store.isError} />;
  const agents = store.data?.agents ?? [];
  return (
    <>
      <ShopBody tenantId={slug} business={b} page={page} agents={agents} onClose={onClose} onToast={onToast} />
      {booking && createPortal(<BookSheet tenantId={slug} business={b} page={page} agents={agents} chat={chat} />, document.body)}
    </>
  );
}

interface BodyProps {
  tenantId: string;
  business: StorefrontBusiness;
  page: PageDoc;
  agents: StorefrontAgent[];
  onClose: () => void;
  onToast: (msg: string) => void;
  /** Drawn as a picture of the page (the owner's preview): no buttons of its own. */
  preview?: boolean;
}

/** The page itself. The owner's editor will draw its preview with this too. */
export function ShopBody({ tenantId, business: b, page, agents, onClose, onToast, preview }: BodyProps) {
  const lang = useLang();
  const [saved, setSaved] = useState(() => isSaved(tenantId));
  const look = lookOf(b.kind, b.category ?? "");
  const st = openParts(b.hours, new Date(), lang);
  const actions = page.actions.filter((a) => !actionBlocked(a, b, agents));
  const sections = page.sections.filter((s) => s.on && !sectionEmpty(s, b));
  const area = areaOf(b.address);
  const where = [kindWords({ category: b.category ?? "" }), area].filter(Boolean);
  const spot = located(b) ? { lat: b.lat as number, lng: b.lng as number } : null;
  const pin = spot ? [{ id: tenantId, ...spot, cls: look.cls, icon: look.icon, name: "", aria: b.name }] : [];

  const save = () => {
    const on = toggleSaved({ id: tenantId, name: b.name, where: area });
    setSaved(on);
    onToast(say(lang, on ? "savedOne" : "save"));
  };
  const share = async () => {
    if (await shareLink(b.name, `${window.location.origin}/${tenantId}`)) onToast(say(lang, "linkCopied"));
  };

  return (
    <div className="sheet-body">
      <div className="shop-head">
        <div style={{ display: "flex", gap: 2, alignItems: "flex-start" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 className="t-name">{b.name}{b.sample && <span className="tag">{say(lang, "sampleShop")}</span>}</h1>
            {page.sign.name_local && (
              <p className="t-local" lang={lang === "en" ? undefined : lang} style={{ fontSize: 16, lineHeight: "22px" }}>{page.sign.name_local}</p>
            )}
            {b.rating != null && (
              <p className="meta" style={{ marginTop: 6 }}>
                <span className="star">{b.rating.toFixed(1)}<Ico name="star" size={13} fill /></span>
                {b.user_rating_count != null && <span>{say(lang, "reviewsOnGoogle", { n: b.user_rating_count })}</span>}
              </p>
            )}
            {where.length > 0 && <p className="t-sub" style={{ marginTop: 2 }}>{where.join(", ")}</p>}
            {st && (
              <p className="t-sub" style={{ marginTop: 2 }}>
                <span className={st.open ? "open" : "closed"}>{st.word}</span> {st.rest}
              </p>
            )}
          </div>
          {!preview && (
            <div style={{ display: "flex", margin: "-6px -8px 0 0" }}>
              <DotButton icon="save" label={say(lang, saved ? "savedOne" : "saveThis")} pressed={saved} onClick={save} />
              <DotButton icon="share" label={say(lang, "sharePage")} onClick={() => void share()} />
              <DotButton label={say(lang, "backToMap")} onClick={onClose} />
            </div>
          )}
        </div>

        {actions.length > 0 && (
          <div className="acts">
            {actions.slice(0, 5).map((a, i) => (
              <Act key={`${a.type}${i}`} a={a} primary={i === 0} tenantId={tenantId} b={b} lang={lang} />
            ))}
          </div>
        )}

        {b.sample ? (
          <p className="t-foot">{say(lang, "sampleNote")}</p>
        ) : b.verified && (
          <p className="t-foot" style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Ico name="shield" size={18} sw={1.9} style={{ color: "var(--accent)" }} />
            {say(lang, "runByItself")}
          </p>
        )}
        {b.listing && (
          <div style={{ borderRadius: 16, background: "var(--bg)", padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
            <p className="t-sub" style={{ color: "var(--ink)" }}>{say(lang, "notJoined")} {say(lang, "claimShop")}</p>
            <Link className="btn plain" to="/onboard" style={{ alignSelf: "flex-start", minHeight: 44 }}>{say(lang, "claimThisShop")}</Link>
          </div>
        )}
      </div>

      <div style={{ padding: "12px 16px 0", display: "flex", flexDirection: "column", gap: 12 }}>
        <BookCard tenantId={tenantId} page={page} agents={agents} lang={lang} />
        {sections.map((s) => (
          <Section key={s.id} s={s} b={b} tenantId={tenantId} agents={agents} lang={lang} spot={spot} pin={pin} />
        ))}
        <footer style={{ padding: "20px 0 32px", display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
          <p className="t-foot">{say(lang, "madeWith")}</p>
          <Link to="/onboard" style={{ fontSize: 15, lineHeight: "20px", fontWeight: 600, color: "var(--accent)", minHeight: 44, display: "inline-flex", alignItems: "center" }}>
            {say(lang, "makeYours")}
          </Link>
          <LangPick />
        </footer>
      </div>
    </div>
  );
}

function Act({ a, primary, tenantId, b, lang }: { a: PageAction; primary: boolean; tenantId: string; b: StorefrontBusiness; lang: Lang }) {
  const cls = primary ? "act primary" : "act";
  const label = a.type === "book" ? given(lang, b.kind === "restaurant" ? "Reserve" : "Book") : given(lang, a.label || a.type);
  const inner: ReactNode = (
    <>
      <span className="act-c"><Ico name={ICON[a.type]} size={a.type === "book" ? 22 : 21} sw={a.type === "book" ? 1.9 : 1.8} /></span>
      {label}
    </>
  );
  const count = () => seen(tenantId, a.type);
  switch (a.type) {
    case "book": return <Link className={cls} to={`/${tenantId}/book`} state={IN_APP} onClick={count}>{inner}</Link>;
    case "ask": return <Link className={cls} to={`/${tenantId}/ask`} state={IN_APP} onClick={count}>{inner}</Link>;
    case "call": return <a className={cls} href={`tel:${(b.phone ?? "").replace(/\s/g, "")}`} onClick={count}>{inner}</a>;
    case "directions": return <a className={cls} href={directionsHref(b)} target="_blank" rel="noreferrer" onClick={count}>{inner}</a>;
    case "whatsapp": return <a className={cls} href={`https://wa.me/${a.number}`} target="_blank" rel="noreferrer" onClick={count}>{inner}</a>;
    case "link": return <a className={cls} href={a.url} target="_blank" rel="noreferrer" onClick={count}>{inner}</a>;
  }
}

/** Book a visit: today's first free times, and the way to every other day. */
function BookCard({ tenantId, page, agents, lang }: { tenantId: string; page: PageDoc; agents: StorefrontAgent[]; lang: Lang }) {
  const agent = agents.find((a) => a.books);
  const book = page.actions.find((a) => a.type === "book");
  const today = format(new Date(), "yyyy-MM-dd");
  const slots = useSlots(tenantId, agent?.slug, today);
  if (!agent || !book) return null;
  const free = (slots.data?.slots ?? []).filter((s) => s.left > 0);
  const first = page.sections.flatMap((s) => (s.type === "services" && s.on ? s.data.items : []))[0];
  const deposit = slots.data?.deposit_cents ?? 0;
  return (
    <section className="card" aria-labelledby="h-book" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
        <h2 className="t-sec" id="h-book">{given(lang, book.label)}</h2>
        {first && (first.note || first.price) && <span className="t-sub">{[first.note, first.price].filter(Boolean).join(", ")}</span>}
      </div>
      <p className="t-foot">{free.length ? say(lang, "freeTodayOn", { day: dayLong(lang, new Date()) }) : say(lang, "noneLeftToday")}</p>
      <div className="pills">
        {free.slice(0, 4).map((s) => (
          <Link key={s.time} className="pill free" to={`/${tenantId}/book?time=${encodeURIComponent(s.time)}`} state={IN_APP} onClick={() => seen(tenantId, "book")}>
            {clockOf(new Date(s.time))}
          </Link>
        ))}
        <Link className="pill" to={`/${tenantId}/book`} state={IN_APP} onClick={() => seen(tenantId, "book")}>
          {say(lang, free.length ? "moreTimes" : "otherDays")}
        </Link>
      </div>
      <p className="t-foot">
        {deposit > 0
          ? say(lang, "depositNote", { amount: money(deposit, slots.data?.currency ?? "inr") })
          : say(lang, "payThere")}
      </p>
    </section>
  );
}

function Section({ s, b, tenantId, agents, lang, spot, pin }: {
  s: PageSection; b: StorefrontBusiness; tenantId: string; agents: StorefrontAgent[]; lang: Lang;
  spot: { lat: number; lng: number } | null; pin: Parameters<typeof LiveMap>[0]["pins"];
}) {
  const title = given(lang, s.title);
  switch (s.type) {
    case "services":
      return (
        <section className="card" style={{ paddingBottom: 4 }}>
          <h2 className="t-sec" style={{ marginBottom: 4 }}>{title}</h2>
          {s.data.items.map((it, i) => (
            <div className="line" key={i}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 17 }}>{it.name}</span>
                {it.note && <span className="t-foot">{it.note}</span>}
              </span>
              {it.price && <span className="t-head">{it.price}</span>}
            </div>
          ))}
        </section>
      );
    case "text": {
      const d = s.data as { body: string; name?: string; line?: string };
      if (d.name) {
        const initials = d.name.replace(/^(dr|mr|mrs|ms)\.?\s+/i, "").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
        return (
          <section className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <span aria-hidden className="av" style={{ width: 48, height: 48, fontSize: 15 }}>{initials}</span>
              <div>
                <h2 className="t-head">{d.name}</h2>
                {d.line && <p className="t-sub">{d.line}</p>}
              </div>
            </div>
            <p style={{ fontSize: 16, lineHeight: "23px", whiteSpace: "pre-line" }}>{d.body}</p>
          </section>
        );
      }
      return (
        <section className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h2 className="t-sec">{title}</h2>
          <p style={{ fontSize: 16, lineHeight: "23px", whiteSpace: "pre-line" }}>{d.body}</p>
        </section>
      );
    }
    case "hours":
      return <HoursCard title={title} b={b} lang={lang} spot={spot} pin={pin} />;
    case "questions":
      return <Questions title={title} items={s.data.items} tenantId={tenantId} name={b.name} canAsk={agents.length > 0} lang={lang} />;
    case "photos":
      return (
        <section className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h2 className="t-sec">{title}</h2>
          <div className="photo-grid">
            {(b.photos ?? []).slice(0, 6).map((p, i) => (
              <span className="photo" key={i}><img src={p.url} alt="" loading="lazy" /></span>
            ))}
          </div>
          {(b.photos ?? []).some((p) => p.attribution) && (
            <p className="t-foot">{say(lang, "photosBy", { names: [...new Set((b.photos ?? []).map((p) => p.attribution).filter(Boolean))].slice(0, 3).join(", ") })}</p>
          )}
        </section>
      );
    case "links":
      return (
        <section className="card" style={{ paddingBottom: 4 }}>
          <h2 className="t-sec" style={{ marginBottom: 4 }}>{title}</h2>
          {s.data.items.map((l, i) => (
            <a className="line" key={i} href={l.url} target="_blank" rel="noreferrer">
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 17, color: "var(--accent-ink)", fontWeight: 600 }}>{l.label}</span>
                {l.note && <span className="t-foot">{l.note}</span>}
              </span>
              <Ico name="external" size={16} style={{ color: "var(--ink-3)" }} />
            </a>
          ))}
        </section>
      );
  }
}

function HoursCard({ title, b, lang, spot, pin }: {
  title: string; b: StorefrontBusiness; lang: Lang; spot: { lat: number; lng: number } | null; pin: Parameters<typeof LiveMap>[0]["pins"];
}) {
  const rows = weekRows(b.hours, lang);
  const todayIso = format(new Date(), "yyyy-MM-dd");
  const offs = (b.closed_dates ?? []).filter((d) => d >= todayIso).sort().slice(0, 3);
  return (
    <section className="card" style={{ display: "flex", flexDirection: "column" }}>
      <h2 className="t-sec" style={{ marginBottom: 4 }}>{title}</h2>
      {rows.map((r, i) => (
        <div className="line" key={i} style={{ alignItems: "flex-start" }}>
          <span style={{ flex: 1 }}>{r.days}</span>
          <span className={r.closed ? "t-sub" : undefined} style={{ textAlign: "right", whiteSpace: "pre-line" }}>{r.hours.replace(/, /g, "\n")}</span>
        </div>
      ))}
      {offs.length > 0 && (
        <p className="t-foot" style={{ padding: "0 0 14px" }}>
          {say(lang, "alsoClosed", { dates: offs.map((d) => dayMonth(lang, new Date(`${d}T12:00:00`))).join(", ") })}
        </p>
      )}
      {spot && (
        <div style={{ position: "relative", height: 140, borderRadius: 14, overflow: "hidden", marginTop: rows.length ? 8 : 0 }}>
          <LiveMap pins={pin} selected={pin[0]?.id} interactive={false} center={spot} zoom={15} labelsFrom={99} />
        </div>
      )}
      {b.address && <p style={{ fontSize: 16, lineHeight: "22px", padding: "12px 0" }}>{b.address}</p>}
      {spot && (
        <a className="btn plain wide" href={directionsHref(b)} target="_blank" rel="noreferrer" style={{ marginBottom: 2 }}>
          {say(lang, "directions")}
        </a>
      )}
    </section>
  );
}

function Questions({ title, items, tenantId, name, canAsk, lang }: {
  title: string; items: { q: string; a: string }[]; tenantId: string; name: string; canAsk: boolean; lang: Lang;
}) {
  const [open, setOpen] = useState<Record<number, boolean>>({ 0: true });
  return (
    <section className="card" style={{ display: "flex", flexDirection: "column", paddingBottom: 16 }}>
      <h2 className="t-sec" style={{ marginBottom: 4 }}>{title}</h2>
      {items.map((f, i) => (
        <div key={i} style={{ borderTop: "0.5px solid var(--line)" }}>
          <button className="faq-btn" type="button" aria-expanded={!!open[i]} onClick={() => setOpen((o) => ({ ...o, [i]: !o[i] }))}>
            <span style={{ flex: 1, fontSize: 17, lineHeight: "22px" }}>{f.q}</span>
            <Ico name="chevron" size={16} sw={2.2} style={{ color: "var(--ink-3)", transform: `rotate(${open[i] ? 180 : 0}deg)`, transition: "transform 200ms var(--ease-out)" }} />
          </button>
          {open[i] && <p className="t-sub sheet-body" style={{ padding: "0 0 14px", whiteSpace: "pre-line" }}>{f.a}</p>}
        </div>
      ))}
      {canAsk && (
        <>
          <Link className="btn plain wide" to={`/${tenantId}/ask`} state={IN_APP} style={{ marginTop: 6, whiteSpace: "normal", textAlign: "center", lineHeight: "20px", padding: "12px 20px" }} onClick={() => seen(tenantId, "ask")}>
            {say(lang, "askElse", { name })}
          </Link>
          <p className="t-foot" style={{ marginTop: 8, textAlign: "center" }}>{say(lang, "answersFrom", { name })}</p>
        </>
      )}
    </section>
  );
}

/** English, हिंदी, मराठी, at the foot of the list and the page. */
export function LangPick() {
  const lang = useLang();
  return (
    <div style={{ display: "flex", justifyContent: "center", padding: "14px 0 6px" }}>
      <div className="seg" role="radiogroup" aria-label={say(lang, "language")}>
        {LANGS.map((l) => (
          <button
            key={l.id}
            type="button"
            role="radio"
            aria-checked={l.id === lang}
            className={l.id === lang ? "on" : ""}
            lang={l.id}
            onClick={() => setLang(l.id)}
          >
            {l.name}
          </button>
        ))}
      </div>
    </div>
  );
}
