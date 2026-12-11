import { useState } from "react";

import { OnboardApiError } from "@/lib/api/onboard";
import type { MarketplaceAgent } from "@/lib/api/admin-v2";
import { useBusiness, useMarketplace } from "@/lib/queries/admin";
import { useInstallFirstAgent } from "@/lib/queries/onboard";
import { fits, initFromSchema } from "@/features/agents/config-schema";
import { Switch } from "@/features/page/editor/controls";
import { Empty, Loading, Row, Rows, Section } from "@/features/console/parts";

import { Next, Refused, Step } from "./parts";
import { errText } from "./types";

/**
 * Step 5: what the page can do for customers. Each agent is a row with a
 * switch: the ones made for this kind of business, already switched on. An
 * agent that takes bookings starts inside the business's own opening hours;
 * everything else about it (how long a booking lasts, reminders) keeps its
 * usual setting and is changed later under Agents.
 *
 * An agent that is already there (the page was refreshed) counts as added.
 */
export function InstallStep({
  tenantId,
  onInstalled,
}: {
  tenantId: string;
  onInstalled: () => void;
}) {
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
  // not, only the one that suits any business (answering questions), since
  // nobody should start taking table bookings by accident.
  const suggested = (a: MarketplaceAgent) => !!kind || a.vertical.split(",").some((v) => v.trim() === "any");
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
    <Step
      title="What your page can do"
      note="These answer customers and take bookings on your page, at any hour. Switch off what you do not want."
    >
      <Section>
        {marketQ.isLoading || bizQ.isLoading ? (
          <Loading />
        ) : offered.length === 0 ? (
          <Empty>Nothing can be added right now. You can add these later, under Agents.</Empty>
        ) : (
          <Rows>
            {offered.map((a) => (
              <Row
                key={a.slug}
                title={a.display_name}
                note={a.description}
                wrap
                muted={!on(a)}
                trailing={
                  <Switch
                    on={on(a)}
                    label={`Add ${a.display_name}`}
                    disabled={busy}
                    onChange={(value) => setPicked({ ...picked, [a.slug]: value })}
                  />
                }
              />
            ))}
          </Rows>
        )}
      </Section>
      <p className="m-0 text-[14px] leading-5 text-bp-ink-2">
        You set each one up in detail later, under Agents: how long a booking lasts, reminders, and more.
      </p>
      <Next busy={busy} disabled={marketQ.isLoading || bizQ.isLoading} onNext={() => void submit()} />
      {error && <Refused>{error}</Refused>}
    </Step>
  );
}
