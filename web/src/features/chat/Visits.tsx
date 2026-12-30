/**
 * Your bookings (design board 8): a sheet over the map, opened from the
 * person button. What is coming up, soonest first, with Directions for the
 * next one, Change time and Cancel; then the earlier ones, latest first, with
 * Book again. Cancelling asks once, in place, and the shop is told in its
 * dashboard feed.
 *
 * Which bookings are this person's is the server's call: this browser's
 * guest cookie, or a Google sign in (surface/reservations.py).
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Ico } from "@/features/map/icons";
import { IN_APP, useBack, useToast } from "@/features/map/hooks";
import { clockOf, dayLong, say, useLang, type Lang } from "@/features/page/lang";
import { readMe } from "@/features/page/me";
import { directionsHref, reviewHref } from "@/features/page/rules";
import { cancelReservation, getReservations, type Reservation } from "@/lib/api/reservations";

function whenWords(lang: Lang, iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const sameDay = d.toDateString() === new Date().toDateString();
  return `${sameDay ? say(lang, "today") : dayLong(lang, d)}, ${clockOf(d)}`;
}

export default function Visits() {
  const lang = useLang();
  const qc = useQueryClient();
  const [toast, showToast] = useToast();
  const [asking, setAsking] = useState<string | null>(null);
  const me = readMe();
  const list = useQuery({ queryKey: ["reservations"], queryFn: getReservations, staleTime: 0 });

  const cancel = useMutation({
    mutationFn: (r: Reservation) => cancelReservation(r.tenant_id, r.booking_id),
    onSuccess: (_d, r) => {
      setAsking(null);
      showToast(say(lang, "cancelledToast", { name: r.business_name }));
      void qc.invalidateQueries({ queryKey: ["reservations"] });
    },
  });

  const rows = list.data ?? [];
  const ahead = rows.filter((r) => r.upcoming);
  const behind = rows.filter((r) => !r.upcoming);
  const back = useBack();
  const close = () => back("/");

  const item = (r: Reservation, i: number) => {
    const next = r.upcoming && i === 0;
    const gone = r.status === "cancelled";
    const tag = r.upcoming ? "" : gone ? say(lang, "cancelledTag") : r.status === "no_show" ? say(lang, "missedTag") : say(lang, "wentTag");
    const what = [r.service, r.payment_status === "paid" ? say(lang, "depositPaid") : r.status === "pending_payment" ? say(lang, "depositUnpaid") : ""].filter(Boolean).join(". ");
    const place = { lat: r.lat ?? undefined, lng: r.lng ?? undefined, id: r.place_id, name: r.business_name, address: r.address ?? "" };
    const isAsking = asking === r.booking_id;
    const review = reviewHref(r);
    return (
      <div key={r.booking_id} className="group" style={{ background: "var(--bg)" }}>
        <div className="line" style={{ alignItems: "flex-start", paddingTop: 12, paddingBottom: 12 }}>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span className="t-head" style={{ display: "block", ...(gone ? { textDecoration: "line-through", color: "var(--ink-2)" } : {}) }}>
              {whenWords(lang, r.slot)}
            </span>
            <span className="t-sub" style={{ display: "block" }}>{r.business_name}</span>
            {what && <span className="t-foot" style={{ display: "block" }}>{what}</span>}
          </span>
          {tag && <span className="chip-s">{tag}</span>}
        </div>
        {r.upcoming && !isAsking && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "0 0 14px" }}>
            {next && r.lat != null && r.lng != null && (
              <a className="btn primary wide" href={directionsHref(place)} target="_blank" rel="noreferrer">{say(lang, "directions")}</a>
            )}
            <div style={{ display: "flex", gap: 8 }}>
              <Link className="btn plain" to={`/${r.tenant_id}/book?move=${encodeURIComponent(r.booking_id)}`} state={IN_APP} style={{ flex: 1 }}>{say(lang, "changeTime")}</Link>
              <button className="btn plain" type="button" onClick={() => setAsking(r.booking_id)} style={{ flex: 1, color: "var(--closed)" }}>{say(lang, "cancel")}</button>
            </div>
          </div>
        )}
        {isAsking && (
          <div className="slip" style={{ margin: "0 0 14px" }}>
            <p className="t-head">{say(lang, "cancelWhen", { when: lang === "en" ? whenWords(lang, r.slot).replace(/^Today/, "today") : whenWords(lang, r.slot) })}</p>
            <p className="t-sub">{say(lang, "isTold", { name: r.business_name })}</p>
            {cancel.isError && <p className="alert" role="alert">{say(lang, "failed", { reason: String(cancel.error?.message ?? "") })}</p>}
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn plain" type="button" onClick={() => setAsking(null)} style={{ flex: 1, minHeight: 42, fontSize: 15 }}>{say(lang, "keepIt")}</button>
              <button className="btn plain" type="button" disabled={cancel.isPending} onClick={() => cancel.mutate(r)}
                style={{ flex: 1, minHeight: 42, fontSize: 15, background: "var(--closed)", color: "#FFFFFF" }}>
                {say(lang, "cancelVisit")}
              </button>
            </div>
          </div>
        )}
        {!r.upcoming && (
          <div style={{ padding: "0 0 12px", display: "flex", gap: 18 }}>
            <Link className="d-link" to={`/${r.tenant_id}/book`} state={IN_APP}>{say(lang, "bookAgain")}</Link>
            {review && <a className="d-link" href={review} target="_blank" rel="noreferrer">{say(lang, "reviewGoogle")}</a>}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <div className="modal-scrim" onClick={close} />
      <div className="p modal" role="dialog" aria-modal="true" aria-labelledby="v-title">
        <div className="grab" />
        <div className="modal-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 className="t-title" id="v-title">{say(lang, "yourBookings")}</h1>
            {me && <p className="t-sub">{[me.name, me.phone].filter(Boolean).join(", ")}</p>}
          </div>
          <button className="ibtn" type="button" aria-label={say(lang, "cancel")} onClick={close}>
            <span className="close-dot"><Ico name="close" size={14} sw={2.8} /></span>
          </button>
        </div>
        <div className="modal-body" style={{ padding: "4px 16px 28px", display: "flex", flexDirection: "column", gap: 10 }}>
          {list.isPending && <div style={{ height: 120, borderRadius: 16, background: "var(--bg)" }} aria-busy />}
          {list.isError && <p className="t-sub">{say(lang, "pageFailed")}</p>}
          {list.isSuccess && rows.length === 0 && <p className="t-sub" style={{ padding: "12px 4px" }}>{say(lang, "noBookingsYet")}</p>}
          {ahead.length > 0 && <h2 className="t-sec" style={{ padding: "12px 4px 0" }}>{say(lang, "comingUp")}</h2>}
          {ahead.map(item)}
          {behind.length > 0 && <h2 className="t-sec" style={{ padding: "12px 4px 0" }}>{say(lang, "earlier")}</h2>}
          {behind.map((r, i) => item(r, i + ahead.length))}
          <p className="t-foot" style={{ textAlign: "center", paddingTop: 10 }}>{say(lang, "bookingsCome")}</p>
        </div>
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
