/**
 * Helpers (design board 19, the laptop): what each helper does for the
 * business, switched on or off, with the settings an owner changes most
 * (a reminder before the visit, asking the customer to confirm). Booking fees
 * are set on each service, in Settings.
 * Settings of other kinds (a list of services, each stylist's week) stay on
 * the full settings page. The helper that answers questions says how many
 * it answered itself.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { getStats, type ConfigField, type InstalledAgent, type MarketplaceAgent } from "@/lib/api/admin-v2";
import { useInstalledAgents, useMarketplace, usePatchAgent } from "@/lib/queries/admin";

import { useOwner } from "./owner";

const SIMPLE = new Set(["number", "money", "boolean"]);

export default function Helpers() {
  const { tenantId } = useOwner();
  const installed = useInstalledAgents(tenantId).data?.agents ?? [];
  const market = useMarketplace().data?.agents ?? [];
  const on = installed.filter((a) => a.enabled).length;
  return (
    <>
      <div className="n-head">
        <div>
          <h1>Helpers</h1>
          <p className="d-mut">{installed.length ? `${on} of ${installed.length} working for you` : "No helpers yet"}</p>
        </div>
      </div>
      <div className="n-grid">
        {installed.map((a) => <HelperCard key={a.slug} tenantId={tenantId} a={a} m={market.find((x) => x.slug === a.slug)} />)}
      </div>
    </>
  );
}

function HelperCard({ tenantId, a, m }: { tenantId: string; a: InstalledAgent; m?: MarketplaceAgent }) {
  const patch = usePatchAgent(tenantId);
  // A booking fee is set on each service, in Settings, not once per helper.
  const fields = Object.entries(m?.config_schema ?? {}).filter(([k, f]) => SIMPLE.has(f.type) && k !== "deposit_cents") as [string, ConfigField][];
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const value = (k: string, f: ConfigField) => (k in draft ? draft[k] : a.config[k] ?? f.default);
  const dirty = Object.keys(draft).length > 0;
  const answers = a.slug === "enquiry-generic";
  const stats = useQuery({ queryKey: ["stats", tenantId, 30], queryFn: () => getStats(tenantId, 60, 30), enabled: answers });
  const q = stats.data?.questions;
  return (
    <section className="d-card d-pad s6" aria-label={m?.display_name ?? a.slug}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
        <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
          <span className="d-title">{m?.display_name ?? a.slug}</span>
          <span className="d-mut">{m?.description ?? ""}</span>
        </span>
        <button className="switch" type="button" role="switch" aria-checked={a.enabled} aria-label={m?.display_name ?? a.slug}
          disabled={patch.isPending} onClick={() => patch.mutate({ slug: a.slug, body: { enabled: !a.enabled } })} />
      </div>
      {answers && q && (
        <div className="d-row" style={{ gap: 10 }}>
          <span className="d-val" style={{ fontSize: 24 }}>{Math.max(0, q.asked - q.handed_on)}</span>
          <span className="d-mut">of {q.asked} questions answered itself, last 30 days{q.waiting ? `. ${q.waiting} waiting for you` : ""}</span>
        </div>
      )}
      {a.enabled && fields.length > 0 && (
        <div className="d-rows">
          {fields.map(([k, f]) => (
            <div key={k} className="d-row" style={{ gap: 12 }}>
              <span className="grow"><span>{f.label}</span>{f.hint && <span className="d-mut">{f.hint}</span>}</span>
              {f.type === "boolean" ? (
                <button className="switch" type="button" role="switch" aria-checked={!!value(k, f)} aria-label={f.label}
                  onClick={() => setDraft({ ...draft, [k]: !value(k, f) })} />
              ) : (
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  {f.type === "money" && <span className="d-mut">₹</span>}
                  <input className="d-in" type="number" min={0} style={{ width: 96 }} aria-label={f.label}
                    value={f.type === "money" ? Number(value(k, f) ?? 0) / 100 : Number(value(k, f) ?? 0)}
                    onChange={(e) => setDraft({ ...draft, [k]: f.type === "money" ? Math.round(Number(e.target.value) * 100) : Number(e.target.value) })} />
                  {f.unit && <span className="d-mut">{f.unit}</span>}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      {dirty && (
        <div style={{ display: "flex", gap: 8 }}>
          <button className="d-btn primary" type="button" disabled={patch.isPending}
            onClick={() => patch.mutate({ slug: a.slug, body: { config: { ...a.config, ...draft } } }, { onSuccess: () => setDraft({}) })}>Save changes</button>
          <button className="d-btn" type="button" onClick={() => setDraft({})}>Discard</button>
        </div>
      )}
      {patch.isError && <p className="alert" role="alert">That did not save. Try again.</p>}
    </section>
  );
}
