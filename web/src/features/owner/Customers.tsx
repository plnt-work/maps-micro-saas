/**
 * Customers (design board 16, the laptop): everyone who booked or chatted,
 * as the business knows them. At the top: how many people, how many are
 * new in the last 30 days, how many came back, and the bookings coming up
 * this week. The list says how many visits, the last one and the next one;
 * a person opens beside it with their recent visits.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { addDays, format } from "date-fns";

import { listBookings, listUsers, type Booking, type UserSummary } from "@/lib/api/admin-v2";
import { clock } from "@/features/page/hours";
import { dayMonth } from "@/features/page/lang";
import { Ico } from "@/features/map/icons";

import { initials, phoneWords, useOwner } from "./owner";

const minuteOf = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
const dayOf = (iso: string) => dayMonth("en", new Date(`${iso.slice(0, 10)}T12:00:00`));
const nameOf = (u: UserSummary) => u.name || (u.phone ? phoneWords(u.phone) : "") || u.email || "Someone";
const service = (b: Booking) => (b.notes ?? "").split("\n").find((l) => l.startsWith("For: "))?.slice(5) ?? "";

export default function Customers() {
  const { tenantId } = useOwner();
  const [find, setFind] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [opened] = useState(() => Date.now() / 1000);
  const users = useQuery({ queryKey: ["customers", tenantId], queryFn: () => listUsers(tenantId) });
  const list = useQuery({ queryKey: ["owner-bookings", tenantId], queryFn: () => listBookings(tenantId) });

  const nowIso = format(new Date(), "yyyy-MM-dd'T'HH:mm:ss");
  const weekEnd = format(addDays(new Date(), 7), "yyyy-MM-dd");
  const bookings = list.data?.bookings ?? [];
  const theirs = (uid: string) => bookings.filter((b) => b.user_id === uid).sort((x, y) => y.slot.localeCompare(x.slot));
  const people = (users.data?.users ?? []).slice().sort((a, b) => b.last_seen - a.last_seen);
  const q = find.trim().toLowerCase();
  const rows = people.filter((u) => !q || nameOf(u).toLowerCase().includes(q) || u.phone.includes(q.replace(/\s/g, "")));

  const month = opened - 30 * 86400;
  const booked = people.filter((u) => u.bookings > 0);
  const tiles = [
    { label: "People", value: people.length, sub: people.length ? `since ${format(new Date(Math.min(...people.map((u) => u.first_seen)) * 1000), "MMMM yyyy")}` : "nobody yet" },
    { label: "New", value: people.filter((u) => u.first_seen >= month).length, sub: "in the last 30 days" },
    { label: "Came back", value: booked.length ? `${Math.round((booked.filter((u) => u.bookings >= 2).length / booked.length) * 100)}%` : "None", sub: "booked twice or more" },
    { label: "Coming up", value: bookings.filter((b) => (b.status === "confirmed" || b.status === "pending_payment") && b.slot >= nowIso && b.slot.slice(0, 10) < weekEnd).length, sub: "booked this week" },
  ];
  const one = people.find((u) => u.user_id === sel) ?? null;

  return (
    <>
      <div className="n-head">
        <div>
          <h1>Customers</h1>
          <p className="d-mut">Everyone who booked or chatted</p>
        </div>
        <div className="n-tools">
          <label className="d-search">
            <Ico name="search" size={16} sw={2.2} />
            <input className="d-in" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name or phone" aria-label="Find a name or phone" />
          </label>
        </div>
      </div>
      <section className="d-card">
        <div className="d-tiles">
          {tiles.map((t) => (
            <div key={t.label} className="d-tile"><span className="d-tile-l">{t.label}</span><span className="d-val">{t.value}</span><span className="d-delta">{t.sub}</span></div>
          ))}
        </div>
      </section>
      <div className="n-grid">
        <section className="d-card d-pad s8" aria-labelledby="h-cu">
          <div className="d-hd"><p><span className="d-title" id="h-cu">{q ? "Found" : "Everyone"}</span><span className="d-mut">{rows.length}</span></p></div>
          <table className="t">
            <thead>
              <tr><th scope="col">Name</th><th scope="col">Phone</th><th scope="col">Visits</th><th scope="col" className="hide-narrow">Last visit</th><th scope="col" className="hide-narrow">Next visit</th></tr>
            </thead>
            <tbody>
              {rows.map((u) => {
                const all = theirs(u.user_id);
                const last = all.find((b) => b.slot < nowIso && b.status !== "cancelled");
                const next = [...all].reverse().find((b) => b.slot >= nowIso && b.status !== "cancelled");
                return (
                  <tr key={u.user_id} onClick={() => setSel(u.user_id)} className={u.user_id === sel ? "on" : ""} style={{ cursor: "pointer" }}>
                    <th scope="row">
                      <button type="button" onClick={() => setSel(u.user_id)} style={{ display: "flex", alignItems: "center", gap: 10, textAlign: "left" }}>
                        <span className="av" aria-hidden>{initials(nameOf(u))}</span>{nameOf(u)}
                      </button>
                    </th>
                    <td className="d-mut">{u.phone ? phoneWords(u.phone) : ""}</td>
                    <td>{all.filter((b) => b.status !== "cancelled").length}</td>
                    <td className="d-mut hide-narrow">{last ? dayOf(last.slot) : ""}</td>
                    <td className="hide-narrow">{next ? `${dayOf(next.slot)}, ${clock(minuteOf(next.slot))}` : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {users.isSuccess && rows.length === 0 && <p className="d-mut">{q ? "Nobody with that name or phone" : "Nobody yet. People who book or chat show here."}</p>}
        </section>
        <section className="d-card d-pad s4" aria-label="One person">
          {one ? (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span className="av" aria-hidden style={{ width: 44, height: 44 }}>{initials(nameOf(one))}</span>
                <span style={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
                  <span className="d-title">{nameOf(one)}</span>
                  <span className="d-mut">{one.phone ? phoneWords(one.phone) : one.email || "No phone given"}</span>
                </span>
              </div>
              {one.phone && <a className="d-btn" href={`tel:${one.phone}`} style={{ alignSelf: "flex-start" }}><Ico name="phone" size={16} sw={1.8} />Call</a>}
              <div className="d-rows">
                <div className="d-row"><span className="d-mut" style={{ flex: 1 }}>First seen</span><span>{format(new Date(one.first_seen * 1000), "d MMMM yyyy")}</span></div>
                <div className="d-row"><span className="d-mut" style={{ flex: 1 }}>Chats</span><span>{one.sessions}</span></div>
                {one.email && <div className="d-row"><span className="d-mut" style={{ flex: 1 }}>Email</span><span>{one.email}</span></div>}
              </div>
              <p className="d-lab">Recent visits</p>
              <div className="d-rows">
                {theirs(one.user_id).slice(0, 6).map((b) => (
                  <div key={b.booking_id} className="d-row">
                    <span className="grow"><span>{dayOf(b.slot)}, {clock(minuteOf(b.slot))}</span><span className="d-mut">{service(b)}</span></span>
                    <span className="d-mut">{b.status === "cancelled" ? "Cancelled" : b.came ? "Came" : b.status === "no_show" ? "Did not come" : b.slot >= nowIso ? "Booked" : ""}</span>
                  </div>
                ))}
                {theirs(one.user_id).length === 0 && <p className="d-mut">No visits yet: they chatted only.</p>}
              </div>
            </>
          ) : (
            <><p className="d-title">Pick a person</p><p className="d-mut">Their visits and how to reach them show here.</p></>
          )}
        </section>
      </div>
    </>
  );
}
