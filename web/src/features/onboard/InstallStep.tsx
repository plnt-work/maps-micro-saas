import { useState } from "react";

import { OnboardApiError } from "@/lib/api/onboard";
import type { MarketplaceAgent } from "@/lib/api/admin-v2";
import { useBusiness, useMarketplace } from "@/lib/queries/admin";
import { useInstallFirstAgent } from "@/lib/queries/onboard";
import { fits, initFromSchema } from "@/features/agents/config-schema";

import { Next, Refused, Step } from "./parts";
import { errText } from "./types";

/**
 * What the page can do for customers. Each helper is a row with a switch:
 * the ones made for this kind of business, already switched on. A helper
 * that takes bookings books inside the business's opening hours; everything
 * else about it (how long a booking lasts, reminders) keeps its usual
 * setting and is changed later, under Helpers.
 *
 * A helper that is already there (the page was refreshed) counts as added.
 */
export function InstallStep({ tenantId, onInstalled }: { tenantId: string; onInstalled: () => void }) {
  const marketQ = useMarketplace();
  const bizQ = useBusiness(tenantId);
  const install = useInstallFirstAgent();
  // What the owner switched by hand; everything else follows the suggestion.
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const kind = bizQ.data?.kind ?? "";
  const hasHours = Object.keys(bizQ.data?.open_hours ?? {}).length > 0;
  // One that cannot be added yet is not offered.
  const all = (marketQ.data?.agents ?? []).filter((a) => a.available !== false);
  const offered = kind ? all.filter((a) => fits(a, kind)) : all;
  // Suggested: all of them for a business whose kind is known; when it is
  // not, only the ones that suit any business, since nobody should start
  // taking table bookings by accident. Bookings come from the helper made
  // for the kind, or from Appointments when no helper is made for it.
  const anyKind = (a: MarketplaceAgent) => a.vertical.split(",").some((v) => v.trim() === "any");
  const books = (a: MarketplaceAgent) => a.tools.includes("create_booking");
  const ownBooker = !!kind && offered.some((a) => books(a) && !anyKind(a));
  const suggested = (a: MarketplaceAgent) => (books(a) && anyKind(a) ? !ownBooker : !!kind || anyKind(a));
  const on = (a: MarketplaceAgent) => picked[a.slug] ?? suggested(a);
  const chosen = offered.filter(on);

  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      for (const a of chosen) {
        const config = initFromSchema(a.config_schema);
        // No hours of its own: it books inside the business's opening hours.
        if (hasHours) delete config.open_hours;
        try {
          await install.mutateAsync({ tenant_id: tenantId, slug: a.slug, config });
        } catch (e) {
          if (!(e instanceof OnboardApiError && e.status === 409)) throw e;
        }
      }
      onInstalled();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Step title="What your page can do" note="These answer customers and take bookings on your page, at any hour. Switch off what you do not want.">
      {marketQ.isPending || bizQ.isPending ? (
        <div className="group" style={{ height: 200 }} aria-busy />
      ) : offered.length === 0 ? (
        <p className="t-sub">Nothing can be added right now. You can add these later, under Helpers.</p>
      ) : (
        <div className="group">
          {offered.map((a) => (
            <div key={a.slug} className="line" style={{ gap: 12, alignItems: "center", paddingTop: 12, paddingBottom: 12 }}>
              <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", opacity: on(a) ? 1 : 0.7 }}>
                <span className="t-head">{a.display_name}</span>
                <span className="t-foot">{a.description}</span>
              </span>
              <button className="switch" type="button" role="switch" aria-checked={on(a)} aria-label={`Add ${a.display_name}`} disabled={busy}
                onClick={() => setPicked({ ...picked, [a.slug]: !on(a) })} />
            </div>
          ))}
        </div>
      )}
      <p className="t-foot">You set each one up in detail later, under Helpers: how long a booking lasts, reminders, and more.</p>
      <Next busy={busy} disabled={chosen.length === 0} onNext={() => void submit()} />
      {error && <Refused>{error}</Refused>}
    </Step>
  );
}
