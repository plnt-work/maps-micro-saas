/**
 * Booking from a shop's page (design boards 4 and 5): a sheet over the page.
 *
 * The visit, a day (closed days are greyed), a time from the shop's real free
 * times, the shop's own questions (answers to tap where the owner gave them,
 * otherwise typed or spoken), and who it is for. Nothing is booked until Book
 * is tapped. The booking goes over the shop's chat socket as one `book` frame
 * and comes back as one reply; no model reads or writes anything on the way.
 *
 * Opened with ?time= a time tapped on the page or the map is already picked.
 * Opened with ?move= from Your bookings it changes that booking's time.
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { addDays, format } from "date-fns";

import DepositCard, { type DepositAction } from "@/features/chat/DepositCard";
import type { TimelineItem, useWsChat } from "@/features/chat/useWsChat";
import { Ico } from "@/features/map/icons";
import { useBack, useSpeech } from "@/features/map/hooks";
import { areaOf } from "@/features/map/look";
import { moveReservation } from "@/lib/api/reservations";
import type { StorefrontAgent, StorefrontBusiness } from "@/lib/api/storefront";
import { calendarUrl, money } from "@/lib/format";
import { useSlots } from "@/lib/queries/storefront";

import { clockOf, dayLong, given, refusal, say, useLang, weekdayShort } from "./lang";
import { readMe, writeMe, type Me } from "./me";
import { directionsHref, located } from "./rules";
import type { PageDoc, ServiceItem } from "./types";

type Chat = ReturnType<typeof useWsChat>;

interface Props {
  tenantId: string;
  business: StorefrontBusiness;
  page: PageDoc;
  agents: StorefrontAgent[];
  chat: Chat;
}

type Outcome =
  | { kind: "booking_confirmed"; slot: string; booking_id: string; at: number }
  | { kind: "booking_failed"; reason: string; at: number }
  | (DepositAction & { at: number });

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

/** A day is closed when the weekly hours open on none of it, or the owner
 *  marked it as a day off. A shop with no hours on file is open every day. */
function closedOn(b: StorefrontBusiness, d: Date): boolean {
  if ((b.closed_dates ?? []).includes(format(d, "yyyy-MM-dd"))) return true;
  const periods = b.hours?.periods ?? [];
  if (periods.length === 0) return false;
  return !periods.some((p) => p.open?.day === d.getDay() || !p.close);
}

export default function BookSheet({ tenantId, business: b, page, agents, chat }: Props) {
  const lang = useLang();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const moving = params.get("move");
  const wanted = params.get("time");

  const agent = agents.find((a) => a.books);
  const book = page.actions.find((a) => a.type === "book");
  const questions = book?.type === "book" ? book.questions : [];
  const services = useMemo<ServiceItem[]>(
    () => page.sections.flatMap((s) => (s.type === "services" && s.on ? s.data.items : [])),
    [page.sections],
  );

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(new Date(), i)), []);
  const [date, setDate] = useState(() => (wanted ? wanted.slice(0, 10) : format(days.find((d) => !closedOn(b, d)) ?? days[0], "yyyy-MM-dd")));
  const [time, setTime] = useState<string | null>(wanted);
  const [svc, setSvc] = useState(0);
  const [svcOpen, setSvcOpen] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [me, setMe] = useState<Me | null>(() => readMe());
  const [editMe, setEditMe] = useState(() => !readMe());
  const [name, setName] = useState(() => readMe()?.name ?? "");
  const [phone, setPhone] = useState(() => readMe()?.phone ?? "");
  const [email, setEmail] = useState(() => readMe()?.email ?? "");
  const [sent, setSent] = useState<number | null>(null);
  const [offline, setOffline] = useState(false);
  const [moved, setMoved] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  // A deposit paid on this sheet: the booking it held is confirmed.
  const [paid, setPaid] = useState<string | null>(null);

  const slots = useSlots(tenantId, agent?.slug, date);
  const free = (slots.data?.slots ?? []).filter((s) => s.left > 0);
  // A picked time that has since been taken is no longer picked.
  const slot = time && free.some((s) => s.time === time) ? time : null;

  const outcome = sent === null ? null : outcomeAfter(chat.items, sent);
  const refused = sent !== null && !outcome ? chat.error : null;
  const pending = sent !== null && !outcome && !refused;
  const failure = outcome?.kind === "booking_failed" ? refusal(lang, outcome.reason)
    : refused ? refusal(lang, refused)
    : offline ? say(lang, "notConnected")
    : moveError;
  useEffect(() => {
    if (outcome) void qc.invalidateQueries({ queryKey: ["slots", tenantId] });
  }, [outcome, qc, tenantId]);

  const speech = useSpeech(lang, (text) => {
    if (asking) setAnswers((a) => ({ ...a, [asking]: text }));
    setAsking(null);
  });

  const missing = questions.find((q) => q.required && !(answers[q.label] ?? "").trim());
  const who = editMe ? { name: name.trim(), phone: phone.trim(), email: email.trim() } : me;
  const phoneOk = (who?.phone ?? "").replace(/\D/g, "").length >= 8;
  const whoOk = !!who?.name && phoneOk;
  const day = new Date(`${date}T12:00:00`);
  const dayShort = `${weekdayShort(lang, day)} ${day.getDate()}`;

  const back = useBack();
  const close = () => back(moving ? "/bookings" : `/${tenantId}`);

  const send = () => {
    if (!slot || !agent || !who) return;
    if (who.email.includes("@")) chat.sendContact(who.email);
    const ok = chat.sendBook({
      slot,
      agent: agent.slug,
      name: who.name,
      phone: who.phone,
      service: services[svc]?.name || undefined,
      answers: questions.map((q) => ({ label: q.label, answer: (answers[q.label] ?? "").trim() })).filter((a) => a.answer),
    });
    setOffline(!ok);
    setSent(ok ? chat.items.length : null);
    if (ok) {
      writeMe(who);
      setMe(who);
      setEditMe(false);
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
  const title = confirmed ? say(lang, "yourVisit") : moving ? say(lang, "changeTimeTitle") : given(lang, book?.label ?? "Book");

  const cta = !slot ? say(lang, "pickTime")
    : moving ? say(lang, "moveTo", { day: dayShort, time: clockOf(new Date(slot)) })
    : missing ? say(lang, "answerQuestion", { name: b.name })
    : !whoOk ? say(lang, "addDetails")
    : pending ? say(lang, "booking")
    : say(lang, "bookAt", { day: dayShort, time: clockOf(new Date(slot)) });
  const ready = !!slot && (moving ? !moved : !missing && whoOk && !pending && chat.status === "connected");
  const note = moving ? say(lang, "nothingUntilMove")
    : chat.status !== "connected" ? say(lang, "connecting")
    : ready ? ((slots.data?.deposit_cents ?? 0) > 0
      ? say(lang, "depositNote", { amount: money(slots.data!.deposit_cents, slots.data!.currency) })
      : say(lang, "payThereCancel"))
    : say(lang, "nothingUntilBook");

  return (
    <>
      <div className="modal-scrim" onClick={close} />
      <div className="p modal" role="dialog" aria-modal="true" aria-labelledby="book-title">
        <div className="grab" />
        <div className="modal-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 className="t-title" id="book-title">{title}</h1>
            <p className="t-sub">{[b.name, areaOf(b.address)].filter(Boolean).join(", ")}</p>
          </div>
          <button className="ibtn" type="button" aria-label={say(lang, "cancel")} onClick={close}>
            <span className="close-dot"><Ico name="close" size={14} sw={2.8} /></span>
          </button>
        </div>

        {confirmed ? (
          <Booked b={b} slot={confirmed.slot} bookingId={confirmed.booking_id} service={services[svc]?.name} answers={answers} onDone={() => nav("/", { replace: true })} />
        ) : deposit ? (
          <div className="modal-body" style={{ padding: "4px 16px 28px", display: "flex", flexDirection: "column", gap: 12 }}>
            <p className="t-sub" style={{ color: "var(--ink)" }}>{say(lang, "depositIntro", { name: b.name })}</p>
            <DepositCard action={deposit} tenantId={tenantId} onConfirmed={setPaid} />
          </div>
        ) : (
          <>
            <div className="modal-body" style={{ padding: "4px 16px 170px", display: "flex", flexDirection: "column", gap: 24 }}>
              {failure && <p className="alert" role="alert">{say(lang, "failed", { reason: failure })}</p>}
              {moved && <p className="alert" role="status" style={{ background: "var(--accent-soft)", color: "var(--accent-ink)" }}>{say(lang, "movedTo", { day: dayShort, time: clockOf(new Date(moved)) })}</p>}

              {!moving && services.length > 0 && (
                <section aria-label={say(lang, "visitWord")} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 12, minHeight: 48, padding: "0 4px 0 16px", borderRadius: 16, background: "var(--bg)" }}>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span className="t-head" style={{ display: "block" }}>{services[svc].name}</span>
                      {(services[svc].note || services[svc].price) && (
                        <span className="t-foot">{[services[svc].note, services[svc].price].filter(Boolean).join(", ")}</span>
                      )}
                    </span>
                    {services.length > 1 && (
                      <button type="button" onClick={() => setSvcOpen((o) => !o)} aria-expanded={svcOpen} style={{ minHeight: 44, padding: "0 12px", fontSize: 15, fontWeight: 600, color: "var(--accent)" }}>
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

              <section aria-labelledby="h-day" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <h2 className="t-head" id="h-day">{say(lang, "day")}</h2>
                <div className="hscroll" role="radiogroup" aria-labelledby="h-day" style={{ margin: "0 -16px", padding: "0 16px" }}>
                  {days.map((d, i) => {
                    const iso = format(d, "yyyy-MM-dd");
                    const off = closedOn(b, d);
                    const on = iso === date;
                    return (
                      <button key={iso} type="button" role="radio" aria-checked={on} disabled={off} className={on ? "day-btn on" : "day-btn"}
                        onClick={() => { setDate(iso); setTime(null); }}>
                        <span className="w">{i === 0 ? say(lang, "today") : weekdayShort(lang, d)}</span>
                        <span className="n">{d.getDate()}</span>
                        <span className="c">{off ? say(lang, "closed") : ""}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section aria-labelledby="h-time" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <h2 className="t-head" id="h-time" style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>{say(lang, "timeWord")}</span>
                  <span className="t-foot" style={{ fontWeight: 400 }}>{dayLong(lang, day)}</span>
                </h2>
                {slots.isError ? (
                  <p className="t-sub">{say(lang, "timesFailed")}</p>
                ) : slots.isPending ? (
                  <div style={{ height: 96, borderRadius: 14, background: "var(--bg)" }} aria-busy />
                ) : free.length === 0 ? (
                  <p className="t-sub">{say(lang, date === format(new Date(), "yyyy-MM-dd") ? "noTimesToday" : "noTimesDay")}</p>
                ) : (
                  <div role="radiogroup" aria-labelledby="h-time" style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
                    {free.map((s) => (
                      <button key={s.time} className={s.time === slot ? "pill on" : "pill free"} type="button" role="radio" aria-checked={s.time === slot}
                        onClick={() => setTime(s.time)} style={{ height: 44, padding: 0 }}>
                        {clockOf(new Date(s.time))}
                      </button>
                    ))}
                  </div>
                )}
              </section>

              {!moving && questions.length > 0 && (
                <section aria-labelledby="h-asks" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <h2 className="t-head" id="h-asks">{say(lang, "asks", { name: b.name })}</h2>
                  {questions.map((q, qi) => {
                    const choices = (q.choices ?? "").split(",").map((c) => c.trim()).filter(Boolean);
                    const id = `q-${qi}`;
                    const value = answers[q.label] ?? "";
                    return (
                      <div key={q.label} style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: qi ? 6 : 0 }}>
                        <label htmlFor={choices.length ? undefined : id} id={`${id}-l`} className="t-sub" style={{ color: "var(--ink)" }}>
                          {q.label} {!q.required && <span style={{ color: "var(--ink-2)" }}>{say(lang, "optional")}</span>}
                        </label>
                        {choices.length ? (
                          <div className="pills" role="radiogroup" aria-labelledby={`${id}-l`}>
                            {choices.map((c) => (
                              <button key={c} className={value === c ? "pill on" : "pill"} type="button" role="radio" aria-checked={value === c}
                                onClick={() => setAnswers((a) => ({ ...a, [q.label]: c }))}>
                                {c}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="in-field">
                            <input id={id} value={value} placeholder={asking === q.label && speech.listening ? say(lang, "listening") : ""}
                              onChange={(e) => setAnswers((a) => ({ ...a, [q.label]: e.target.value }))} />
                            {speech.supported && (
                              <button className={asking === q.label && speech.listening ? "ibtn mic on" : "ibtn mic"} type="button"
                                aria-label={say(lang, "speakInstead")} aria-pressed={asking === q.label && speech.listening}
                                onClick={() => { setAsking(q.label); speech.listen(); }}>
                                <Ico name="mic" size={20} />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </section>
              )}

              {!moving && (
                <section aria-labelledby="h-for" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <h2 className="t-head" id="h-for">{say(lang, "bookingFor")}</h2>
                  {!editMe && me ? (
                    <div style={{ display: "flex", alignItems: "center", gap: 12, minHeight: 64, padding: "0 4px 0 12px", borderRadius: 16, background: "var(--bg)" }}>
                      <span aria-hidden className="av" style={{ width: 40, height: 40, background: "var(--surface)", fontSize: 15 }}>
                        {me.name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase()}
                      </span>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span className="t-head" style={{ display: "block" }}>{me.name}</span>
                        <span className="t-foot">{me.phone}</span>
                      </span>
                      <button type="button" onClick={() => setEditMe(true)} style={{ minHeight: 44, padding: "0 12px", fontSize: 15, fontWeight: 600, color: "var(--accent)" }}>
                        {say(lang, "change")}
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="group" style={{ background: "var(--bg)" }}>
                        <label className="line"><span style={{ flex: "none", width: 64 }}>{say(lang, "nameWord")}</span>
                          <input className="line-in" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
                        <label className="line"><span style={{ flex: "none", width: 64 }}>{say(lang, "phoneWord")}</span>
                          <input className="line-in" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" /></label>
                        <label className="line"><span style={{ flex: "none", width: 64 }}>{say(lang, "emailWord")}</span>
                          <input className="line-in" value={email} onChange={(e) => setEmail(e.target.value)} inputMode="email" autoComplete="email" placeholder={say(lang, "optional")} /></label>
                      </div>
                      <p className="t-foot" style={{ padding: "0 4px" }}>{say(lang, "phoneWhy", { name: b.name })} {say(lang, "detailsGo", { name: b.name })}</p>
                    </>
                  )}
                </section>
              )}
            </div>

            <div className="glass thick modal-foot">
              <button className="btn primary wide" type="button" disabled={!ready} onClick={moving ? () => void move() : send}>{cta}</button>
              <p className="t-foot" style={{ textAlign: "center" }}>{note}</p>
            </div>
          </>
        )}
      </div>
    </>
  );
}

function Booked({ b, slot, bookingId, service, answers, onDone }: {
  b: StorefrontBusiness; slot: string; bookingId: string; service?: string; answers: Record<string, string>; onDone: () => void;
}) {
  const lang = useLang();
  const when = new Date(slot);
  const cal = calendarUrl(b.name, slot, b.address);
  const given_ = Object.entries(answers).filter(([, v]) => v.trim());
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
        {service && <div className="line"><span style={{ flex: 1 }}>{service}</span></div>}
        {given_.map(([q, a]) => (
          <div className="line" key={q}><span style={{ flex: 1 }}>{q}</span><span className="t-sub">{a}</span></div>
        ))}
        {b.address && <div className="line"><span style={{ flex: 1 }}>{b.address}</span></div>}
      </div>
      <p className="t-sub">{say(lang, "inYourBookings")}</p>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {located(b) && <a className="btn primary wide" href={directionsHref(b)} target="_blank" rel="noreferrer">{say(lang, "directions")}</a>}
        {cal && <a className="btn plain wide" href={cal} target="_blank" rel="noreferrer">{say(lang, "addToCalendar")}</a>}
        <button type="button" onClick={onDone} style={{ minHeight: 44, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 15, fontWeight: 600, color: "var(--ink-2)" }}>
          {say(lang, "doneWord")}
        </button>
      </div>
    </div>
  );
}
