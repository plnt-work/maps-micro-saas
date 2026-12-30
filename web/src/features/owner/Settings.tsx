/**
 * Settings (design board 20, the laptop): the opening hours the page and the
 * booking helper follow, the days off, who can sign in to this dashboard,
 * the business as customers read it, its link, and whether it is on the
 * map. The same server fields as the old dashboard's Business tab.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";

import { RefusedError, type Business } from "@/lib/api/admin-v2";
import { PageApiError } from "@/lib/api/page";
import { paymentsOn } from "@/lib/api/payments";
import { useBusiness, usePatchBusiness, usePeople, useSetPeople, useSetPublished } from "@/lib/queries/admin";
import { useOnboardMe } from "@/lib/queries/onboard";
import { usePage, usePageOps } from "@/lib/queries/page";
import type { ServiceItem } from "@/features/page/types";
import { pageLink, pageLinkWords } from "@/lib/tenant";
import { dayLong } from "@/features/page/lang";
import { Ico } from "@/features/map/icons";
import { WeekEdit } from "@/features/onboard/WeekEdit";
import { weekFromGoogle, type WeekHours } from "@/features/onboard/week";
import { KINDS } from "@/features/onboard/kinds";
import { LocationPicker, type LatLng } from "@/features/onboard/LocationPicker";

import GoLive from "./GoLive";
import { initials, useDesk, useOwner } from "./owner";

const said = (e: unknown) => (e instanceof RefusedError && e.detail ? e.detail : "That did not save. Try again.");

export default function Settings() {
  const { tenantId, keep } = useOwner();
  const desk = useDesk();
  const biz = useBusiness(tenantId).data;
  const email = useOnboardMe().data?.email;
  const col = { display: "flex", flexDirection: "column", gap: desk ? 20 : 12 } as const;
  return (
    <div className={desk ? "n-col" : "owner-col"}>
      <div className={desk ? "n-head" : "o-head"}>
        <div>
          <h1>Settings</h1>
          <p className={desk ? "d-mut" : "t-sub"}>{email ? `Signed in as ${email}` : ""}</p>
        </div>
      </div>
      {biz && (
        <div className={desk ? "n-grid" : ""} style={desk ? undefined : col}>
          <div className={desk ? "s7" : ""} style={col}>
            <Hours key={`h:${JSON.stringify(biz.open_hours ?? {})}`} tenantId={tenantId} biz={biz} />
            <DaysOff tenantId={tenantId} biz={biz} />
            <Fees tenantId={tenantId} />
            <Place key={`p:${biz.lat},${biz.lng}`} tenantId={tenantId} biz={biz} />
            <People tenantId={tenantId} />
          </div>
          <div className={desk ? "s5" : ""} style={col}>
            <GoLive tenantId={tenantId} />
            <Details key={`d:${biz.name}|${biz.category}|${biz.phone}|${biz.address}`} tenantId={tenantId} biz={biz} keep={keep} />
            <section className="d-card d-pad" aria-labelledby="h-link">
              <p className="d-title" id="h-link">Your link</p>
              <p className="d-mut">Share it where your customers already are. It opens your page.</p>
              <div className="d-row" style={{ gap: 10 }}>
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{pageLinkWords(tenantId)}</span>
                <button className="d-btn" type="button" onClick={() => void navigator.clipboard?.writeText(pageLink(tenantId))}>Copy link</button>
              </div>
            </section>
            {biz.published && <OffTheMap tenantId={tenantId} />}
          </div>
        </div>
      )}
    </div>
  );
}

/** The business as customers read it at the top of its page. Only what was
 *  changed is sent, so a save never rewrites a field nobody touched. */
function Details({ tenantId, biz, keep }: { tenantId: string; biz: Business; keep: string }) {
  const patch = usePatchBusiness(tenantId);
  const saved = { name: biz.name ?? "", category: biz.category ?? "", phone: biz.phone ?? "", address: biz.address ?? "" };
  const [draft, setDraft] = useState(saved);
  const changed = (Object.keys(saved) as (keyof typeof saved)[]).filter((k) => draft[k].trim() !== saved[k]);
  const field = (k: keyof typeof saved, label: string, extra: Record<string, string> = {}) => (
    <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span className="d-lab">{label}</span>
      <input className="d-in" value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} {...extra} />
    </label>
  );
  return (
    <section className="d-card d-pad" aria-labelledby="h-biz">
      <div className="d-hd"><p><span className="d-title" id="h-biz">Business</span></p><Link className="d-link" to={`/business/page${keep}`}>See your page</Link></div>
      {field("name", "Name")}
      {field("category", "What you are", { list: "plnt-kinds", placeholder: "Clinic, salon, restaurant" })}
      <datalist id="plnt-kinds">{KINDS.map((k) => <option key={k} value={k} />)}</datalist>
      {field("phone", "Phone", { inputMode: "tel" })}
      {field("address", "Address")}
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button className="d-btn primary" type="button" disabled={!changed.length || patch.isPending}
          onClick={() => patch.mutate(Object.fromEntries(changed.map((k) => [k, draft[k].trim()])))}>{patch.isPending ? "Saving" : "Save changes"}</button>
        {changed.length > 0 && <button className="d-btn" type="button" onClick={() => setDraft(saved)}>Discard</button>}
        {patch.isSuccess && !changed.length && <span className="d-mut">Saved</span>}
      </div>
      {patch.isError && <p className="alert" role="alert">{said(patch.error)}</p>}
    </section>
  );
}

/** A booking fee on each line of the price list: what a customer pays online
 *  to book it, back if they cancel. Empty is none. */
function Fees({ tenantId }: { tenantId: string }) {
  const page = usePage(tenantId);
  const save = usePageOps(tenantId);
  const on = useQuery({ queryKey: ["payments-on"], queryFn: paymentsOn, staleTime: 300_000 }).data;
  const lists = (page.data?.page.sections ?? []).flatMap((s) => (s.type === "services" ? [{ id: s.id, items: s.data.items }] : []));
  const [draft, setDraft] = useState<Record<string, string>>({});
  const key = (id: string, i: number) => `${id}:${i}`;
  const fee = (id: string, i: number, it: ServiceItem) => draft[key(id, i)] ?? it.fee ?? "";
  const changed = lists.filter((l) => l.items.some((it, i) => fee(l.id, i, it).trim() !== (it.fee ?? "")));
  const send = () => save.mutate(changed.map((l) => ({
    op: "update_section" as const, id: l.id,
    data: { items: l.items.map((it, i) => ({ ...it, fee: fee(l.id, i, it).trim() })) },
  })), { onSuccess: () => setDraft({}) });
  return (
    <section className="d-card d-pad" aria-labelledby="h-fees">
      <div className="d-hd"><p><span className="d-title" id="h-fees">Booking fees</span><span className="d-mut">Paid online to book, given back if they cancel. Leave empty for none</span></p></div>
      {on === false && <p className="d-mut">Online payment is not set up on this server yet, so nobody is charged a fee for now.</p>}
      {page.isSuccess && lists.every((l) => l.items.length === 0) && (
        <p className="d-mut">A fee goes on each service you list. <Link className="d-link" to={`/your-page?tenant=${encodeURIComponent(tenantId)}`}>Add your services</Link></p>
      )}
      {lists.map((l) => l.items.map((it, i) => (
        <label key={key(l.id, i)} className="d-row" style={{ gap: 10 }}>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: "block", fontWeight: 600 }}>{it.name}</span>
            {it.price && <span className="d-mut">{it.price}</span>}
          </span>
          <span className="d-mut" aria-hidden>₹</span>
          <input className="d-in" inputMode="numeric" value={fee(l.id, i, it)} placeholder="None" aria-label={`Booking fee for ${it.name}, in rupees`}
            onChange={(e) => setDraft({ ...draft, [key(l.id, i)]: e.target.value })} style={{ width: 96 }} />
        </label>
      )))}
      {lists.some((l) => l.items.length > 0) && (
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button className="d-btn primary" type="button" disabled={!changed.length || save.isPending} onClick={send}>{save.isPending ? "Saving" : "Save fees"}</button>
          {changed.length > 0 && <button className="d-btn" type="button" onClick={() => setDraft({})}>Discard</button>}
          {save.isSuccess && !changed.length && <span className="d-mut">Saved</span>}
        </div>
      )}
      {save.isError && <p className="alert" role="alert">{save.error instanceof PageApiError ? save.error.message : "That did not save. Try again."}</p>}
    </section>
  );
}

/** Where the business is: the pin customers find on the map. */
function Place({ tenantId, biz }: { tenantId: string; biz: Business }) {
  const patch = usePatchBusiness(tenantId);
  const saved: LatLng | null = biz.lat != null && biz.lng != null ? { lat: biz.lat, lng: biz.lng } : null;
  const [pin, setPin] = useState<LatLng | null>(saved);
  const moved = !!pin && (!saved || pin.lat !== saved.lat || pin.lng !== saved.lng);
  return (
    <section className="d-card d-pad" aria-labelledby="h-place">
      <div className="d-hd"><p><span className="d-title" id="h-place">Where you are</span><span className="d-mut">Your pin on the map</span></p></div>
      <LocationPicker value={pin} onChange={setPin} hintCenter={saved} />
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button className="d-btn primary" type="button" disabled={!moved || patch.isPending} onClick={() => pin && patch.mutate({ lat: pin.lat, lng: pin.lng })}>
          {patch.isPending ? "Saving" : "Save the pin"}
        </button>
        {moved && <button className="d-btn" type="button" onClick={() => setPin(saved)}>Put it back</button>}
        {patch.isSuccess && !moved && <span className="d-mut">Saved</span>}
      </div>
      {patch.isError && <p className="alert" role="alert">{said(patch.error)}</p>}
    </section>
  );
}

function Hours({ tenantId, biz }: { tenantId: string; biz: Business }) {
  const patch = usePatchBusiness(tenantId);
  const saved: WeekHours = biz.open_hours && Object.keys(biz.open_hours).length ? biz.open_hours : weekFromGoogle(biz.hours);
  const [week, setWeek] = useState<WeekHours>(saved);
  const norm = (w: WeekHours) => JSON.stringify(Object.entries(w).filter(([, v]) => v.length).sort());
  const dirty = norm(week) !== norm(saved);
  return (
    <section className="d-card d-pad" aria-labelledby="h-hours">
      <div className="d-hd"><p><span className="d-title" id="h-hours">Hours</span><span className="d-mut">Your page and the booking helper follow these</span></p></div>
      <WeekEdit value={week} onChange={setWeek} disabled={patch.isPending} />
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button className="d-btn primary" type="button" disabled={!dirty || patch.isPending} onClick={() => patch.mutate({ open_hours: week })}>{patch.isPending ? "Saving" : "Save changes"}</button>
        {dirty && <button className="d-btn" type="button" onClick={() => setWeek(saved)}>Discard</button>}
        {patch.isSuccess && !dirty && <span className="d-mut">Saved</span>}
      </div>
      {patch.isError && <p className="alert" role="alert">{said(patch.error)}</p>}
    </section>
  );
}

function DaysOff({ tenantId, biz }: { tenantId: string; biz: Business }) {
  const patch = usePatchBusiness(tenantId);
  const today = format(new Date(), "yyyy-MM-dd");
  const [day, setDay] = useState("");
  const ahead = (biz.closed_dates ?? []).filter((d) => d >= today).sort();
  const save = (dates: string[]) => patch.mutate({ closed_dates: dates });
  return (
    <section className="d-card d-pad" aria-labelledby="h-off">
      <div className="d-hd"><p><span className="d-title" id="h-off">Days off</span><span className="d-mut">A holiday or a day away. Nobody can book you on these days</span></p></div>
      <div className="pills">
        {ahead.map((d) => (
          <span key={d} className="pill" style={{ gap: 6 }}>
            {dayLong("en", new Date(`${d}T12:00:00`))}
            <button type="button" aria-label={`Open again on ${d}`} onClick={() => save((biz.closed_dates ?? []).filter((x) => x !== d))} style={{ display: "grid", color: "var(--ink-2)" }}>
              <Ico name="close" size={13} sw={2.6} />
            </button>
          </span>
        ))}
        {ahead.length === 0 && <span className="d-mut">No days off ahead. You take bookings on every day you are open.</span>}
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input className="d-in" type="date" min={today} value={day} onChange={(e) => setDay(e.target.value)} aria-label="A day you are closed" style={{ maxWidth: 200 }} />
        <button className="d-btn" type="button" disabled={!day || ahead.includes(day) || patch.isPending}
          onClick={() => { save([...(biz.closed_dates ?? []), day]); setDay(""); }}>Add a day off</button>
      </div>
      {patch.isError && <p className="alert" role="alert">{said(patch.error)}</p>}
    </section>
  );
}

function People({ tenantId }: { tenantId: string }) {
  const people = usePeople(tenantId).data;
  const set = useSetPeople(tenantId);
  const [email, setEmail] = useState("");
  if (!people) return null;
  return (
    <section className="d-card d-pad" aria-labelledby="h-people">
      <div className="d-hd"><p><span className="d-title" id="h-people">People</span><span className="d-mut">Who can sign in and run this business with you</span></p></div>
      <div className="d-rows">
        <div className="d-row">
          <span className="av" aria-hidden>{initials(people.owner.split("@")[0].replace(/[._-]+/g, " "))}</span>
          <span className="grow"><span>{people.owner}</span><span className="d-mut">Owner. Can change everything</span></span>
        </div>
        {people.people.map((p) => (
          <div key={p} className="d-row">
            <span className="av" aria-hidden>{initials(p.split("@")[0].replace(/[._-]+/g, " "))}</span>
            <span className="grow"><span>{p}</span><span className="d-mut">Staff. Bookings, chats and customers</span></span>
            {people.can_change && <button className="d-btn" type="button" disabled={set.isPending} onClick={() => set.mutate(people.people.filter((x) => x !== p))}>Remove</button>}
          </div>
        ))}
      </div>
      {people.can_change ? (
        <div style={{ display: "flex", gap: 8 }}>
          <input className="d-in" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Their Google email" aria-label="Their Google email" />
          <button className="d-btn" type="button" disabled={!email.includes("@") || set.isPending}
            onClick={() => { set.mutate([...people.people, email.trim().toLowerCase()]); setEmail(""); }}>Add a person</button>
        </div>
      ) : <p className="d-mut">Only the owner can add or remove people.</p>}
      {set.isError && <p className="alert" role="alert">{said(set.error)}</p>}
    </section>
  );
}

function OffTheMap({ tenantId }: { tenantId: string }) {
  const publish = useSetPublished(tenantId);
  const [sure, setSure] = useState(false);
  return (
    <section className="d-card d-pad" aria-labelledby="h-off-map">
      <p className="d-title" id="h-off-map">Take the business off the map</p>
      <p className="d-mut">Your page leaves the map and its link stops opening for customers. Bookings already made stay with you, and you can go live again.</p>
      {sure ? (
        <div style={{ display: "flex", gap: 8 }}>
          <button className="d-btn" type="button" onClick={() => setSure(false)}>Keep it on</button>
          <button className="d-btn bad" type="button" disabled={publish.isPending} onClick={() => publish.mutate(false)}>Take it off</button>
        </div>
      ) : <button className="d-btn bad" type="button" onClick={() => setSure(true)} style={{ alignSelf: "flex-start" }}>Take it off the map</button>}
    </section>
  );
}
