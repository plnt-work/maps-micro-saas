import { useState } from "react";
import { Bot, Check } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/cn";
import { OnboardApiError } from "@/lib/api/onboard";
import type { MarketplaceAgent } from "@/lib/api/admin-v2";
import { useMarketplace } from "@/lib/queries/admin";
import { useInstallFirstAgent } from "@/lib/queries/onboard";
import { AgentConfigForm } from "@/features/agents/AgentConfigForm";
import { initFromSchema } from "@/features/agents/config-schema";

import { CopyField } from "./CopyField";
import { errText } from "./types";

type ConfigValue = Record<string, unknown>;

/**
 * Step 5 — choose one or more agents from the marketplace and configure
 * them inline before install.
 *
 * Each catalog entry is a selectable card; selecting it reveals its
 * config form (rendered from `config_schema`). "Install" installs every
 * selected agent (POST /v1/onboard/install per slug with its config).
 * A 409 (already installed, e.g. after a refresh) is treated as success.
 *
 * The one-time api_key panel renders only while the key is still in memory
 * from the create call.
 */
export function InstallStep({
  tenantId,
  apiKey,
  onInstalled,
}: {
  tenantId: string;
  apiKey: string | null;
  onInstalled: () => void;
}) {
  const marketQ = useMarketplace();
  const install = useInstallFirstAgent();

  // slug → config (present == selected)
  const [selected, setSelected] = useState<Record<string, ConfigValue>>({});
  const [error, setError] = useState<string | null>(null);

  const agents = marketQ.data?.agents ?? [];
  const chosenSlugs = Object.keys(selected);

  const toggle = (a: MarketplaceAgent) => {
    setSelected((prev) => {
      const next = { ...prev };
      if (a.slug in next) delete next[a.slug];
      else next[a.slug] = initFromSchema(a.config_schema);
      return next;
    });
  };

  const setConfig = (slug: string, cfg: ConfigValue) =>
    setSelected((prev) => ({ ...prev, [slug]: cfg }));

  const submit = async () => {
    setError(null);
    try {
      for (const slug of chosenSlugs) {
        try {
          await install.mutateAsync({ tenant_id: tenantId, slug, config: selected[slug] });
        } catch (e) {
          // 409 = already installed — treat as done, keep going.
          if (!(e instanceof OnboardApiError && e.status === 409)) throw e;
        }
      }
      onInstalled();
    } catch (e) {
      setError(errText(e));
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {apiKey && (
        <div className="flex flex-col gap-2 rounded-md border border-paper-600 bg-paper-200 p-4">
          <p className="text-sm font-medium text-ink-700">Your API key</p>
          <CopyField value={apiKey} label="API key" />
          <p className="text-xs text-ink-200">Save it now — it won't be shown again.</p>
        </div>
      )}

      <div>
        <h1 className="text-2xl font-semibold text-ink-700">Add your agents</h1>
        <p className="mt-1 text-sm text-ink-200">
          Pick the agents you want live, then set them up.
        </p>
      </div>

      {marketQ.isLoading && (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      )}

      {marketQ.isError && (
        <p className="text-sm text-ink-200">The agent catalog isn't available right now.</p>
      )}

      {!marketQ.isLoading && agents.length > 0 && (
        <ul className="flex flex-col gap-2">
          {agents.map((a) => {
            const isSelected = a.slug in selected;
            const schema = a.config_schema;
            return (
              <li
                key={a.slug}
                className={cn(
                  "rounded-md border transition-colors",
                  isSelected ? "border-ink-700 bg-white" : "border-paper-600 bg-white",
                )}
              >
                <button
                  type="button"
                  onClick={() => toggle(a)}
                  className="flex w-full items-start gap-3 px-4 py-3 text-left"
                  aria-pressed={isSelected}
                >
                  <span
                    className={cn(
                      "mt-0.5 grid size-5 shrink-0 place-items-center rounded border",
                      isSelected
                        ? "border-ink-700 bg-ink-700 text-paper-100"
                        : "border-paper-600 text-transparent",
                    )}
                  >
                    <Check className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <Bot className="size-3.5 text-iri-blue" />
                      <span className="text-sm font-medium text-ink-700">{a.display_name}</span>
                    </span>
                    <span className="mt-0.5 block text-xs text-ink-100">{a.description}</span>
                  </span>
                </button>

                {isSelected && schema && Object.keys(schema).length > 0 && (
                  <div className="border-t border-paper-600 px-4 py-3">
                    <AgentConfigForm
                      schema={schema}
                      value={selected[a.slug]}
                      onChange={(cfg) => setConfig(a.slug, cfg)}
                      tone="light"
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div>
        <Button onClick={submit} disabled={install.isPending || chosenSlugs.length === 0}>
          {install.isPending
            ? "Installing…"
            : chosenSlugs.length > 1
              ? `Install ${chosenSlugs.length} agents`
              : "Install"}
        </Button>
      </div>
      {error && <p className="text-sm text-rust">{error}</p>}
    </div>
  );
}
