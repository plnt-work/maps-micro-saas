/**
 * Asking a shop something (design board 6): /:slug/ask.
 *
 * The conversation sits on a soft wallpaper between two glass bars: the shop
 * at the top (back, its name, call) and the message bar at the bottom (type,
 * or tap the mic and speak in any language). Quick questions float above the
 * bar and go once used. "Book a visit" answers in the chat with today's free
 * times; tapping one opens the booking sheet with it picked.
 *
 * Replies come from the shop's helper, which answers from the page. What the
 * page does not answer goes to the shop, and the owner's reply comes back
 * here, under the shop's name (asked every few seconds while the chat is open).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { format } from "date-fns";
import { useQuery } from "@tanstack/react-query";

import { Ico } from "@/features/map/icons";
import { IN_APP, useBack, useSpeech } from "@/features/map/hooks";
import { lookOf } from "@/features/map/look";
import { clockOf, dayLong, say, useLang } from "@/features/page/lang";
import type { PageDoc } from "@/features/page/types";
import { getReplies, getReservations } from "@/lib/api/reservations";
import { seen, type StorefrontAgent, type StorefrontBusiness } from "@/lib/api/storefront";
import { useSlots } from "@/lib/queries/storefront";

import type { useWsChat } from "./useWsChat";

type Chat = ReturnType<typeof useWsChat>;

interface Props {
  tenantId: string;
  business: StorefrontBusiness;
  page: PageDoc;
  agents: StorefrontAgent[];
  chat: Chat;
  /** Questions the owner put up as chips. */
  faqs: string[];
}

/** "[biz:… agent:…] text [@lat,lng]" back to what the person wrote. */
function stripEnvelope(text: string): string {
  const m = text.match(/^\[biz:[^\s\]]+ agent:[^\s\]]+]\s*(.*)$/);
  return (m ? m[1] || "" : text).replace(/\s*\[@-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?]\s*$/, "").trim();
}

type Line =
  | { kind: "mine" | "them"; text: string; ts: number; spoken?: boolean; from?: string; key: string }
  | { kind: "times"; times: string[]; ts: number; key: string }
  | { kind: "event"; text: string; ts: number; key: string };

/** The line the server echoes for a booking made on the page's sheet. */
const PAGE_BOOKING = /^Book \d{4}-\d{2}-\d{2} at \d{2}:\d{2}/;

export default function AskChat({ tenantId, business: b, page, agents, chat, faqs }: Props) {
  const lang = useLang();
  const back = useBack();
  const look = lookOf(b.kind, b.category ?? "");
  const agent = agents[0]?.slug ?? "";
  const books = agents.some((a) => a.books) && page.actions.some((a) => a.type === "book");
  const today = format(new Date(), "yyyy-MM-dd");
  const slots = useSlots(tenantId, agents.find((a) => a.books)?.slug, today);
  const freeToday = (slots.data?.slots ?? []).filter((s) => s.left > 0).map((s) => s.time).slice(0, 3);

  // ?q= is a question the customer already typed, while booking: it waits in
  // the bar for them to send.
  const [params] = useSearchParams();
  const [draft, setDraft] = useState(() => params.get("q") ?? "");
  const [used, setUsed] = useState<Set<string>>(new Set());
  const [local, setLocal] = useState<Line[]>([]);
  const [spoken, setSpoken] = useState<Set<string>>(new Set());
  const [helloTs] = useState(() => Date.now());
  const owner = useQuery({ queryKey: ["replies", tenantId], queryFn: () => getReplies(tenantId), refetchInterval: 15_000 });
  // A booking made here may have been moved or cancelled since, from Your bookings.
  const mine = useQuery({ queryKey: ["reservations"], queryFn: getReservations });

  const lines = useMemo<Line[]>(() => {
    const first = chat.items[0]?.ts ?? helloTs;
    const out: Line[] = [{ kind: "them", text: say(lang, "askHello"), ts: Math.min(first - 1, helloTs), key: "hello" }];
    for (const it of chat.items) {
      if (it.kind === "user") {
        const text = stripEnvelope(it.text);
        if (PAGE_BOOKING.test(text)) continue;
        out.push({ kind: "mine", text, ts: it.ts, spoken: spoken.has(text), key: `u${it.seq}` });
        continue;
      }
      const r = it.reply;
      if (r.role !== "say") continue;
      const content = r.content as { say?: unknown; action?: { kind?: string; slots?: unknown; slot?: unknown; booking_id?: unknown } | null };
      // A booking is one quiet line in the chat, not the server's sentence,
      // at the time it has now.
      if (content.action?.kind === "booking_confirmed" && content.action.slot) {
        const now = mine.data?.find((x) => x.booking_id === content.action?.booking_id);
        const d = new Date(String(now?.slot ?? content.action.slot));
        const text = now?.status === "cancelled" ? say(lang, "cancelledTag")
          : say(lang, "bookedFor", { day: dayLong(lang, d), time: clockOf(d) });
        out.push({ kind: "event", text, ts: it.ts, key: `e${r.seq}` });
        continue;
      }
      if (content.action?.kind === "collect_deposit") continue;
      const text = String(content.say ?? "");
      if (text) out.push({ kind: "them", text, ts: it.ts, key: `r${r.seq}` });
      if (content.action?.kind === "offer_slots" && Array.isArray(content.action.slots) && content.action.slots.length) {
        out.push({ kind: "times", times: content.action.slots.map(String).slice(0, 6), ts: it.ts, key: `t${r.seq}` });
      }
    }
    for (const r of owner.data ?? []) out.push({ kind: "them", text: r.text, ts: r.ts * 1000, from: b.name, key: `o${r.id}` });
    // The hello stays on top, whatever time the lines after it carry.
    const [hello, ...rest] = out;
    return [hello, ...[...rest, ...local].sort((x, y) => x.ts - y.ts)];
  }, [chat.items, local, lang, helloTs, spoken, owner.data, b.name, mine.data]);

  const waiting = (() => {
    const last = chat.items[chat.items.length - 1];
    return !!last && last.kind === "user";
  })();

  const send = (text: string, opts: { spokenText?: boolean } = {}) => {
    const t = text.trim();
    if (!t) return false;
    if (opts.spokenText) setSpoken((sp) => new Set(sp).add(t));
    const ok = chat.send(`[biz:${b.id ?? `tenant:${tenantId}`} agent:${agent}] ${t}`);
    if (ok) setDraft("");
    return ok;
  };

  const speech = useSpeech(lang, (text) => send(text, { spokenText: true }));

  const quick = [
    ...(books ? [{ label: say(lang, "bookVisit"), key: "book" }] : []),
    ...faqs.slice(0, 4).map((q) => ({ label: q, key: q })),
  ].filter((q) => !used.has(q.key));

  /** `at`: when it was tapped, from the tap itself. */
  const pickQuick = (key: string, label: string, at: number) => {
    setUsed((u) => new Set(u).add(key));
    if (key === "book") {
      const now = Math.round(at);
      setLocal((l) => [...l,
        { kind: "mine", text: label, ts: now, key: `lb${now}` },
        { kind: "times", times: freeToday, ts: now + 1, key: `lt${now}` },
      ]);
      seen(tenantId, "book");
      return;
    }
    send(label);
  };

  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [lines.length, waiting]);

  return (
    <div className="p screen ask">
      <div className="ask-col">
        <div className="ask-scroll" ref={scroller}>
          <div style={{ minHeight: "100%", display: "flex", flexDirection: "column", justifyContent: "flex-end", padding: "calc(env(safe-area-inset-top, 0px) + 84px) 0 150px" }}>
            <p className="t-foot" style={{ alignSelf: "center", textAlign: "center", margin: "0 28px 14px", padding: "8px 14px", borderRadius: 16, background: "rgba(255,255,255,0.72)", WebkitBackdropFilter: "blur(12px)", backdropFilter: "blur(12px)", color: "#3C3C43" }}>
              {say(lang, "askNote", { name: b.name })}
            </p>
            <p style={{ alignSelf: "center", marginBottom: 10, padding: "3px 10px", borderRadius: 8, background: "rgba(255,255,255,0.72)", fontSize: 12, lineHeight: "16px", fontWeight: 600, color: "#3C3C43", letterSpacing: 0 }}>
              {say(lang, "today")}
            </p>
            <div className="msgs" aria-live="polite">
              {lines.map((m) => m.kind === "event" ? (
                <p key={m.key} className="chat-ev">{m.text}</p>
              ) : m.kind === "times" ? (
                <div key={m.key} className="msg them new" style={{ maxWidth: "90%", display: "flex", flexDirection: "column", gap: 10, padding: 12 }}>
                  <span className="t-foot" style={{ color: "var(--ink)" }}>{m.times.length ? say(lang, "freeTodayTap") : say(lang, "noneLeftToday")}</span>
                  <div className="pills">
                    {m.times.map((t) => (
                      <Link key={t} className="pill free" to={`/${tenantId}/book?time=${encodeURIComponent(t)}`} state={IN_APP} style={{ background: "var(--bg)", boxShadow: "none" }}>
                        {clockOf(new Date(t))}
                      </Link>
                    ))}
                    <Link className="pill" to={`/${tenantId}/book`} state={IN_APP} style={{ background: "var(--bg)", boxShadow: "none" }}>{say(lang, m.times.length ? "moreTimes" : "otherDays")}</Link>
                  </div>
                </div>
              ) : (
                <div key={m.key} className={`msg ${m.kind}${m.key === "hello" ? "" : " new"}`}>
                  {m.from && (
                    <span style={{ display: "block", marginBottom: 2, fontSize: 12, lineHeight: "16px", fontWeight: 600 }}>{m.from}</span>
                  )}
                  {m.spoken && (
                    <span style={{ display: "flex", alignItems: "center", gap: 4, marginBottom: 2, fontSize: 12, lineHeight: "16px", fontWeight: 600 }}>
                      <Ico name="mic" size={12} sw={2.4} />
                      {say(lang, "spokenWord")}
                    </span>
                  )}
                  <span style={{ whiteSpace: "pre-line" }}>{m.text}</span>
                  <span className="tm">{clockOf(new Date(m.ts))}</span>
                </div>
              ))}
              {waiting && (
                <div className="msg them" aria-label="…"><span className="typing"><i /><i /><i /></span></div>
              )}
            </div>
          </div>
        </div>

        <div className="edge-top" />
        <div className="edge-bottom" />

        <div className="glass thick ask-top">
          <button className="ibtn" type="button" aria-label={say(lang, "backTo", { name: b.name })} onClick={() => back(`/${tenantId}`)} style={{ color: "var(--ink)" }}>
            <Ico name="back" size={22} sw={2.2} />
          </button>
          <span aria-hidden className={`thumb ${look.cls}`} style={{ width: 38, height: 38, borderRadius: 999 }}>
            <Ico name={look.icon} size={18} sw={2.4} />
          </span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span className="t-head" style={{ display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{b.name}</span>
            <span className="t-foot">{chat.status === "connected" || chat.status === "idle" ? say(lang, "answersRightAway") : say(lang, "reconnecting")}</span>
          </span>
          {b.phone && (
            <a className="ibtn" href={`tel:${b.phone.replace(/\s/g, "")}`} aria-label={say(lang, "callName", { name: b.name })} style={{ color: "var(--ink)" }} onClick={() => seen(tenantId, "call")}>
              <Ico name="phone" size={21} sw={1.8} />
            </a>
          )}
        </div>

        {quick.length > 0 && (
          <div className="chips" role="group" aria-label="Quick questions">
            {quick.map((q) => (
              <button key={q.key} className="chip glass" type="button" onClick={(e) => pickQuick(q.key, q.label, performance.timeOrigin + e.timeStamp)} disabled={q.key !== "book" && chat.status !== "connected"}>
                {q.label}
              </button>
            ))}
          </div>
        )}

        <form className="glass thick ask-bar" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
          <input
            placeholder={speech.listening ? say(lang, "listening") : say(lang, "messageOrMic")}
            aria-label={say(lang, "messageTo", { name: b.name })}
            enterKeyHint="send"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          {draft.trim() || !speech.supported ? (
            <button className="gbtn" type="submit" aria-label={say(lang, "sendWord")} disabled={!draft.trim() || chat.status !== "connected"}
              style={{ width: 46, height: 46, background: "var(--accent)", color: "var(--on-accent)", opacity: draft.trim() ? 1 : 0.5 }}>
              <Ico name="send" size={20} sw={2.2} />
            </button>
          ) : (
            <button className="gbtn" type="button" aria-label={say(lang, "speakQuestion")} aria-pressed={speech.listening} onClick={speech.listen}
              style={{ width: 46, height: 46, background: "var(--accent)", color: "var(--on-accent)" }}>
              <Ico name="mic" size={21} />
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
