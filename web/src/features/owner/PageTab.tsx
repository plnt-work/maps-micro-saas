/**
 * Your page (design board 12): the page as customers see it, and the way to
 * change it by saying so. The owner writes what to change ("closed on 1
 * January"); the helper answers with the change, one plain line per change,
 * and nothing is saved until Apply. Below: what is on the page, each part
 * opening the editor, and the helpers with their switches.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { listInstalledAgents, patchAgent } from "@/lib/api/admin-v2";
import { askHelper, postPageOps, type HelperReply } from "@/lib/api/page";
import { useBusiness } from "@/lib/queries/admin";
import { useStorefront } from "@/lib/queries/storefront";
import { money } from "@/lib/format";
import { weekRows } from "@/features/page/hours";
import { ShopBody } from "@/features/page/ShopPage";
import { actionBlocked } from "@/features/page/rules";
import { Ico } from "@/features/map/icons";
import { IN_APP, useToast } from "@/features/map/hooks";
import { shareLink } from "@/features/map/look";

import GoLive from "./GoLive";
import { useDesk, useOwner } from "./owner";

const EXAMPLES = ["Add that there is parking in front", "Add that you take UPI and cards", "Show the hours above the photos"];

/** What each helper does, in the owner's words. Others show by their name. */
const HELPERS: Record<string, [string, string]> = {
  "enquiry-generic": ["Answers questions", "Answers from your page. What it does not know comes to you"],
};
const BOOKS = ["Takes bookings", "Books visits on your page and in chats, and asks your questions first"] as [string, string];

export default function PageTab() {
  const { tenantId } = useOwner();
  const desk = useDesk();
  const qc = useQueryClient();
  const [toast, showToast] = useToast();
  const [ask, setAsk] = useState("");
  const [reply, setReply] = useState<HelperReply | null>(null);
  const store = useStorefront(tenantId);
  const agents = useQuery({ queryKey: ["agents", tenantId], queryFn: () => listInstalledAgents(tenantId) });
  const own = useBusiness(tenantId).data;
  const b = store.data?.business;
  const page = store.data?.page;
  const live = !!own?.published && own.verification === "verified";
  const editor = `/your-page?tenant=${encodeURIComponent(tenantId)}`;

  const helper = useMutation({
    mutationFn: (message: string) => askHelper(tenantId, message, []),
    onSuccess: setReply,
    onError: (e) => setReply({ say: e instanceof Error && e.message ? e.message : "The helper cannot answer right now.", proposal: null }),
  });
  const apply = useMutation({
    mutationFn: () => postPageOps(tenantId, reply!.proposal!.version, reply!.proposal!.ops),
    onSuccess: () => {
      setReply(null);
      setAsk("");
      void qc.invalidateQueries({ queryKey: ["storefront", tenantId] });
      showToast("Changed on your page");
    },
    onError: () => showToast("Your page changed in the meantime. Ask again."),
  });
  const flip = useMutation({
    mutationFn: ({ slug, on }: { slug: string; on: boolean }) => patchAgent(tenantId, slug, { enabled: on }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["agents", tenantId] }),
  });
  const send = (text: string) => {
    const t = text.trim();
    if (!t) return;
    setAsk(t);
    setReply(null);
    helper.mutate(t);
  };

  const services = (page?.sections ?? []).flatMap((s) => (s.type === "services" && s.on ? s.data.items : []));
  const prices = services.map((s) => Number(String(s.price).replace(/[^\d.]/g, ""))).filter((x) => x > 0);
  const about = (page?.sections ?? []).find((s) => s.type === "text" && s.on);
  const parts: [string, string][] = page && b ? [
    // The first button customers see: one with nothing behind it is left out.
    ["Main button", (() => { const a = page.actions.find((x) => !actionBlocked(x, b, store.data?.agents ?? [])); return a ? a.label || a.type.charAt(0).toUpperCase() + a.type.slice(1) : "None"; })()],
    ["Photos", String(b.photos?.length ?? 0)],
    ["About", about?.type === "text" ? about.data.name || about.data.body.slice(0, 28) : ""],
    ["Fees", prices.length ? (Math.min(...prices) === Math.max(...prices) ? money(Math.min(...prices) * 100, "INR") : `From ${money(Math.min(...prices) * 100, "INR")} to ${money(Math.max(...prices) * 100, "INR")}`) : ""],
    ["Hours", weekRows(b.hours).map((r) => r.hours).find((h) => h && !/closed/i.test(h)) ?? "Not set"],
    ["Answers", String(store.data?.faq_questions.length ?? 0)],
  ] : [];

  const askCard = (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 14 }}>
        <form className="glass thick" onSubmit={(e) => { e.preventDefault(); send(ask); }}
          style={{ display: "flex", alignItems: "center", gap: 8, borderRadius: 26, padding: "5px 5px 5px 16px", background: "var(--surface)" }}>
          <input placeholder="Tell the helper what to change" aria-label="Tell the helper what to change" value={ask}
            onChange={(e) => setAsk(e.target.value)} style={{ flex: 1, minWidth: 0, height: 42, border: 0, background: "none", fontSize: 17, outline: "none" }} />
          <button className="gbtn" type="submit" aria-label="Ask the helper" disabled={!ask.trim() || helper.isPending}
            style={{ width: 42, height: 42, background: ask.trim() ? "var(--accent)" : "var(--fill-2)", color: ask.trim() ? "var(--on-accent)" : "var(--ink-2)" }}>
            <Ico name="send" size={19} sw={2.2} />
          </button>
        </form>
        <div className="hscroll">
          {EXAMPLES.map((x) => <button key={x} className="pill" type="button" onClick={() => send(x)}>{x}</button>)}
        </div>
        {helper.isPending && <p className="t-foot" aria-busy style={{ padding: "0 4px" }}>The helper is reading your page</p>}
        {reply && (
          <div className="slip">
            <p className="t-foot">{reply.proposal ? "The helper will change this on your page" : reply.say}</p>
            {reply.proposal?.changes.map((c) => <p key={c} className="slip-ch">{c}</p>)}
            {reply.proposal ? (
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn plain" type="button" onClick={() => setReply(null)} style={{ flex: 1, minHeight: 44, fontSize: 15 }}>Not now</button>
                <button className="btn primary" type="button" disabled={apply.isPending} onClick={() => apply.mutate()} style={{ flex: 1, minHeight: 44, fontSize: 15 }}>Apply</button>
              </div>
            ) : (
              <button className="btn plain" type="button" onClick={() => setReply(null)} style={{ minHeight: 44, fontSize: 15 }}>OK</button>
            )}
          </div>
        )}
      </div>
    </>
  );
  const partsBlock = (
    <>
      {parts.length > 0 && (
        <>
          <div className="sec"><h2 className="t-sec">On your page</h2></div>
          <div className="group">
            {parts.map(([label, value]) => (
              <Link key={label} className="line" to={label === "Hours" ? `/business/settings?tenant=${encodeURIComponent(tenantId)}` : editor}>
                <span style={{ flex: "none" }}>{label}</span>
                <span className="t-sub" style={{ flex: 1, minWidth: 0, textAlign: "right", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{value}</span>
                <Ico name="chevron" size={16} style={{ transform: "rotate(-90deg)", color: "var(--ink-3)" }} />
              </Link>
            ))}
          </div>
        </>
      )}
    </>
  );
  const helpersBlock = (
    <>
      {(agents.data?.agents.length ?? 0) > 0 && (
        <>
          <div className="sec"><h2 className="t-sec">Helpers</h2></div>
          <div className="group">
            {agents.data!.agents.map((a) => {
              const [name, what] = HELPERS[a.slug] ?? (/^booking-|^intake-/.test(a.slug) ? BOOKS : [a.slug, ""]);
              return (
                <div key={a.slug} className="line" style={{ gap: 12 }}>
                  <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
                    <span>{name}</span>
                    {what && <span className="t-foot">{what}</span>}
                  </span>
                  <button className="switch" type="button" role="switch" aria-checked={a.enabled} aria-label={name}
                    disabled={flip.isPending} onClick={() => flip.mutate({ slug: a.slug, on: !a.enabled })} />
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );
  const toastEl = (
    <>
      {toast && (
        <div className="toast glass dark" role="status" style={{ position: "fixed", zIndex: 30 }}>
          <Ico name="check" size={18} sw={2.4} />
          {toast}
        </div>
      )}
    </>
  );

  if (desk) {
    return (
      <>
        <div className="n-head">
          <div>
            <h1>Your page</h1>
            <p className="d-mut" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {own ? (live ? <><span className="d-dot" aria-hidden />Live on the map</> : "Not on the map yet") : ""}
            </p>
          </div>
          <div className="n-tools">
            <Link className="d-btn" to={`/${tenantId}`}>See your page</Link>
            {b && <button className="d-btn" type="button" onClick={() => void shareLink(b.name, `${window.location.origin}/${tenantId}`).then((ok) => ok && showToast("Link copied"))}>Share your page</button>}
            <Link className="d-btn" to={`/${tenantId}/poster`} state={IN_APP}>Poster for your counter</Link>
          </div>
        </div>
        <div className="n-grid">
          <div className="s7" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <GoLive tenantId={tenantId} />
            <section className="d-card d-pad" aria-label="Tell the helper what to change">{askCard}</section>
            <section className="d-card d-pad">{partsBlock}{helpersBlock}</section>
          </div>
          <div className="s5">
            <div className="e-sticky">
              <p className="d-mut" style={{ marginBottom: 8 }}>What people see on the map</p>
              {b && page && (
                <div className="d-preview" aria-hidden inert>
                  <div className="scroll">
                    <div className="p" style={{ background: "var(--surface)", minHeight: "100%" }}>
                      <ShopBody tenantId={tenantId} business={b} page={page} agents={store.data?.agents ?? []} onClose={() => {}} onToast={() => {}} preview />
                    </div>
                  </div>
                </div>
              )}
            </div>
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
          <h1>Your page</h1>
          <p className="t-sub" style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {own ? (live ? <><span className="d-dot" aria-hidden />Live on the map</> : "Not on the map yet") : ""}
          </p>
        </div>
      </div>
      <GoLive tenantId={tenantId} />

      {b && page && (
        <div className="card" style={{ padding: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
          <Link to={`/${tenantId}`} aria-label="See your page" style={{ display: "block", height: 230, overflow: "hidden", background: "var(--bg)", position: "relative" }}>
            <div aria-hidden inert style={{ width: 390, transform: "scale(0.6)", transformOrigin: "top left", pointerEvents: "none", position: "absolute", left: "calc(50% - 117px)", top: 8 }}>
              <div className="p" style={{ background: "var(--surface)", borderRadius: 28, paddingTop: 18 }}>
                <ShopBody tenantId={tenantId} business={b} page={page} agents={store.data?.agents ?? []} onClose={() => {}} onToast={() => {}} preview />
              </div>
            </div>
          </Link>
          <div style={{ padding: "14px 16px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
            <p className="t-head">{b.name}</p>
            <div style={{ display: "flex", gap: 8 }}>
              <Link className="btn plain" to={`/${tenantId}`} style={{ flex: 1, minHeight: 44, fontSize: 15 }}>See your page</Link>
              <button className="btn primary" type="button" style={{ flex: 1, minHeight: 44, fontSize: 15 }}
                onClick={() => void shareLink(b.name, `${window.location.origin}/${tenantId}`).then((ok) => ok && showToast("Link copied"))}>
                Share your page
              </button>
            </div>
            <Link className="btn plain" to={`/${tenantId}/poster`} state={IN_APP} style={{ minHeight: 44, fontSize: 15 }}>Poster for your counter</Link>
          </div>
        </div>
      )}

      {askCard}
      {partsBlock}
      {helpersBlock}
      {toastEl}
    </div>
  );
}
