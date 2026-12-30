/**
 * Today (design board 9): the day's visits in order, split as the shop's
 * hours split the day, with the free times between them and a line at now.
 * A part of the day that is over folds into one line ("4 came, 1 did not
 * come"); a visit gone by that is not marked yet stays out, in warm, asking
 * once whether the person came. At the top: visits, free times left, and the
 * questions the helper is waiting on the owner for (warm while one waits).
 *
 * A visit opens a sheet: what they booked and what they told the shop, Call,
 * Move to a free time, Cancel (the customer is emailed). The plus, or a free
 * time, adds a walk in.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";

import {
  addBooking, cancelBooking, listBookings, markVisit, moveBooking, replyInChat, type Booking, type ChatRow,
} from "@/lib/api/admin-v2";
import { useBusiness, usePatchBusiness } from "@/lib/queries/admin";
import { useSlots, useStorefront } from "@/lib/queries/storefront";
import { clock, dayPeriods } from "@/features/page/hours";
import { dayLong } from "@/features/page/lang";
import { Ico } from "@/features/map/icons";
import { useToast } from "@/features/map/hooks";
import { shareLink } from "@/features/map/look";

import GoLive from "./GoLive";
import { Sheet } from "./OwnerApp";
import { firstName, partyWords, phoneWords, useChats, useDesk, useOwner } from "./owner";

const minuteOf = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
const iso = (day: string, m: number) => `${day}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00`;
const who = (b: Booking) => b.customer_name || (b.customer_phone ? phoneWords(b.customer_phone) : "Walk in");

/** The service and the answers the customer gave, from the booking's notes. */
function told(notes?: string | null): { service: string; answers: { q: string; a: string }[] } {
  let service = "";
  const answers: { q: string; a: string }[] = [];
  for (const line of (notes ?? "").split("\n")) {
    if (line.startsWith("For: ")) service = line.slice(5).trim();
    else if (line.includes(": ")) answers.push({ q: line.slice(0, line.indexOf(": ")), a: line.slice(line.indexOf(": ") + 2) });
  }
  return { service, answers };
}

type Row =
  | { kind: "bk"; b: Booking; m: number }
  | { kind: "free"; m: number; text: string }
  | { kind: "now" }
  | { kind: "done"; text: string };

type Open = { sheet: "bk"; id: string; mode: "view" | "move" | "cancel" } | { sheet: "walk"; at: string | null } | { sheet: "ask" } | null;

export default function Today() {
  const { tenantId } = useOwner();
  const qc = useQueryClient();
  const [toast, showToast] = useToast();
  const [open, setOpen] = useState<Open>(null);
  const [shown, setShown] = useState<Set<number>>(new Set());
  const desk = useDesk();
  // On a laptop the question waiting for an answer shows at the side until put away.
  const [askHidden, setAskHidden] = useState(false);

  const now = new Date();
  const day = format(now, "yyyy-MM-dd");
  const nowM = now.getHours() * 60 + now.getMinutes();
  const store = useStorefront(tenantId);
  const b = store.data?.business;
  const page = store.data?.page;
  const agent = store.data?.agents.find((a) => a.books)?.slug;
  const slots = useSlots(tenantId, agent, day, "", true);
  const list = useQuery({ queryKey: ["owner-bookings", tenantId], queryFn: () => listBookings(tenantId), refetchInterval: 60_000 });
  const chats = useChats(tenantId);

  const visits = (list.data?.bookings ?? [])
    .filter((x) => x.slot.startsWith(day) && (x.status === "confirmed" || x.status === "no_show"))
    .sort((x, y) => x.slot.localeCompare(y.slot));
  const all = slots.data?.slots ?? [];
  const leftAt = new Map(all.map((s) => [minuteOf(s.time), s.left]));
  const times = all.map((s) => minuteOf(s.time)).sort((x, y) => x - y);
  const free = all.filter((s) => s.left > 0 && minuteOf(s.time) > nowM).map((s) => minuteOf(s.time)).sort((x, y) => x - y);
  const waiting = (chats.data?.chats ?? []).filter((c) => c.waiting).sort((x, y) => x.waiting!.ts - y.waiting!.ts);
  const services = (page?.sections ?? []).flatMap((s) => (s.type === "services" && s.on ? s.data.items : []));
  const toMark = (x: Booking) => x.status === "confirmed" && !x.came && minuteOf(x.slot) < nowM;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["owner-bookings", tenantId] });
    void qc.invalidateQueries({ queryKey: ["slots", tenantId] });
  };
  const act = useMutation({
    mutationFn: (job: () => Promise<unknown>) => job(),
    onSuccess: refresh,
    onError: (e) => showToast(e instanceof Error && e.message ? e.message : "That did not go through. Try again."),
  });
  const run = (job: () => Promise<unknown>, said: string) => act.mutate(job, { onSuccess: () => { setOpen(null); showToast(said); } });
  const mark = (x: Booking, outcome: "came" | "no_show") =>
    run(() => markVisit(tenantId, x.booking_id, outcome), outcome === "came" ? `${who(x)} came` : "Marked as did not come");

  /* ── the day, part by part ── */
  const periods = dayPeriods(b?.hours, now);
  const parts = (periods.length ? periods : [[0, 24 * 60] as [number, number]]).map(([from, to], p) => {
    const inside = (m: number) => m >= from && m < to;
    const here = visits.filter((x) => inside(minuteOf(x.slot)));
    const rows: Row[] = [];
    if (to <= nowM && !shown.has(p)) {
      const came = here.filter((x) => x.came).length;
      const missed = here.filter((x) => x.status === "no_show").length;
      rows.push({ kind: "done", text: here.length ? [`${came} came`, missed ? `${missed} did not come` : ""].filter(Boolean).join(", ") : "No visits" });
      for (const x of here) if (toMark(x)) rows.push({ kind: "bk", b: x, m: minuteOf(x.slot) });
    } else {
      const at = [...new Set([...here.map((x) => minuteOf(x.slot)), ...free.filter(inside)])].sort((x, y) => x - y);
      let nowPlaced = !(nowM >= from && nowM < to);
      for (let i = 0; i < at.length; i++) {
        const m = at[i];
        if (!nowPlaced && m > nowM) { rows.push({ kind: "now" }); nowPlaced = true; }
        const booked = here.filter((x) => minuteOf(x.slot) === m);
        for (const x of booked) rows.push({ kind: "bk", b: x, m });
        const left = leftAt.get(m) ?? 0;
        if (m <= nowM || left <= 0) continue;
        if (booked.length) {
          rows.push({ kind: "free", m, text: left === 1 ? "1 space left" : `${left} spaces left` });
          continue;
        }
        // A run of free times with nobody in them reads as one line.
        let k = times.indexOf(m);
        while (k + 1 < times.length && inside(times[k + 1]) && at[i + 1] === times[k + 1] && !here.some((x) => minuteOf(x.slot) === times[k + 1])) {
          k += 1;
          i += 1;
        }
        const end = times[k + 1] !== undefined && inside(times[k + 1]) ? times[k + 1] : to;
        rows.push({ kind: "free", m, text: times[k] === m ? "Free" : `Free until ${clock(end)}` });
      }
      if (!nowPlaced) rows.push({ kind: "now" });
    }
    return {
      p, rows, over: to <= nowM,
      // Parts of the day only when the day has parts; one opening is just the visits.
      title: periods.length < 2 ? "Visits" : from < 12 * 60 ? "Morning" : from < 17 * 60 ? "Afternoon" : "Evening",
      hours: periods.length ? `${clock(from)} to ${clock(to)}` : "",
    };
  });

  const toCome = visits.filter((x) => minuteOf(x.slot) > nowM).length;
  const freeLeft = free.reduce((n, m) => n + (leftAt.get(m) ?? 0), 0);
  const picked = open?.sheet === "bk" ? visits.find((x) => x.booking_id === open.id) : undefined;

  const sheets = (
    <>
      {open?.sheet === "bk" && picked && (
        <VisitSheet b={picked} mode={open.mode} free={free.filter((m) => m !== minuteOf(picked.slot))} busy={act.isPending}
          price={services.find((s) => s.name === told(picked.notes).service)?.price ?? ""}
          past={minuteOf(picked.slot) < nowM} toMark={toMark(picked)}
          onMode={(mode) => setOpen({ sheet: "bk", id: picked.booking_id, mode })}
          onClose={() => setOpen(null)} onMark={(o) => mark(picked, o)}
          onMove={(m) => run(() => moveBooking(tenantId, picked.booking_id, iso(day, m)), `Moved to ${clock(m)}`)}
          onCancel={() => run(() => cancelBooking(tenantId, picked.booking_id), `Cancelled.${picked.customer_email ? ` ${firstName(who(picked))} gets an email.` : ""}`)} />
      )}
      {open?.sheet === "walk" && (
        <WalkSheet free={free} at={open.at ? minuteOf(open.at) : null} services={services.map((s) => s.name)} busy={act.isPending}
          onClose={() => setOpen(null)}
          onAdd={(m, name, phone, service) => run(() => addBooking(tenantId, { slot: iso(day, m), name: name || "Walk in", phone, service }), `Added at ${clock(m)}`)} />
      )}
      {open?.sheet === "ask" && (
        <AskSheet chat={waiting[0]} busy={act.isPending} onClose={() => setOpen(null)}
          onSend={(c, text) => act.mutate(() => replyInChat(tenantId, c.session_id, text, true), {
            onSuccess: () => {
              void qc.invalidateQueries({ queryKey: ["chats", tenantId] });
              if (waiting.length <= 1) setOpen(null);
              showToast(`Sent to ${firstName(c.name || "them")}`);
            },
          })} />
      )}

    </>
  );
  const toastEl = toast && (
    <div className="toast glass dark" role="status" style={{ position: "fixed", zIndex: 30 }}>
      <Ico name="check" size={18} sw={2.4} />
      {toast}
    </div>
  );

  if (desk) {
    const came = visits.filter((x) => x.came).length;
    const missed = visits.filter((x) => x.status === "no_show").length;
    return (
      <>
        <div className="n-head">
          <div>
            <h1>Today</h1>
            <p className="d-mut">{dayLong("en", now)}</p>
          </div>
          <div className="n-tools">
            <span className="d-pill"><span className="d-dot" />Updated {clock(nowM)}</span>
            <button className="d-btn primary" type="button" onClick={() => setOpen({ sheet: "walk", at: free.length ? iso(day, free[0]) : null })}>
              <Ico name="plus" size={16} sw={2.4} />Add a walk in
            </button>
          </div>
        </div>
        <GoLive tenantId={tenantId} />
        <section className="d-card">
          <div className="d-tiles">
            <div className="d-tile"><span className="d-tile-l">Visits</span><span className="d-val">{visits.length}</span><span className="d-delta">{toCome} to come</span></div>
            <div className="d-tile"><span className="d-tile-l">Came</span><span className="d-val">{came}</span><span className="d-delta">{missed ? `${missed} did not come` : "nobody missed"}</span></div>
            <div className="d-tile"><span className="d-tile-l">Free times</span><span className="d-val">{freeLeft}</span><span className="d-delta">{free.length ? `next ${clock(free[0])}` : "none left"}</span></div>
            <button className={waiting.length ? "d-tile warn-tile" : "d-tile"} type="button" onClick={() => setOpen({ sheet: "ask" })}>
              <span className="d-tile-l">Questions</span><span className="d-val">{waiting.length}</span><span className="d-delta">{waiting.length ? "waiting for you" : "none waiting"}</span>
            </button>
          </div>
        </section>
        <PauseToday tenantId={tenantId} day={day} />
        <div className="n-grid">
          <section className="d-card s8" style={{ padding: "8px 8px 12px" }} aria-label="The day">
            <div className="dl dl-head"><span>Time</span><span>Name</span><span>Visit</span><span /></div>
            {list.isSuccess && visits.length === 0 && <p className="d-mut" style={{ padding: "10px 12px" }}>No visits booked yet today.</p>}
            {parts.map((part) => (
              <div key={part.p}>
                <div className="dl-sec"><span className="d-title">{part.title}</span><span className="d-mut">{part.hours}</span></div>
                {part.rows.map((r, i) => {
                  if (r.kind === "now") return <div key={`now${i}`} className="now" style={{ margin: "0 12px" }}>Now, {clock(nowM)}</div>;
                  if (r.kind === "done") {
                    return (
                      <div key={`done${i}`} className="dl past">
                        <span className="tm">Done</span><span className="mu" style={{ gridColumn: "span 2" }}>{r.text}</span>
                        <span className="st"><button className="d-btn" type="button" onClick={() => setShown((sh) => new Set(sh).add(part.p))}>Show all</button></span>
                      </div>
                    );
                  }
                  if (r.kind === "free") {
                    return (
                      <div key={`free${r.m}`} className="dl free">
                        <span className="tm">{clock(r.m)}</span><span className="nm"><span>{r.text}</span></span><span className="mu" />
                        <span className="st"><button className="d-btn" type="button" onClick={() => setOpen({ sheet: "walk", at: iso(day, r.m) })}>Add a walk in</button></span>
                      </div>
                    );
                  }
                  const x = r.b;
                  const ask = toMark(x);
                  const on = open?.sheet === "bk" && open.id === x.booking_id;
                  const fresh = r.m >= nowM && Date.now() / 1000 - x.created_at < 3600;
                  return (
                    <div key={x.booking_id} className={["dl", ask ? "mark" : r.m < nowM ? "past" : "", on ? "on" : ""].filter(Boolean).join(" ")}>
                      <span className="tm">{clock(r.m)}</span>
                      <button className="nm" type="button" onClick={() => setOpen({ sheet: "bk", id: x.booking_id, mode: "view" })} style={{ textAlign: "left" }}>
                        <span>{who(x)}</span>{fresh && <span className="chip-s new">New</span>}
                      </button>
                      <span className="mu">{[told(x.notes).service, partyWords(x)].filter(Boolean).join(", ")}</span>
                      <span className="st">
                        {ask ? (
                          <>
                            <button className="d-btn" type="button" disabled={act.isPending} onClick={() => mark(x, "came")}>Came</button>
                            <button className="d-btn" type="button" disabled={act.isPending} onClick={() => mark(x, "no_show")}>Did not come</button>
                          </>
                        ) : <span className="d-mut">{x.came ? "Came" : x.status === "no_show" ? "Did not come" : ""}</span>}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
          </section>
          <div className="s4" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            {open?.sheet !== "ask" && !askHidden && waiting.length > 0 && (
              <AskSheet chat={waiting[0]} busy={act.isPending} onClose={() => setAskHidden(true)}
                onSend={(c, text) => act.mutate(() => replyInChat(tenantId, c.session_id, text, true), {
                  onSuccess: () => { void qc.invalidateQueries({ queryKey: ["chats", tenantId] }); showToast(`Sent to ${firstName(c.name || "them")}`); },
                })} />
            )}
            {sheets}
            {!open && waiting.length === 0 && (
              <section className="d-card d-pad"><p className="d-title">Pick a visit</p><p className="d-mut">Its details, Call, Move and Cancel show here.</p></section>
            )}
          </div>
        </div>
        {toastEl}
      </>
    );
  }

  return (
    <div className="owner-col">
      <div className="o-head">
        <div>
          <h1>Today</h1>
          <p className="t-sub">{dayLong("en", now)}</p>
        </div>
        <button className="gbtn glass" type="button" aria-label="Add a walk in" onClick={() => setOpen({ sheet: "walk", at: null })} style={{ width: 44, height: 44, marginTop: 2 }}>
          <Ico name="plus" size={22} sw={2.2} />
        </button>
      </div>

      <GoLive tenantId={tenantId} />

      <div className="kpis">
        <div className="kpi">
          <span className="kpi-l">Visits</span>
          <span className="kpi-v">{visits.length}</span>
          <span className="kpi-s">{toCome} to come</span>
        </div>
        <div className="kpi">
          <span className="kpi-l">Free times</span>
          <span className="kpi-v">{freeLeft}</span>
          <span className="kpi-s">{free.length ? `next ${clock(free[0])}` : "none left"}</span>
        </div>
        <button className={waiting.length ? "kpi warn" : "kpi"} type="button" onClick={() => setOpen({ sheet: "ask" })}
          aria-label={`Questions: ${waiting.length}${waiting.length ? " waiting for your answer" : ""}`}>
          <span className="kpi-l">Questions</span>
          <span className="kpi-v">{waiting.length}</span>
          <span className="kpi-s">{waiting.length ? "waiting" : "none waiting"}</span>
        </button>
      </div>

      <PauseToday tenantId={tenantId} day={day} />

      {list.isError && <p className="alert" role="alert" style={{ marginTop: 12 }}>Today could not load. Pull down to try again.</p>}
      {list.isSuccess && visits.length === 0 && (
        <div className="card" style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 12, padding: "18px 16px 16px" }}>
          <p className="t-head">No visits booked yet today</p>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn primary" type="button" style={{ flex: 1, minHeight: 44, fontSize: 15, padding: "0 12px" }}
              onClick={() => void shareLink(b?.name ?? "", `${window.location.origin}/${tenantId}`).then((ok) => ok && showToast("Link copied"))}>
              Share your page
            </button>
            <button className="btn plain" type="button" onClick={() => setOpen({ sheet: "walk", at: null })} style={{ flex: 1, minHeight: 44, fontSize: 15, padding: "0 12px" }}>
              Add a walk in
            </button>
          </div>
        </div>
      )}

      {visits.length > 0 && parts.map((part) => (
        <div key={part.p}>
          <div className="sec">
            <h2 className="t-sec">{part.title}</h2>
            <span className="t-foot">{part.hours}</span>
          </div>
          <div className="day">
            {part.rows.map((r, i) => {
              if (r.kind === "now") return <div key={`now${i}`} className="now" style={{ margin: "0 -4px" }}>Now, {clock(nowM)}</div>;
              if (r.kind === "done") {
                return (
                  <div key={`done${i}`} className="bk-wrap">
                    <button className="bk past" type="button" style={{ alignItems: "center" }} aria-expanded={false}
                      onClick={() => setShown((s) => new Set(s).add(part.p))}>
                      <span className="bk-t">Done</span>
                      <span className="bk-m"><span className="bk-d" style={{ color: "var(--ink-2)" }}>{r.text}</span></span>
                      <span className="bk-r" style={{ color: "var(--accent-ink)" }}>Show all</span>
                    </button>
                  </div>
                );
              }
              if (r.kind === "free") {
                return (
                  <div key={`free${r.m}`} className="bk-wrap">
                    <button className="bk free" type="button" aria-label={`Add a walk in at ${clock(r.m)}`} onClick={() => setOpen({ sheet: "walk", at: iso(day, r.m) })}>
                      <span className="bk-t">{clock(r.m)}</span>
                      <span className="bk-m"><span className="bk-n"><span>{r.text}</span></span></span>
                      <span className="bk-r" style={{ display: "flex", alignItems: "center", gap: 4 }}><Ico name="plus" size={16} sw={2.2} />Add</span>
                    </button>
                  </div>
                );
              }
              const x = r.b;
              const ask = toMark(x);
              const past = r.m < nowM;
              const fresh = !past && Date.now() / 1000 - x.created_at < 3600;
              return (
                <div key={x.booking_id} className={ask ? "bk-wrap mark" : "bk-wrap"}>
                  <button className={past && !ask ? "bk past" : "bk"} type="button" onClick={() => setOpen({ sheet: "bk", id: x.booking_id, mode: "view" })}>
                    <span className="bk-t">{clock(r.m)}</span>
                    <span className="bk-m">
                      <span className="bk-n"><span>{who(x)}</span>{fresh && <span className="new-dot" aria-label="New" />}</span>
                      <span className="bk-d">{[told(x.notes).service, partyWords(x)].filter(Boolean).join(", ")}</span>
                    </span>
                    <span className="bk-r">{x.came ? "Came" : x.status === "no_show" ? "Did not come" : ""}</span>
                  </button>
                  {ask && (
                    <div className="bk-acts">
                      <button className="mini" type="button" disabled={act.isPending} onClick={() => mark(x, "came")}><Ico name="check" size={16} sw={2.4} />Came</button>
                      <button className="mini" type="button" disabled={act.isPending} onClick={() => mark(x, "no_show")}>Did not come</button>
                    </div>
                  )}
                </div>
              );
            })}
            {part.over && shown.has(part.p) && (
              <div className="bk-wrap">
                <button className="bk past" type="button" onClick={() => setShown((s) => { const n = new Set(s); n.delete(part.p); return n; })}>
                  <span className="bk-t" />
                  <span className="bk-m" />
                  <span className="bk-r" style={{ color: "var(--accent-ink)" }}>Hide</span>
                </button>
              </div>
            )}
          </div>
        </div>
      ))}

      {sheets}

      {toastEl}
    </div>
  );
}

function VisitSheet({ b, mode, free, price, past, toMark, busy, onMode, onClose, onMark, onMove, onCancel }: {
  b: Booking; mode: "view" | "move" | "cancel"; free: number[]; price: string; past: boolean; toMark: boolean; busy: boolean;
  onMode: (m: "view" | "move" | "cancel") => void; onClose: () => void; onMark: (o: "came" | "no_show") => void;
  onMove: (m: number) => void; onCancel: () => void;
}) {
  const [to, setTo] = useState<number | null>(null);
  const { service, answers } = told(b.notes);
  const state = b.came ? "Came" : b.status === "no_show" ? "Did not come" : past ? "To mark" : "Booked";
  return (
    <Sheet title={who(b)} sub={b.customer_name ? (b.customer_phone ? phoneWords(b.customer_phone) : "No phone given") : "No name given"} onClose={onClose}>
      <div className="group">
        <div className="line"><span style={{ flex: 1 }}>Today, {clock(minuteOf(b.slot))}</span><span className="t-sub">{state}</span></div>
        {service && <div className="line"><span style={{ flex: 1 }}>{service}</span><span className="t-sub">{price}</span></div>}
        {partyWords(b) && <div className="line"><span style={{ flex: 1 }}>{partyWords(b)}</span></div>}
      </div>
      {answers.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <p className="t-foot" style={{ padding: "0 4px" }}>They told you</p>
          <div className="group">
            {answers.map((a) => (
              <div key={a.q} className="line"><span style={{ flex: "none" }}>{a.q}</span><span className="t-sub" style={{ flex: 1, textAlign: "right" }}>{a.a}</span></div>
            ))}
          </div>
        </div>
      )}
      {mode === "view" && (
        <>
          <div className="acts" style={{ padding: "2px 6px 0", justifyContent: "space-evenly" }}>
            {b.customer_phone && (
              <a className="act" href={`tel:${b.customer_phone}`}><span className="act-c"><Ico name="phone" size={21} sw={1.8} /></span>Call</a>
            )}
            {!past && (
              <>
                <button className="act" type="button" onClick={() => onMode("move")}><span className="act-c"><Ico name="move" size={21} sw={1.8} /></span>Move</button>
                <button className="act" type="button" onClick={() => onMode("cancel")}><span className="act-c" style={{ color: "var(--closed)" }}><Ico name="close" size={20} sw={2} /></span>Cancel</button>
              </>
            )}
          </div>
          {(toMark || past) && (
            <div style={{ display: "flex", gap: 8 }}>
              <button className={b.came ? "btn plain" : "btn primary"} type="button" disabled={busy || b.came} onClick={() => onMark("came")} style={{ flex: 1 }}>Came</button>
              <button className="btn plain" type="button" disabled={busy || b.status === "no_show"} onClick={() => onMark("no_show")} style={{ flex: 1 }}>Did not come</button>
            </div>
          )}
        </>
      )}
      {mode === "move" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <p className="t-head">Move to</p>
          {free.length ? (
            <div className="pills" role="radiogroup" aria-label="Free times today">
              {free.map((m) => (
                <button key={m} className={m === to ? "pill on" : "pill free"} type="button" role="radio" aria-checked={m === to} onClick={() => setTo(m)}>{clock(m)}</button>
              ))}
            </div>
          ) : <p className="t-sub">No free times left today.</p>}
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn plain" type="button" onClick={() => onMode("view")} style={{ flex: 1 }}>Back</button>
            <button className="btn primary" type="button" disabled={to == null || busy} onClick={() => to != null && onMove(to)} style={{ flex: 1 }}>
              {to == null ? "Choose a time" : `Move to ${clock(to)}`}
            </button>
          </div>
        </div>
      )}
      {mode === "cancel" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <p className="t-head">Cancel this visit?</p>
          <p className="t-sub">{b.customer_email ? `${firstName(who(b))} gets an email that the visit is cancelled.` : "They are not told by email: no email was given."}</p>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn plain" type="button" onClick={() => onMode("view")} style={{ flex: 1 }}>Keep it</button>
            <button className="btn" type="button" disabled={busy} onClick={onCancel} style={{ flex: 1, background: "var(--closed)", color: "#FFFFFF" }}>Cancel visit</button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

/** Adding a visit the business took itself: a walk in, or (from Bookings) a
 *  booking someone rang for, at one of the free times of its day. */
/** One switch for a day too busy for more: customers stop seeing today's
 *  times, and the owner's own walk ins and moves still work. Warm while off. */
function PauseToday({ tenantId, day }: { tenantId: string; day: string }) {
  const desk = useDesk();
  const qc = useQueryClient();
  const biz = useBusiness(tenantId).data;
  const save = usePatchBusiness(tenantId);
  if (!biz) return null;
  const paused = biz.paused_on === day;
  const flip = () => save.mutate({ paused_on: paused ? "" : day }, {
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["slots", tenantId] }),
  });
  return (
    <section className={desk ? "d-card d-pad" : "card"} aria-label="Bookings today"
      style={{ marginTop: desk ? 0 : 12, display: "flex", flexDirection: "row", alignItems: "center", gap: 14, ...(paused ? { background: "var(--warn-soft)" } : {}) }}>
      <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
        <span className={desk ? "d-title" : "t-head"}>Take bookings today</span>
        <span className={desk ? "d-mut" : "t-sub"} style={paused ? { color: "var(--warn-ink)" } : undefined}>
          {paused ? "Paused. Customers see no times today. Your walk ins still work." : "Customers can book today's free times."}
        </span>
        {save.isError && <span className="t-sub" role="alert" style={{ color: "var(--warn-ink)" }}>That did not save. Try again.</span>}
      </span>
      <button className="switch" type="button" role="switch" aria-checked={!paused} aria-label="Take bookings today"
        disabled={save.isPending} onClick={flip} />
    </section>
  );
}

export function WalkSheet({ free, at, services, busy, onClose, onAdd, title = "Add a walk in", children }: {
  free: number[]; at: number | null; services: string[]; busy: boolean; onClose: () => void;
  onAdd: (m: number, name: string, phone: string, service: string) => void;
  title?: string; children?: React.ReactNode;
}) {
  const [time, setTime] = useState<number | null>(at);
  const [svc, setSvc] = useState(0);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  return (
    <Sheet title={title} onClose={onClose}>
      {children}
      <div className="group">
        <label className="line"><span style={{ width: 70 }}>Name</span><input className="line-in" value={name} onChange={(e) => setName(e.target.value)} placeholder="Optional" /></label>
        <label className="line"><span style={{ width: 70 }}>Phone</span><input className="line-in" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Optional" inputMode="tel" /></label>
      </div>
      {services.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <p className="t-foot">Visit</p>
          <div className="pills" role="radiogroup" aria-label="Visit">
            {services.map((s, i) => (
              <button key={s} className={i === svc ? "pill on" : "pill"} type="button" role="radio" aria-checked={i === svc} onClick={() => setSvc(i)}>{s}</button>
            ))}
          </div>
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <p className="t-foot">Time</p>
        {free.length ? (
          <div className="pills" role="radiogroup" aria-label="Time">
            {free.map((m) => (
              <button key={m} className={m === time ? "pill on" : "pill free"} type="button" role="radio" aria-checked={m === time} onClick={() => setTime(m)}>{clock(m)}</button>
            ))}
          </div>
        ) : <p className="t-sub">No free times left today.</p>}
      </div>
      <button className="btn primary wide" type="button" disabled={time == null || busy} onClick={() => time != null && onAdd(time, name.trim(), phone.trim(), services[svc] ?? "")}>
        {time == null ? "Choose a time" : `Add ${clock(time)}`}
      </button>
    </Sheet>
  );
}

function AskSheet({ chat, busy, onClose, onSend }: { chat?: ChatRow; busy: boolean; onClose: () => void; onSend: (c: ChatRow, text: string) => void }) {
  const [answer, setAnswer] = useState("");
  const name = chat ? chat.name || chat.phone || "Someone" : "";
  return (
    <Sheet title="Waiting for your answer" onClose={onClose}>
      {chat?.waiting ? (
        <>
          <div className="card" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <p className="t-foot">{name}, {clock(new Date(chat.waiting.ts * 1000).getHours() * 60 + new Date(chat.waiting.ts * 1000).getMinutes())}</p>
            <p className="t-head">{chat.waiting.text}</p>
            <p className="t-foot">Your page does not say, so the helper asked you.</p>
          </div>
          <label className="t-foot" htmlFor="q-answer" style={{ padding: "0 4px" }}>Your answer</label>
          <div className="group">
            <input id="q-answer" className="line-in" value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Write your answer" style={{ minHeight: 48 }} />
          </div>
          <p className="t-foot" style={{ padding: "0 4px" }}>It goes to {firstName(name)}, and the helper keeps it for the next person who asks.</p>
          <button className="btn primary wide" type="button" disabled={!answer.trim() || busy} onClick={() => { onSend(chat, answer.trim()); setAnswer(""); }}>Send answer</button>
        </>
      ) : (
        <p className="t-sub">Nothing is waiting. Questions your page does not answer come here.</p>
      )}
    </Sheet>
  );
}
