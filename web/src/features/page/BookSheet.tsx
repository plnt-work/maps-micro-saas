/**
 * Booking from a shop's page (design boards 4 and 5): a sheet over the page
 * on a phone, the page's own panel on a laptop.
 *
 * Two steps. When: the visit, how many people, a day (a week at a time, the
 * whole month on a tap) and a time from the shop's real free times. Then a
 * short chat: the shop asks for a name and a phone number (remembered on this
 * phone after the first booking) and its own questions, one at a time,
 * answered by typing, tapping a choice or speaking; tapping an answer changes
 * it. The chat is a script, not a model. Nothing is booked until Book is
 * tapped. The booking goes over the shop's chat socket as one `book` frame and
 * comes back as one reply.
 *
 * Opened with ?time= a time tapped on the page or the map is already picked.
 * Opened with ?move= from Your bookings it changes that booking's time, in
 * the first step alone.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { addDays, format } from "date-fns";

import DepositCard, { type DepositAction } from "@/features/chat/DepositCard";
import type { TimelineItem, useWsChat } from "@/features/chat/useWsChat";
import { Ico } from "@/features/map/icons";
import { IN_APP, useBack, useSpeech, useSwipeClose } from "@/features/map/hooks";
import { areaOf } from "@/features/map/look";
import { moveReservation } from "@/lib/api/reservations";
import type { StorefrontAgent, StorefrontBusiness } from "@/lib/api/storefront";
import { calendarUrl, money } from "@/lib/format";
import { useSlots } from "@/lib/queries/storefront";

import DayPick from "./DayPick";
import { clockOf, dayLong, given, refusal, say, useLang, weekdayShort, type Lang } from "./lang";
import { readMe, writeMe, type Me } from "./me";
import { actionBlocked, closedOn, directionsHref, located, partOf, phoneOk } from "./rules";
import type { PageDoc, ServiceItem } from "./types";

type Chat = ReturnType<typeof useWsChat>;

interface Props {
  tenantId: string;
  business: StorefrontBusiness;
  page: PageDoc;
  agents: StorefrontAgent[];
  chat: Chat;
}

/** How far ahead a time can be booked. */
const AHEAD_DAYS = 60;
const PARTS = ["morning", "afternoon", "evening"] as const;

type Outcome =
  | { kind: "booking_confirmed"; slot: string; booking_id: string; at: number }
  | { kind: "booking_failed"; reason: string; at: number }
  | (DepositAction & { at: number });

/** One thing the shop asks in the chat. */
interface Ask {
  key: string;
  kind: "name" | "phone" | "q";
  text: string;
  optional: boolean;
  choices: string[];
}

/** The outcome of the booking sent when the timeline was `from` items long. */
function outcomeAfter(items: TimelineItem[], from: number): Outcome | null {
  for (let i = items.length - 1; i >= from; i--) {
    const it = items[i];
    if (it.kind !== "reply" || it.reply.role !== "say") continue;
    const a = (it.reply.content as { action?: Record<string, unknown> | null }).action;
    if (!a) continue;
    if (a.kind === "booking_confirmed") {
      return { kind: "booking_confirmed", slot: String(a.slot ?? ""), booking_id: String(a.booking_id ?? ""), at: i };
    }
    if (a.kind === "booking_failed") return { kind: "booking_failed", reason: String(a.reason ?? ""), at: i };
    if (a.kind === "collect_deposit") return { ...(a as unknown as DepositAction), at: i };
  }
  return null;
}

const peopleWords = (lang: Lang, n: number) => (n === 1 ? say(lang, "onePerson") : say(lang, "peopleCount", { n }));

export default function BookSheet({ tenantId, business: b, page, agents, chat }: Props) {
  const lang = useLang();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const moving = params.get("move");
  const wanted = params.get("time");

  const agent = agents.find((a) => a.books);
  const book = page.actions.find((a) => a.type === "book");
  const questions = useMemo(() => (book?.type === "book" ? book.questions : []), [book]);
  const services = useMemo<ServiceItem[]>(
    () => page.sections.flatMap((s) => (s.type === "services" && s.on ? s.data.items : [])),
    [page.sections],
  );
  const [last] = useState(() => addDays(new Date(), AHEAD_DAYS));

  const range = agent?.party ?? null;
  const fewest = Math.max(1, range?.[0] ?? 1);
  const most = Math.max(fewest, Math.min(range?.[1] ?? 1, 20));
  const askPeople = !moving && !!range && most > 1;

  const [step, setStep] = useState<"when" | "chat">("when");
  const [date, setDate] = useState(() => {
    if (wanted) return wanted.slice(0, 10);
    const open = Array.from({ length: AHEAD_DAYS }, (_, i) => addDays(new Date(), i)).find((d) => !closedOn(b, d));
    return format(open ?? new Date(), "yyyy-MM-dd");
  });
  const [time, setTime] = useState<string | null>(wanted);
  // Days skipped because they had no time left, until the customer picks one.
  const [hops, setHops] = useState(wanted ? -1 : 0);
  const [svc, setSvc] = useState(0);
  const [svcOpen, setSvcOpen] = useState(false);
  const [people, setPeople] = useState(() => Math.min(most, Math.max(fewest, agent?.vertical?.includes("restaurant") ? 2 : 1)));
  const [me, setMe] = useState<Me | null>(() => readMe());
  const [other, setOther] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string | null>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState<number | null>(null);
  const [offline, setOffline] = useState(false);
  const [moved, setMoved] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  // A deposit paid on this sheet: the booking it held is confirmed.
  const [paid, setPaid] = useState<string | null>(null);

  const service = services[svc]?.name ?? "";
  const slots = useSlots(tenantId, agent?.slug, date, service);
  const free = (slots.data?.slots ?? []).filter((s) => s.left > 0);
  // A picked time that has since been taken is no longer picked.
  const slot = time && free.some((s) => s.time === time) ? time : null;
  const fee = slots.data?.deposit_cents ?? 0;
  const feeText = fee > 0 && slots.data ? money(fee, slots.data.currency) : "";

  const outcome = sent === null ? null : outcomeAfter(chat.items, sent);
  const refused = sent !== null && !outcome ? chat.error : null;
  const pending = sent !== null && !outcome && !refused;
  const failure = outcome?.kind === "booking_failed" ? refusal(lang, outcome.reason)
    : refused ? refusal(lang, refused)
    : offline ? say(lang, "notConnected")
    : null;
  useEffect(() => {
    if (outcome) void qc.invalidateQueries({ queryKey: ["slots", tenantId] });
  }, [outcome, qc, tenantId]);
  // Late in the day, today has nothing left: open on the next day that has a
  // time. Set while rendering, as React adjusts state from what it just read.
  if (hops >= 0 && hops < 7 && slots.isSuccess && slots.data.date === date && free.length === 0) {
    const after = Array.from({ length: 14 }, (_, i) => addDays(new Date(`${date}T12:00:00`), i + 1)).find((d) => !closedOn(b, d));
    if (after && after <= last) {
      setHops(hops + 1);
      setDate(format(after, "yyyy-MM-dd"));
    }
  }

  /* ── the chat's script ── */
  const useMe = !!me && !other;
  const asks = useMemo<Ask[]>(() => [
    ...(useMe ? [] : [
      { key: "name", kind: "name" as const, text: say(lang, "askName"), optional: false, choices: [] },
      { key: "phone", kind: "phone" as const, text: say(lang, "askPhone", { name: b.name }), optional: false, choices: [] },
    ]),
    ...questions.map((q, i) => ({
      // "Age" on a form reads as "Age?" in a chat.
      key: `q${i}`, kind: "q" as const, text: /[?.!।:]$/.test(q.label.trim()) ? q.label : `${q.label}?`, optional: !q.required,
      choices: (q.choices ?? "").split(",").map((c) => c.trim()).filter(Boolean),
    })),
  ], [useMe, questions, lang, b.name]);
  const next = asks.find((a) => !(a.key in answers)) ?? null;
  const current = editing ? asks.find((a) => a.key === editing) ?? null : next;
  const shown = asks.slice(0, next ? asks.indexOf(next) + 1 : asks.length);
  const who: Me | null = useMe ? me
    : answers.name && answers.phone ? { name: answers.name, phone: answers.phone, email: me?.email ?? "" } : null;

  const answer = (value: string | null) => {
    if (!current) return;
    if (current.kind === "phone" && !phoneOk(value ?? "")) {
      setProblem(say(lang, "phoneShort"));
      return;
    }
    setAnswers((a) => ({ ...a, [current.key]: value }));
    setEditing(null);
    setDraft("");
    setProblem(null);
  };
  const speech = useSpeech(lang, (text) => setDraft(text));

  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const currentKey = current?.key ?? null;
  const typed = !!current && current.choices.length === 0;
  const outcomeKind = outcome?.kind ?? null;
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [step, currentKey, problem, sent, outcomeKind]);
  useEffect(() => {
    if (step === "chat" && typed) inputRef.current?.focus({ preventScroll: true });
  }, [step, currentKey, typed]);

  const day = new Date(`${date}T12:00:00`);
  const dayShort = `${weekdayShort(lang, day)} ${day.getDate()}`;
  const back = useBack();
  const close = () => back(moving ? "/bookings" : `/${tenantId}`);
  const { sheet, scrim, zone, close: slideOut } = useSwipeClose(close);

  const send = () => {
    if (!slot || !agent || !who) return;
    if (who.email.includes("@")) chat.sendContact(who.email);
    const ok = chat.sendBook({
      slot,
      agent: agent.slug,
      name: who.name,
      phone: who.phone,
      service: service || undefined,
      ...(askPeople ? { party_size: people } : {}),
      answers: questions.map((q, i) => ({ label: q.label, answer: (answers[`q${i}`] ?? "").trim() })).filter((a) => a.answer),
    });
    setOffline(!ok);
    setSent(ok ? chat.items.length : null);
    // The phone's own details are kept; a booking for someone else does not replace them.
    if (ok && !me) {
      writeMe(who);
      setMe(who);
    }
  };

  const move = async () => {
    if (!slot || !moving) return;
    setMoveError(null);
    try {
      await moveReservation(tenantId, moving, slot);
      setMoved(slot);
      void qc.invalidateQueries({ queryKey: ["reservations"] });
      window.setTimeout(() => nav("/bookings", { replace: true }), 1200);
    } catch (e) {
      setMoveError(refusal(lang, e instanceof Error ? e.message : String(e)));
    }
  };

  const deposit = outcome?.kind === "collect_deposit" ? outcome : null;
  const confirmed = outcome?.kind === "booking_confirmed" ? outcome
    : deposit && paid === deposit.booking_id ? { slot: deposit.slot, booking_id: deposit.booking_id } : null;
  const chatting = step === "chat" && !moving && !confirmed && !deposit;
  const title = confirmed ? say(lang, "yourVisit") : moving ? say(lang, "changeTimeTitle") : chatting ? b.name : given(lang, book?.label ?? "Book");
  const when = slot ? `${dayShort}, ${clockOf(new Date(slot))}` : "";
  // One person is what a visit is unless said otherwise; the chat's header names more.
  const sub = chatting ? [when, askPeople && people > 1 && peopleWords(lang, people), service].filter(Boolean).join(", ")
    : [b.name, areaOf(b.address)].filter(Boolean).join(", ");

  const groups = PARTS.map((p) => [p, free.filter((s) => partOf(s.time) === p)] as const).filter(([, l]) => l.length > 0);
  const ready = !!slot && !current && !!who && !pending && chat.status === "connected";

  return (
    <>
      <div className="modal-scrim" ref={scrim} onClick={slideOut} />
      <div className="p modal" ref={sheet} role="dialog" aria-modal="true" aria-labelledby="book-title">
        <div className="sw-zone" {...zone}>
        <div className="grab" />
        <div className="modal-head">
          {chatting && (
            <button className="ibtn" type="button" aria-label={say(lang, "changeTimeTitle")} onClick={() => setStep("when")} style={{ marginLeft: -12 }}>
              <Ico name="back" size={22} sw={2.4} style={{ color: "var(--accent)" }} />
            </button>
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 className={chatting ? "t-head one" : "t-title"} id="book-title">{title}</h1>
            <p className="t-sub">{sub}</p>
          </div>
          <button className="ibtn" type="button" aria-label={say(lang, "cancel")} onClick={slideOut}>
            <span className="close-dot"><Ico name="close" size={14} sw={2.8} /></span>
          </button>
        </div>
        </div>

        {confirmed ? (
          <Booked b={b} slot={confirmed.slot} bookingId={confirmed.booking_id} service={service}
            people={askPeople && people > 1 ? peopleWords(lang, people) : ""} answers={questions.map((q, i) => [q.label, answers[`q${i}`] ?? ""])}
            ask={page.actions.some((a) => a.type === "ask" && !actionBlocked(a, b, agents)) ? `/${tenantId}/ask` : ""}
            onDone={() => nav("/", { replace: true })} />
        ) : deposit ? (
          <div className="modal-body" style={{ padding: "4px 16px 28px", display: "flex", flexDirection: "column", gap: 12 }}>
            <p className="t-sub" style={{ color: "var(--ink)" }}>{say(lang, "depositIntro", { name: b.name })}</p>
            <DepositCard action={deposit} tenantId={tenantId} onConfirmed={setPaid} />
          </div>
        ) : chatting ? (
          <>
            <div className="modal-body bk-log" ref={logRef}>
              <div className="msgs" aria-live="polite">
                {useMe && me && (
                  <div className="msg them">
                    {say(lang, "bookingForMe", { name: me.name, phone: me.phone })}
                    {sent === null && (
                      <span className="bk-choices">
                        <button className="pill" type="button" onClick={() => setOther(true)}>{say(lang, "someoneElse")}</button>
                      </span>
                    )}
                  </div>
                )}
                {shown.map((a) => {
                  const open = current?.key === a.key;
                  const said = a.key in answers && !open;
                  return (
                    <Fragment key={a.key}>
                      <div className="msg them new">
                        {a.text}{a.optional && <span className="bk-opt"> {say(lang, "optional")}</span>}
                        {open && (a.choices.length > 0 || a.optional) && (
                          <span className="bk-choices">
                            {a.choices.map((c) => <button key={c} className="pill" type="button" onClick={() => answer(c)}>{c}</button>)}
                            {a.optional && <button className="pill" type="button" onClick={() => answer(null)}>{say(lang, "skipWord")}</button>}
                          </span>
                        )}
                      </div>
                      {said && (
                        <button className="msg mine new bk-mine" type="button" disabled={pending}
                          aria-label={`${a.text}: ${answers[a.key] ?? say(lang, "skipped")}. ${say(lang, "changeAnswer")}`}
                          onClick={() => { setEditing(a.key); setDraft(answers[a.key] ?? ""); setProblem(null); }}>
                          {answers[a.key] ?? <span style={{ opacity: 0.8 }}>{say(lang, "skipped")}</span>}
                        </button>
                      )}
                    </Fragment>
                  );
                })}
                {problem && <div className="msg them new">{problem}</div>}
                {!slot && !slots.isPending ? (
                  <div className="msg them new">
                    {say(lang, "timeGone")}
                    <span className="bk-choices">
                      <button className="pill" type="button" onClick={() => { setStep("when"); setTime(null); setSent(null); }}>{say(lang, "pickAnotherTime")}</button>
                    </span>
                  </div>
                ) : !current && !failure && (
                  <div className="msg them new">{say(lang, "allSet", { name: b.name })}</div>
                )}
                {failure && slot && <div className="msg them new" role="alert">{say(lang, "failed", { reason: failure })}</div>}
              </div>
            </div>

            <div className="glass thick modal-foot">
              {current ? (
                <form className="bk-bar" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) answer(draft.trim()); }}>
                  <input ref={inputRef} value={draft} onChange={(e) => setDraft(e.target.value)} enterKeyHint="send"
                    aria-label={current.text}
                    placeholder={speech.listening ? say(lang, "listening")
                      : say(lang, current.kind === "name" ? "yourName" : current.kind === "phone" ? "phone" : "typeAnswer")}
                    inputMode={current.kind === "phone" ? "tel" : "text"}
                    autoComplete={current.kind === "name" ? "name" : current.kind === "phone" ? "tel" : "off"} />
                  {draft.trim() || !speech.supported ? (
                    <button className="gbtn bk-send" type="submit" aria-label={say(lang, "sendWord")} disabled={!draft.trim()}>
                      <Ico name="send" size={20} sw={2.2} />
                    </button>
                  ) : (
                    <button className="gbtn bk-send" type="button" aria-label={say(lang, "speakInstead")} aria-pressed={speech.listening} onClick={speech.listen}>
                      <Ico name="mic" size={21} />
                    </button>
                  )}
                </form>
              ) : (
                <>
                  <button className="btn primary wide" type="button" disabled={!ready} onClick={send}>
                    {pending ? say(lang, "booking") : slot ? say(lang, "bookAt", { day: dayShort, time: clockOf(new Date(slot)) }) : say(lang, "pickTime")}
                  </button>
                  <p className="t-foot" style={{ textAlign: "center" }}>
                    {chat.status !== "connected" ? say(lang, "connecting")
                      : feeText ? say(lang, "depositNote", { amount: feeText }) : say(lang, "payThereCancel")}
                  </p>
                </>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="modal-body" style={{ padding: "4px 16px 24px", display: "flex", flexDirection: "column", gap: 22 }}>
              {moveError && <p className="alert" role="alert">{say(lang, "failed", { reason: moveError })}</p>}
              {moved && <p className="alert" role="status" style={{ background: "var(--accent-soft)", color: "var(--accent-ink)" }}>{say(lang, "movedTo", { day: dayShort, time: clockOf(new Date(moved)) })}</p>}

              {!moving && services.length > 0 && (
                <section aria-label={say(lang, "visitWord")} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div className="bk-row">
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span className="t-head" style={{ display: "block" }}>{services[svc].name}</span>
                      {(services[svc].note || services[svc].price || feeText) && (
                        <span className="t-foot">{[services[svc].note, services[svc].price, feeText && say(lang, "feeShort", { amount: feeText })].filter(Boolean).join(", ")}</span>
                      )}
                    </span>
                    {services.length > 1 && (
                      <button type="button" className="bk-link" onClick={() => setSvcOpen((o) => !o)} aria-expanded={svcOpen}>
                        {say(lang, svcOpen ? "doneWord" : "change")}
                      </button>
                    )}
                  </div>
                  {svcOpen && (
                    <div className="pills sheet-body" role="radiogroup" aria-label={say(lang, "visitWord")}>
                      {services.map((v, i) => (
                        <button key={i} className={i === svc ? "pill on" : "pill"} type="button" role="radio" aria-checked={i === svc} onClick={() => setSvc(i)}>
                          {[v.name, v.price].filter(Boolean).join(", ")}
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {askPeople && (
                <section className="bk-row" aria-labelledby="h-people">
                  <h2 className="t-head" id="h-people" style={{ flex: 1 }}>{say(lang, "people")}</h2>
                  <div className="stepper">
                    <button type="button" aria-label={say(lang, "fewerPeople")} disabled={people <= fewest} onClick={() => setPeople(people - 1)}>
                      <Ico name="minus" size={18} sw={2.4} />
                    </button>
                    <output aria-live="polite" aria-label={peopleWords(lang, people)}>{people}</output>
                    <button type="button" aria-label={say(lang, "morePeople")} disabled={people >= most} onClick={() => setPeople(people + 1)}>
                      <Ico name="plus" size={18} sw={2.4} />
                    </button>
                  </div>
                </section>
              )}

              <section aria-label={say(lang, "day")}>
                <DayPick lang={lang} value={date} last={last} closed={(d) => closedOn(b, d)}
                  onPick={(iso) => { setHops(-1); if (iso !== date) { setDate(iso); setTime(null); } }} />
              </section>

              <section aria-labelledby="h-time" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <h2 className="t-head" id="h-time" style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <span>{say(lang, "timeWord")}</span>
                  <span className="t-foot" style={{ fontWeight: 400 }}>{dayLong(lang, day)}</span>
                </h2>
                {slots.isError ? (
                  <p className="t-sub">{say(lang, "timesFailed")}</p>
                ) : slots.isPending ? (
                  <div style={{ height: 96, borderRadius: 14, background: "var(--bg)" }} aria-busy />
                ) : free.length === 0 ? (
                  <p className="t-sub">{say(lang, date === format(new Date(), "yyyy-MM-dd") ? "noTimesToday" : "noTimesDay")}</p>
                ) : groups.map(([part, list]) => (
                  <div key={part} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {groups.length > 1 && <p className="t-foot" id={`h-${part}`}>{say(lang, part)}</p>}
                    <div role="radiogroup" aria-labelledby={groups.length > 1 ? `h-time h-${part}` : "h-time"} className="bk-times">
                      {list.map((s) => (
                        <button key={s.time} className={s.time === slot ? "pill on" : "pill free"} type="button" role="radio" aria-checked={s.time === slot}
                          onClick={() => setTime(s.time)}>
                          {clockOf(new Date(s.time))}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </section>
            </div>

            <div className="glass thick modal-foot">
              <button className="btn primary wide" type="button" disabled={!slot || (!!moving && !!moved)}
                onClick={moving ? () => void move() : () => setStep("chat")}>
                {!slot ? say(lang, "pickTime")
                  : moving ? say(lang, "moveTo", { day: dayShort, time: clockOf(new Date(slot)) })
                  : `${say(lang, "continueWord")}, ${when}`}
              </button>
              <p className="t-foot" style={{ textAlign: "center" }}>{say(lang, moving ? "nothingUntilMove" : "nothingUntilBook")}</p>
            </div>
          </>
        )}
      </div>
    </>
  );
}

function Booked({ b, slot, bookingId, service, people, answers, ask, onDone }: {
  b: StorefrontBusiness; slot: string; bookingId: string; service?: string; people: string;
  answers: [string, string][];
  /** The shop's Ask chat, "" when it has none. */
  ask: string;
  onDone: () => void;
}) {
  const lang = useLang();
  const when = new Date(slot);
  const cal = calendarUrl(b.name, slot, b.address);
  const given_ = answers.filter(([, v]) => v.trim());
  // A customer who asked something in the booking's chat gets it into the
  // shop's Ask chat, ready to send: the booking only carries it as a note.
  const asked = given_.map(([, v]) => v.trim()).find((v) => /[?？]$/.test(v)) ?? "";
  return (
    <div className="modal-body sheet-body" style={{ padding: "12px 16px 28px", display: "flex", flexDirection: "column", gap: 20 }}>
      <div role="status" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10, paddingTop: 8, textAlign: "center" }}>
        <svg width="64" height="64" viewBox="0 0 56 56" fill="none" role="img" aria-label={say(lang, "bookedWord")} style={{ color: "var(--accent)" }}>
          <circle className="tick-ring" cx="28" cy="28" r="24" stroke="currentColor" strokeWidth="3" transform="rotate(-90 28 28)" />
          <path className="tick-mark" d="M18 28.5l7 7 13-14" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <p className="t-name">{say(lang, "bookedWord")}</p>
        <p className="t-head" style={{ fontWeight: 500 }}>{dayLong(lang, when)}, {clockOf(when)}</p>
      </div>
      <div className="group" style={{ background: "var(--bg)" }}>
        <div className="line"><span style={{ flex: 1 }} className="t-head">{b.name}</span><span className="t-foot">#{bookingId.slice(-6)}</span></div>
        {(service || people) && <div className="line"><span style={{ flex: 1 }}>{[service, people].filter(Boolean).join(", ")}</span></div>}
        {given_.map(([q, a]) => (
          <div className="line" key={q}><span style={{ flex: 1 }}>{q}</span><span className="t-sub">{a}</span></div>
        ))}
        {b.address && <div className="line"><span style={{ flex: 1 }}>{b.address}</span></div>}
      </div>
      <p className="t-sub">{say(lang, "inYourBookings")}</p>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {located(b) && <a className="btn primary wide" href={directionsHref(b)} target="_blank" rel="noreferrer">{say(lang, "directions")}</a>}
        {cal && <a className="btn plain wide" href={cal} target="_blank" rel="noreferrer">{say(lang, "addToCalendar")}</a>}
        {ask && (
          <Link className="btn plain wide" to={asked ? `${ask}?q=${encodeURIComponent(asked)}` : ask} state={IN_APP}>
            {say(lang, "askShop", { name: b.name })}
          </Link>
        )}
        <button type="button" onClick={onDone} style={{ minHeight: 44, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 15, fontWeight: 600, color: "var(--ink-2)" }}>
          {say(lang, "doneWord")}
        </button>
      </div>
    </div>
  );
}
