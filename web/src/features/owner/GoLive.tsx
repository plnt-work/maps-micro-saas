/**
 * What is left before a new business is on the map, at the top of Today and
 * Your page until it is live (the old dashboard's "On the map", in the clean
 * design): show that the business is yours (a code to an email address,
 * then a check by the people who run plnt, usually within a day), have a
 * pin and opening hours, then Go live. Customers can open the page only once
 * it is checked. Without hours a business added by hand would take bookings
 * at any hour, so they are asked for too.
 */
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { OnboardApiError, verifyConfirm, verifyStart } from "@/lib/api/onboard";
import { useBusiness, useSetPublished } from "@/lib/queries/admin";
import { Ico } from "@/features/map/icons";

const said = (e: unknown) =>
  e instanceof OnboardApiError && e.detail ? e.detail : "That did not work. Check your connection and try again.";

export default function GoLive({ tenantId }: { tenantId: string }) {
  const biz = useBusiness(tenantId).data;
  const publish = useSetPublished(tenantId);
  if (!biz || biz.published) return null;
  const claim = biz.verification ?? "unverified";
  const verified = claim === "verified";
  const placed = biz.lat != null && biz.lng != null;
  const timed = ((biz.hours as { periods?: unknown[] } | null | undefined)?.periods?.length ?? 0) > 0;
  const settings = `/business/settings?tenant=${encodeURIComponent(tenantId)}`;
  return (
    <section className="card" aria-labelledby="h-live" style={{ display: "flex", flexDirection: "column", gap: 14, marginBottom: 12 }}>
      <div>
        <p className="t-head" id="h-live">Your page is not on the map yet</p>
        <p className="t-sub">{verified ? "It opens from its link. Put it on the map when you are ready." : "Only you can open it for now."}</p>
      </div>
      <ol style={{ display: "flex", flexDirection: "column", gap: 14, listStyle: "none", margin: 0, padding: 0 }}>
        <Step n={1} done={verified} title="Show that the business is yours">
          {claim === "review" ? <p className="t-sub">We are checking your claim. It usually takes a day, and we email you when it is done.</p>
            : claim === "declined" ? <p className="t-sub" role="status">We could not confirm that this business is yours.</p>
            : !verified && <Verify tenantId={tenantId} pending={claim === "pending"} />}
        </Step>
        <Step n={2} done={placed} title="Set where you are">
          {!placed && <a className="d-link" href={settings}>Drop your pin</a>}
        </Step>
        <Step n={3} done={timed} title="Set your opening hours">
          {!timed && <a className="d-link" href={settings}>Set your hours</a>}
        </Step>
      </ol>
      <button className="btn primary wide" type="button" disabled={publish.isPending || !(verified && placed && timed)} onClick={() => publish.mutate(true)}>
        {publish.isPending ? "Saving" : "Go live on the map"}
      </button>
      {publish.isError && <p className="alert" role="alert">That did not save. Try again.</p>}
    </section>
  );
}

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children?: React.ReactNode }) {
  return (
    <li style={{ display: "flex", gap: 12 }}>
      <span aria-hidden style={{
        flex: "none", width: 24, height: 24, borderRadius: 12, display: "grid", placeItems: "center", fontSize: 12, fontWeight: 600,
        background: done ? "var(--ink)" : "var(--surface)", color: done ? "#FFFFFF" : "var(--ink)", boxShadow: done ? "none" : "inset 0 0 0 1px var(--line)",
      }}>
        {done ? <Ico name="check" size={14} sw={2.6} /> : n}
      </span>
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        <span style={{ fontSize: 15, lineHeight: "24px", fontWeight: done ? 400 : 600, color: done ? "var(--ink-2)" : "var(--ink)" }}>
          {title}{done && <span className="sr-only">, done</span>}
        </span>
        {children}
      </div>
    </li>
  );
}

function Verify({ tenantId, pending }: { tenantId: string; pending: boolean }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["business", tenantId] });
  const start = useMutation({ mutationFn: () => verifyStart(tenantId, email.trim()), onSuccess: refresh });
  const confirm = useMutation({ mutationFn: () => verifyConfirm(tenantId, code.trim()), onSuccess: refresh });
  const sent = pending || start.data?.status === "pending";
  return (
    <>
      <p className="t-sub">An email address we can reach you at: we send it a code. Then we check your claim, which usually takes a day.</p>
      <div className="group">
        <input className="line-in" type="email" inputMode="email" aria-label="Your email for this business" placeholder="you@yourbusiness.com"
          value={email} onChange={(e) => setEmail(e.target.value)} style={{ minHeight: 48 }} />
      </div>
      <button className="btn plain" type="button" disabled={!email.includes("@") || start.isPending} onClick={() => start.mutate()} style={{ minHeight: 44, fontSize: 15 }}>
        {start.isPending ? "Sending" : sent ? "Send it again" : "Send the code"}
      </button>
      {start.isError && <p className="alert" role="alert">{said(start.error)}</p>}
      {start.data?.dev_code ? (
        <p className="t-foot">This test server sends no email. Your code is {start.data.dev_code}.</p>
      ) : start.data?.status === "pending" && !start.data.sent && (
        <p className="alert" role="alert">The email could not be sent. Try again in a little while.</p>
      )}
      {sent && (
        <>
          <div className="group">
            <input className="line-in" inputMode="numeric" autoComplete="one-time-code" aria-label="The code" placeholder="The code"
              value={code} onChange={(e) => setCode(e.target.value)} style={{ minHeight: 48 }} />
          </div>
          <button className="btn primary" type="button" disabled={code.trim().length < 4 || confirm.isPending} onClick={() => confirm.mutate()} style={{ minHeight: 44, fontSize: 15 }}>
            {confirm.isPending ? "Checking" : "Confirm"}
          </button>
        </>
      )}
      {confirm.isError && <p className="alert" role="alert">{said(confirm.error)}</p>}
    </>
  );
}
