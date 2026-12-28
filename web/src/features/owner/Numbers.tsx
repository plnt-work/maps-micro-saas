/**
 * Numbers (design board 11, the phone cut of board 17): the last 7 or 30
 * days against the same span before them. Four tiles (bookings made, page
 * visits, chats, people who did not come); the picked one is drawn day by
 * day below, today dashed because it is not over. Then how many questions
 * the helper answered itself, the services booked most and what people tap
 * on the page, over the same span.
 *
 * A base under 5 reads "was 3", never a percentage; fewer people missing is
 * the good direction.
 */
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { getStats, type StatsResponse } from "@/lib/api/admin-v2";
import { clockOf, dayLong, dayMonth, weekdayShort } from "@/features/page/lang";

import { useDesk, useOwner } from "./owner";

type Metric = "bookings" | "views" | "chats" | "no_shows";

const M: Record<Metric, { label: string; unit: [string, string]; lowerBetter: boolean }> = {
  bookings: { label: "Bookings", unit: ["booking", "bookings"], lowerBetter: false },
  views: { label: "Page visits", unit: ["visit", "visits"], lowerBetter: false },
  chats: { label: "Chats", unit: ["chat", "chats"], lowerBetter: false },
  no_shows: { label: "Did not come", unit: ["person", "people"], lowerBetter: true },
};
const TAP: Record<string, string> = { book: "Book", ask: "Ask", call: "Call", directions: "Directions", whatsapp: "WhatsApp", link: "Links" };
const n = (x: number) => x.toLocaleString("en-IN");
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const day = (iso: string) => new Date(`${iso}T12:00:00`);

function delta(now: number, was: number, lowerBetter: boolean): { text: string; cls: string } {
  if (was < 5) return { text: `was ${was}`, cls: "" };
  const pct = Math.round(((now - was) / was) * 100);
  if (pct === 0) return { text: "same", cls: "" };
  const good = lowerBetter ? pct < 0 : pct > 0;
  return { text: `${pct > 0 ? "▲" : "▼"} ${Math.abs(pct)}%`, cls: good ? "up" : "down" };
}

export default function Numbers() {
  const { tenantId } = useOwner();
  const [range, setRange] = useState(30);
  const [metric, setMetric] = useState<Metric>("bookings");
  const q = useQuery({ queryKey: ["stats", tenantId, range], queryFn: () => getStats(tenantId, 60, range), placeholderData: keepPreviousData });
  const s = q.data;
  const desk = useDesk();

  return (
    <div className={desk ? "n-col" : "owner-col"}>
      <div className={desk ? "n-head" : "o-head"} style={{ alignItems: "center" }}>
        <div>
          <h1>Numbers</h1>
          <p className={desk ? "d-mut" : "t-sub"}>{range === 7 ? "The last 7 days" : "The last 30 days"}{q.dataUpdatedAt ? `, at ${clockOf(new Date(q.dataUpdatedAt))}` : ""}</p>
        </div>
        <div className="seg" role="group" aria-label="Range">
          {[7, 30].map((r) => (
            <button key={r} type="button" className={r === range ? "on" : ""} aria-pressed={r === range} onClick={() => setRange(r)}>{r} days</button>
          ))}
        </div>
      </div>
      {q.isError && <p className="alert" role="alert">Numbers could not load. Try again in a moment.</p>}
      {!s && q.isPending && <div className="d-card" style={{ height: 320 }} aria-busy />}
      {s && <Body s={s} range={range} metric={metric} setMetric={setMetric} desk={desk} />}
    </div>
  );
}

function Body({ s, range, metric, setMetric, desk }: { s: StatsResponse; range: number; metric: Metric; setMetric: (m: Metric) => void; desk: boolean }) {
  const [hot, setHot] = useState<number | null>(null);
  const days = s.days.slice(-range);
  const now = (k: Metric) => (s[k] as number[]).slice(-range);
  const before = (k: Metric) => (s[k] as number[]).slice(-2 * range, -range);
  const base = range === 30 ? "vs 30 days before" : "vs the week before";

  const series = now(metric);
  const top = Math.max(1, ...series);
  const step = Math.max(1, Math.ceil(top / 4));
  const ceil = step * 4;
  const past = series.slice(0, -1);
  const busiest = past.length ? past.indexOf(Math.max(...past)) : -1;
  const m = M[metric];

  const asked = s.questions.asked;
  const handed = s.questions.handed_on;
  const answered = Math.max(0, asked - handed);
  const filled = asked ? Math.round((answered / asked) * 40) : 0;
  const taps = Object.entries(s.taps_range).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <section className="d-card" aria-label="This range at a glance">
        <div className="d-tiles" style={desk ? undefined : { gridTemplateColumns: "1fr 1fr" }}>
          {(Object.keys(M) as Metric[]).map((k) => {
            const d = delta(sum(now(k)), sum(before(k)), M[k].lowerBetter);
            const scrub = k === metric && hot != null;
            return (
              <button key={k} className={k === metric ? "d-tile on" : "d-tile"} type="button" aria-pressed={k === metric} onClick={() => { setMetric(k); setHot(null); }}>
                <span className="d-tile-l"><span>{scrub ? dayLong("en", day(days[hot])) : M[k].label}</span></span>
                <span className="d-val">{n(scrub ? now(k)[hot] : sum(now(k)))}</span>
                <span className="d-delta">
                  {scrub ? <span>{now(k)[hot] === 1 ? M[k].unit[0] : M[k].unit[1]} that day</span> : <><span className={d.cls}>{d.text}</span><span>{base}</span></>}
                </span>
              </button>
            );
          })}
        </div>
        <div style={{ padding: "4px 14px 14px", display: "flex", flexDirection: "column", gap: 10 }}>
          <div onMouseLeave={() => setHot(null)}>
            <div className="d-chart" role="group" aria-label={`${m.label}, day by day`} style={{ height: desk ? 240 : 180 }}>
              {[0, 1, 2, 3, 4].map((g) => (
                <div key={g} className="d-grid" style={{ bottom: `${(g / 4) * 100}%` }}><span>{n(step * g)}</span></div>
              ))}
              {series.map((v, i) => (
                <button key={days[i]} type="button" className={hot === i ? "d-col hot" : "d-col"}
                  aria-label={`${dayLong("en", day(days[i]))}: ${v} ${v === 1 ? m.unit[0] : m.unit[1]}${i === series.length - 1 ? " so far" : ""}`}
                  onMouseEnter={() => setHot(i)} onFocus={() => setHot(i)} onBlur={() => setHot(null)} onClick={() => setHot(hot === i ? null : i)}>
                  <span className={["d-bar", i === series.length - 1 && "part", v === 0 && "zero"].filter(Boolean).join(" ")} style={{ height: `${(v / ceil) * 100}%` }} />
                </button>
              ))}
            </div>
            <div className="d-xl" aria-hidden>
              {days.map((d, i) => {
                const show = range === 7 || i % 7 === 0 || i === days.length - 1;
                if (!show || (range === 30 && i !== days.length - 1 && days.length - 1 - i < 4)) return null;
                return (
                  <span key={d} style={{ left: `${((i + 0.5) / days.length) * 100}%`, color: i === days.length - 1 ? "var(--accent-ink)" : undefined }}>
                    {range === 7 ? weekdayShort("en", day(d)) : dayMonth("en", day(d))}
                  </span>
                );
              })}
            </div>
          </div>
          <div className="d-chips">
            <span className="d-chip">Daily average <b>{(sum(series) / range).toFixed(sum(series) / range >= 20 ? 0 : 1)}</b></span>
            {busiest >= 0 && series[busiest] > 0 && (
              <span className="d-chip">{metric === "no_shows" ? "Most" : "Busiest"} <b>{dayLong("en", day(days[busiest]))}, {n(series[busiest])}</b></span>
            )}
          </div>
        </div>
      </section>

      <div className={desk ? "n-grid" : "n-stack"}>
      <section className={desk ? "d-card s4" : "d-card"} aria-labelledby="h-q" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
        <p style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
          <span className="d-title" id="h-q">Questions</span><span className="d-mut">{n(asked)} asked</span>
        </p>
        {asked ? (
          <>
            <p className="d-mut">Answered by your helper</p>
            <p style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
              <span style={{ fontSize: 28, lineHeight: "34px", fontWeight: 600, letterSpacing: "-0.03em" }}>{n(answered)}</span>
              <span className="d-mut">of {n(asked)}</span>
            </p>
            <div className="d-ticks" aria-hidden>
              {Array.from({ length: 40 }, (_, i) => <i key={i} className={i < filled ? "f" : "w"} />)}
            </div>
            <p style={{ display: "flex", justifyContent: "space-between" }}>
              <span>{n(handed)} it could not answer</span>
              <span className="d-mut">{s.questions.waiting ? `${s.questions.waiting} waiting for you` : "none waiting"}</span>
            </p>
          </>
        ) : <p className="d-mut">No questions yet in these days.</p>}
      </section>

      <Ranked cls={desk ? "s4" : ""} title="Most booked" sub={`${n(sum(s.top_services.map((x) => x.count)))} bookings`} rows={s.top_services.map((x) => [x.name, x.count])} empty="Nothing booked yet in these days." />
      <Ranked cls={desk ? "s4" : ""} title="What people tap on your page" sub={`${n(sum(taps.map(([, v]) => v)))} taps`} rows={taps.map(([k, v]) => [TAP[k] ?? k, v])} empty="No taps yet in these days." />
      </div>
    </div>
  );
}

function Ranked({ title, sub, rows, empty, cls = "" }: { title: string; sub: string; rows: [string, number][]; empty: string; cls?: string }) {
  const total = sum(rows.map((r) => r[1]));
  const first = rows[0]?.[1] ?? 1;
  return (
    <section className={`d-card ${cls}`} style={{ padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
      <p style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
        <span className="d-title">{title}</span><span className="d-mut">{rows.length ? sub : ""}</span>
      </p>
      {rows.length ? rows.map(([name, v]) => (
        <div key={name} className="d-rank">
          <span className="n">{name}</span><span className="v">{n(v)}</span><span className="s">{Math.round((v / total) * 100)}%</span>
          <span className="bar"><i style={{ width: `${(v / first) * 100}%` }} /></span>
        </div>
      )) : <p className="d-mut">{empty}</p>}
    </section>
  );
}
