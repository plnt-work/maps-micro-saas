/**
 * Bookings (design board 14, the laptop): every booking, not only today's.
 * Coming up, with the week as a strip of days and how many each has; gone
 * by, with whether the person came; cancelled. A name or a phone finds
 * anyone. "Add a booking" takes one the business got by phone, on any day,
 * at one of that day's free times.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays, format } from "date-fns";

import { addBooking, listBookings, type Booking } from "@/lib/api/admin-v2";
import { useSlots, useStorefront } from "@/lib/queries/storefront";
import { clock } from "@/features/page/hours";
import { dayLong, weekdayShort } from "@/features/page/lang";
import { Ico } from "@/features/map/icons";
import { useToast } from "@/features/map/hooks";

import { partyWords, phoneWords, useOwner } from "./owner";
import { WalkSheet } from "./Today";

type Tab = "ahead" | "past" | "cancel";
const TABS: [Tab, string][] = [["ahead", "Coming up"], ["past", "Gone by"], ["cancel", "Cancelled"]];
const minuteOf = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
const who = (b: Booking) => b.customer_name || (b.customer_phone ? phoneWords(b.customer_phone) : "Walk in");
const service = (b: Booking) => (b.notes ?? "").split("\n").find((l) => l.startsWith("For: "))?.slice(5) ?? "";
const when = (iso: string) => `${dayLong("en", new Date(`${iso.slice(0, 10)}T12:00:00`))}, ${clock(minuteOf(iso))}`;

export default function Bookings() {
  const { tenantId } = useOwner();
  const qc = useQueryClient();
  const [toast, showToast] = useToast();
  const [tab, setTab] = useState<Tab>("ahead");
  const [find, setFind] = useState("");
  const today = format(new Date(), "yyyy-MM-dd");
  const [day, setDay] = useState(today);
  const [adding, setAdding] = useState(false);
  const [addDay, setAddDay] = useState(today);
  // When the screen opened, for which bookings are new: read once, not on every render.
  const [opened] = useState(() => Date.now() / 1000);

  const list = useQuery({ queryKey: ["owner-bookings", tenantId], queryFn: () => listBookings(tenantId), refetchInterval: 60_000 });
  const store = useStorefront(tenantId);
  const agent = store.data?.agents.find((a) => a.books)?.slug;
  const slots = useSlots(tenantId, agent, addDay, "", true);
  const services = (store.data?.page?.sections ?? []).flatMap((s) => (s.type === "services" && s.on ? s.data.items.map((i) => i.name) : []));
  const add = useMutation({
    mutationFn: (b: { slot: string; name: string; phone: string; service: string }) => addBooking(tenantId, b),
    onSuccess: (_d, b) => {
      setAdding(false);
      showToast(`Added for ${when(b.slot)}`);
      void qc.invalidateQueries({ queryKey: ["owner-bookings", tenantId] });
      void qc.invalidateQueries({ queryKey: ["slots", tenantId] });
    },
    onError: (e) => showToast(e instanceof Error && e.message ? e.message : "That did not go through. Try again."),
  });

  const nowIso = format(new Date(), "yyyy-MM-dd'T'HH:mm:ss");
  const all = list.data?.bookings ?? [];
  const q = find.trim().toLowerCase();
  const found = (b: Booking) => !q || who(b).toLowerCase().includes(q) || (b.customer_phone ?? "").includes(q.replace(/\s/g, ""));
  const standing = (b: Booking) => b.status === "confirmed" || b.status === "pending_payment";
  const ahead = all.filter((b) => standing(b) && b.slot >= nowIso);
  const rows = (tab === "ahead" ? ahead.filter((b) => (q ? true : b.slot.startsWith(day)))
    : tab === "past" ? all.filter((b) => (b.status === "confirmed" || b.status === "no_show") && b.slot < nowIso)
      : all.filter((b) => b.status === "cancelled"))
    .filter(found)
    .sort((x, y) => (tab === "ahead" ? x.slot.localeCompare(y.slot) : y.slot.localeCompare(x.slot)));
  const week = Array.from({ length: 7 }, (_, i) => format(addDays(new Date(), i), "yyyy-MM-dd"));
  const oneDay = tab === "ahead" && !q;
  const col4 = tab === "past" ? "Came" : tab === "cancel" ? "Cancelled" : "Booked";
  const free = (slots.data?.slots ?? []).filter((s) => s.left > 0 && s.time > nowIso).map((s) => minuteOf(s.time));

  return (
    <>
      <div className="n-head">
        <div>
          <h1>Bookings</h1>
          <p className="d-mut">{ahead.length} coming up</p>
        </div>
        <div className="n-tools">
          <div className="seg" role="group" aria-label="Which bookings">
            {TABS.map(([k, label]) => <button key={k} type="button" className={k === tab ? "on" : ""} aria-pressed={k === tab} onClick={() => setTab(k)}>{label}</button>)}
          </div>
          <label className="d-search">
            <Ico name="search" size={16} sw={2.2} />
            <input className="d-in" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a name or phone" aria-label="Find a name or phone" />
          </label>
          <button className="d-btn primary" type="button" onClick={() => { setAdding(true); setAddDay(oneDay ? day : today); }}>
            <Ico name="plus" size={16} sw={2.4} />Add a booking
          </button>
        </div>
      </div>

      {oneDay && (
        <div className="d-week" role="group" aria-label="This week">
          {week.map((d) => {
            const n = ahead.filter((b) => b.slot.startsWith(d)).length;
            const date = new Date(`${d}T12:00:00`);
            return (
              <button key={d} type="button" className={d === day ? "on" : ""} aria-pressed={d === day} onClick={() => setDay(d)}>
                <span className="w">{d === today ? "Today" : weekdayShort("en", date)}</span>
                <span className="n">{date.getDate()}</span>
                <span className="c">{n ? `${n} booked` : "free"}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="n-grid">
        <section className={adding ? "d-card d-pad s8" : "d-card d-pad s12"} aria-labelledby="h-list">
          <div className="d-hd">
            <p><span className="d-title" id="h-list">{oneDay ? dayLong("en", new Date(`${day}T12:00:00`)) : TABS.find(([k]) => k === tab)?.[1]}</span>
              <span className="d-mut">{rows.length === 1 ? "1 booking" : `${rows.length} bookings`}</span></p>
          </div>
          <table className="t">
            <thead>
              <tr><th scope="col">{oneDay ? "Time" : "When"}</th><th scope="col">Name</th><th scope="col">Visit</th><th scope="col">{col4}</th></tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.booking_id}>
                  <td className="tm">{oneDay ? clock(minuteOf(b.slot)) : when(b.slot)}</td>
                  <th scope="row">{who(b)}{opened - b.created_at < 3600 && tab === "ahead" && <span className="chip-s new" style={{ marginLeft: 8 }}>New</span>}</th>
                  <td>{[service(b), partyWords(b)].filter(Boolean).join(", ")}</td>
                  <td className="d-mut">
                    {tab === "past" ? (b.came ? "Came" : b.status === "no_show" ? "Did not come" : "Not marked")
                      : tab === "cancel" ? "Cancelled"
                        : b.status === "pending_payment" ? "Booking fee not paid" : format(new Date(b.created_at * 1000), "d MMM, h:mm a")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.isSuccess && rows.length === 0 && (
            <p className="d-mut">{q ? `Nobody called ${find.trim()}` : tab === "ahead" ? "Nothing booked this day yet" : tab === "past" ? "No visits yet" : "Nothing cancelled"}</p>
          )}
        </section>
        {adding && (
          <div className="s4">
            <WalkSheet title="Add a booking" free={free} at={null} services={services} busy={add.isPending}
              onClose={() => setAdding(false)}
              onAdd={(m, name, phone, svc) => add.mutate({ slot: `${addDay}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00`, name: name || "By phone", phone, service: svc })}>
              <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span className="d-lab">Day</span>
                <input className="d-in" type="date" value={addDay} min={today} onChange={(e) => e.target.value && setAddDay(e.target.value)} />
              </label>
            </WalkSheet>
          </div>
        )}
      </div>
      {toast && (
        <div className="toast glass dark" role="status" style={{ position: "fixed", zIndex: 30 }}>
          <Ico name="check" size={18} sw={2.4} />
          {toast}
        </div>
      )}
    </>
  );
}
