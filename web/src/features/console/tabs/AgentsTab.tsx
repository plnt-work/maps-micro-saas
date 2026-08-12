/**
 * Agents — installed agents + marketplace.
 *
 * Two-column layout:
 *   Left: Installed agents (DataTable). Row toggle = enabled flag,
 *         "Uninstall" via Drawer.
 *   Right: Marketplace cards — filter by vertical. Installed agents
 *         show a "Installed" badge; uninstalled ones a "+ Install"
 *         button that calls the install mutation.
 *
 * "from where they can enable agents they want to put" — that's this tab.
 */
import { useMemo, useState } from "react";
import { AlertCircle, Bot, Check, Clock, ExternalLink, Loader2, Plus, Power, Save, Trash2 } from "lucide-react";

import { DataTable } from "@/components/ui/DataTable";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  Drawer, DrawerBody, DrawerContent, DrawerFooter, DrawerHeader,
} from "@/components/ui/Drawer";

import {
  useInstallAgent,
  useInstalledAgents,
  useMarketplace,
  usePatchAgent,
  useUninstallAgent,
} from "@/lib/queries/admin";
import PageHeader from "../PageHeader";
import { absoluteFromSeconds, relativeFromSeconds } from "@/lib/format";

import { VERTICALS } from "@/features/places/verticals";
import { cn } from "@/lib/cn";
import { AgentConfigForm } from "@/features/agents/AgentConfigForm";
import { initFromSchema } from "@/features/agents/config-schema";

import type { ColumnDef } from "@tanstack/react-table";
import type { ConfigSchema, InstalledAgent, MarketplaceAgent } from "@/lib/api/admin-v2";

interface Props {
  tenantId: string;
}

export default function AgentsTab({ tenantId }: Props) {
  const installedQ = useInstalledAgents(tenantId);
  const [verticalFilter, setVerticalFilter] = useState<string | null>(null);
  const marketQ = useMarketplace(verticalFilter ?? undefined);

  const install = useInstallAgent(tenantId);
  const patch = usePatchAgent(tenantId);
  const uninstall = useUninstallAgent(tenantId);

  const [drawerSlug, setDrawerSlug] = useState<string | null>(null);
  // Per-card error text keyed by slug — a failed install shows inline, never
  // a silent no-op. Cleared when a retry starts.
  const [installErrors, setInstallErrors] = useState<Record<string, string>>({});

  // Install wrapper: clears the prior per-card error, then surfaces any
  // failure inline (never a silent no-op). The MarketplaceCard drives the
  // schema-first config step itself; here we just run the mutation.
  function runInstall(slug: string, config?: Record<string, unknown>) {
    setInstallErrors((e) => {
      const { [slug]: _drop, ...rest } = e;
      return rest;
    });
    install.mutate(
      { slug, config },
      {
        onError: (err) =>
          setInstallErrors((e) => ({
            ...e,
            [slug]: err instanceof Error ? err.message : "Install failed",
          })),
      },
    );
  }

  const installedBySlug: Map<string, InstalledAgent> = useMemo(
    () => new Map((installedQ.data?.agents ?? []).map((a) => [a.slug, a])),
    [installedQ.data],
  );

  const columns: ColumnDef<InstalledAgent>[] = useMemo(
    () => [
      {
        accessorKey: "slug",
        header: "Agent",
        cell: (info) => {
          const a = info.row.original;
          const market = marketQ.data?.agents.find((m) => m.slug === a.slug);
          return (
            <div className="flex items-center gap-2.5">
              <span className="size-7 rounded-lg bg-[color:var(--color-g-blue-tint)] text-[color:var(--color-g-blue)] grid place-items-center">
                <Bot className="size-4" />
              </span>
              <div className="min-w-0">
                <div className="text-[color:var(--color-g-ink)] font-medium leading-tight">
                  {market?.display_name ?? a.slug}
                </div>
                <div className="font-mono text-[10.5px] text-[color:var(--color-g-ink-2)] leading-tight">{a.slug}</div>
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: "enabled",
        header: "State",
        cell: (info) => {
          const a = info.row.original;
          return (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                patch.mutate({ slug: a.slug, body: { enabled: !a.enabled } });
              }}
              className={cn(
                "inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[11px] font-medium border transition-colors outline-none",
                "focus-visible:ring-2 focus-visible:ring-[color:var(--color-g-blue)]/40",
                a.enabled
                  ? "bg-[color:var(--color-g-green-bg)] border-transparent text-[color:var(--color-g-green)] hover:brightness-95"
                  : "bg-[color:var(--color-g-canvas-2)] border-[color:var(--color-g-line)] text-[color:var(--color-g-ink-2)] hover:text-[color:var(--color-g-ink)]",
              )}
              title={a.enabled ? "Disable agent" : "Enable agent"}
            >
              <Power className="size-3" />
              {a.enabled ? "Enabled" : "Disabled"}
            </button>
          );
        },
        size: 130,
      },
      {
        accessorKey: "conversation_count",
        header: "Conversations",
        cell: (info) => <span className="font-mono text-coal-50">{Number(info.getValue())}</span>,
        size: 130,
      },
      {
        accessorKey: "last_used_at",
        header: "Last used",
        cell: (info) => {
          const v = info.getValue() as number | null;
          return <span className="text-coal-200">{v ? relativeFromSeconds(v) : "—"}</span>;
        },
        size: 140,
      },
      {
        accessorKey: "installed_at",
        header: "Installed",
        cell: (info) => <span className="text-coal-200">{absoluteFromSeconds(Number(info.getValue()))}</span>,
        size: 160,
      },
    ],
    [marketQ.data, patch],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Agents"
        description="Installed micro-agents on this tenant + marketplace catalog. Toggle, configure, or install."
      />

      <div className="grid grid-cols-[3fr_2fr] gap-5">
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-[16px] font-medium text-[color:var(--color-g-ink)]">Installed</h2>
            <span className="text-[12px] text-[color:var(--color-g-ink-2)]">
              {installedQ.isLoading ? "loading…" : `${installedQ.data?.agents.length ?? 0} installed`}
            </span>
          </div>
          <DataTable
            data={installedQ.data?.agents ?? []}
            columns={columns}
            loading={installedQ.isLoading}
            getRowId={(a) => a.slug}
            activeRowId={drawerSlug}
            onRowClick={(a) => setDrawerSlug(a.slug)}
            emptyState={
              <EmptyState
                icon={Bot}
                title="No agents installed"
                description="Browse the marketplace on the right to put one to work."
              />
            }
          />
        </section>

        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-[16px] font-medium text-[color:var(--color-g-ink)]">Marketplace</h2>
            <select
              value={verticalFilter ?? ""}
              onChange={(e) => setVerticalFilter(e.target.value || null)}
              className="h-9 px-2.5 rounded-lg border border-[color:var(--color-g-line)] bg-white text-[13px] text-[color:var(--color-g-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--color-g-blue)]/40"
              aria-label="Filter by vertical"
            >
              <option value="">All verticals</option>
              {VERTICALS.map((v) => (
                <option key={v.vertical} value={v.vertical}>{v.label}</option>
              ))}
            </select>
          </div>
          <ul className="space-y-2">
            {marketQ.isLoading && (
              <li className="h-20 rounded-xl bg-[color:var(--color-g-canvas-2)] animate-pulse-soft" />
            )}
            {!marketQ.isLoading && marketQ.isError && (
              <EmptyState
                icon={Bot}
                title="Couldn't load the marketplace"
                description="Check the API and reload to try again."
              />
            )}
            {!marketQ.isLoading && marketQ.data?.agents.length === 0 && (
              <EmptyState
                icon={Bot}
                title="Nothing in this vertical"
                description="Try a different vertical or 'All'."
              />
            )}
            {(marketQ.data?.agents ?? []).map((m) => {
              const installingSlug =
                typeof install.variables === "string"
                  ? install.variables
                  : install.variables?.slug;
              return (
                <MarketplaceCard
                  key={m.slug}
                  m={m}
                  installed={installedBySlug.has(m.slug)}
                  installing={install.isPending && installingSlug === m.slug}
                  error={installErrors[m.slug]}
                  onInstall={(config) => runInstall(m.slug, config)}
                />
              );
            })}
          </ul>
        </section>
      </div>

      <Drawer open={!!drawerSlug} onOpenChange={(o) => !o && setDrawerSlug(null)}>
        {drawerSlug && (() => {
          const a = installedBySlug.get(drawerSlug);
          if (!a) return null;
          const market = marketQ.data?.agents.find((m) => m.slug === a.slug);
          return (
            <AgentDrawer
              tenantId={tenantId}
              agent={a}
              market={market}
              onPatch={(body) => patch.mutate({ slug: a.slug, body })}
              patching={patch.isPending}
              onUninstall={() => {
                uninstall.mutate(a.slug);
                setDrawerSlug(null);
              }}
              uninstalling={uninstall.isPending}
            />
          );
        })()}
      </Drawer>
    </div>
  );
}

/** Opens the agent's live sandbox chat in a new tab, scoped to this tenant
 *  + agent, so the merchant can smoke-test their config immediately. */
function testChatHref(tenantId: string, slug: string): string {
  return `/atlas?tenant=${encodeURIComponent(tenantId)}&agent=${encodeURIComponent(slug)}`;
}

function AgentDrawer({
  tenantId,
  agent,
  market,
  onPatch,
  patching,
  onUninstall,
  uninstalling,
}: {
  tenantId: string;
  agent: InstalledAgent;
  market: MarketplaceAgent | undefined;
  onPatch: (body: { enabled?: boolean; config?: Record<string, unknown> }) => void;
  patching: boolean;
  onUninstall: () => void;
  uninstalling: boolean;
}) {
  const schema = market?.config_schema;
  const hasSchema = !!schema && Object.keys(schema).length > 0;

  return (
    <DrawerContent size="md">
      <DrawerHeader
        title={market?.display_name ?? agent.slug}
        subtitle={agent.slug}
        badge={
          <Badge tone={agent.enabled ? "ok" : "neutral"}>
            {agent.enabled ? "enabled" : "disabled"}
          </Badge>
        }
      />
      <DrawerBody className="space-y-4">
        {market && <p className="text-[13px] text-[color:var(--color-g-ink)]">{market.description}</p>}

        <a
          href={testChatHref(tenantId, agent.slug)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 rounded-md border border-[color:var(--color-g-blue)]/40 bg-[color:var(--color-g-blue-tint)] px-3 py-1.5 text-[12.5px] font-medium text-[color:var(--color-g-blue)] transition-colors hover:brightness-95"
        >
          <ExternalLink className="size-3.5" />
          Test in chat
        </a>

        <section>
          <h3 className="text-[11px] uppercase tracking-wider text-[color:var(--color-g-ink-2)] mb-1.5">Tools</h3>
          <div className="flex flex-wrap gap-1.5">
            {(market?.tools ?? []).map((t) => (
              <code
                key={t}
                className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-[color:var(--color-g-canvas-2)] text-[color:var(--color-g-ink)] border border-[color:var(--color-g-line)]"
              >
                {t}
              </code>
            ))}
            {(!market || market.tools.length === 0) && (
              <span className="text-[12px] text-[color:var(--color-g-ink-2)]">(none — one-shot skill)</span>
            )}
          </div>
        </section>

        <section>
          <h3 className="text-[11px] uppercase tracking-wider text-[color:var(--color-g-ink-2)] mb-1.5">Config</h3>
          {hasSchema ? (
            // Keyed by the current config so a save round-trip re-seeds the
            // editor from fresh data without a setState-in-effect.
            <ConfigSection
              key={JSON.stringify(agent.config ?? {})}
              schema={schema!}
              initial={agent.config ?? {}}
              onSave={(config) => onPatch({ config })}
              saving={patching}
            />
          ) : (
            <p className="text-[12.5px] text-[color:var(--color-g-ink-2)]">
              This agent has no configurable options.
            </p>
          )}
        </section>

        <section className="text-[12.5px] text-[color:var(--color-g-ink-2)]">
          Installed {absoluteFromSeconds(agent.installed_at)} · {agent.conversation_count} conversations · last used {agent.last_used_at ? relativeFromSeconds(agent.last_used_at) : "never"}.
        </section>
      </DrawerBody>
      <DrawerFooter>
        <Button
          variant="outline"
          size="sm"
          onClick={() => onPatch({ enabled: !agent.enabled })}
          disabled={patching}
        >
          <Power className="size-3.5" />
          {agent.enabled ? "Disable" : "Enable"}
        </Button>
        <Button variant="danger" size="sm" onClick={onUninstall} disabled={uninstalling}>
          <Trash2 className="size-3.5" />
          Uninstall
        </Button>
      </DrawerFooter>
    </DrawerContent>
  );
}

/** Editable config form + Save button, remounted per config identity so it
 *  seeds cleanly from fresh data without a setState-in-effect. */
function ConfigSection({
  schema,
  initial,
  onSave,
  saving,
}: {
  schema: ConfigSchema;
  initial: Record<string, unknown>;
  onSave: (config: Record<string, unknown>) => void;
  saving: boolean;
}) {
  const [config, setConfig] = useState<Record<string, unknown>>(initial);
  const dirty = JSON.stringify(config) !== JSON.stringify(initial);
  return (
    <div className="space-y-3">
      <AgentConfigForm schema={schema} value={config} onChange={setConfig} tone="light" />
      <Button
        variant="solid"
        size="sm"
        onClick={() => onSave(config)}
        disabled={!dirty || saving}
      >
        <Save className="size-3.5" />
        {saving ? "Saving…" : "Save config"}
      </Button>
    </div>
  );
}

function MarketplaceCard({
  m,
  installed,
  installing,
  error,
  onInstall,
}: {
  m: MarketplaceAgent;
  installed: boolean;
  installing: boolean;
  error?: string;
  onInstall: (config?: Record<string, unknown>) => void;
}) {
  const comingSoon = m.available === false;
  const hasSchema = !!m.config_schema && Object.keys(m.config_schema).length > 0;
  const [configuring, setConfiguring] = useState(false);
  const [config, setConfig] = useState<Record<string, unknown>>({});

  const startInstall = () => {
    if (hasSchema) {
      setConfig(initFromSchema(m.config_schema));
      setConfiguring(true);
    } else {
      onInstall();
    }
  };

  return (
    <li
      className={cn(
        "rounded-xl border p-4 transition-shadow",
        comingSoon
          ? "border-[color:var(--color-g-line)] bg-[color:var(--color-g-canvas)] opacity-90"
          : "border-[color:var(--color-g-line)] bg-white hover:shadow-[var(--shadow-g-1)]",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="size-6 rounded-lg bg-[color:var(--color-g-blue-tint)] text-[color:var(--color-g-blue)] grid place-items-center">
              <Bot className="size-3.5" />
            </span>
            <span className="text-[14px] font-medium text-[color:var(--color-g-ink)]">{m.display_name}</span>
            <code className="font-mono text-[10.5px] text-[color:var(--color-g-ink-2)]">{m.slug}</code>
          </div>
          <p className="mt-1.5 text-[12.5px] text-[color:var(--color-g-ink-2)] leading-snug">{m.description}</p>
          {m.tools.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {m.tools.map((t) => (
                <code
                  key={t}
                  className="text-[10.5px] font-mono px-1.5 py-0.5 rounded-md bg-[color:var(--color-g-canvas-2)] text-[color:var(--color-g-ink-2)]"
                >
                  {t}
                </code>
              ))}
            </div>
          )}
        </div>
        <div className="shrink-0">
          {installed ? (
            <Badge tone="ok">
              <Check className="size-3" />
              Installed
            </Badge>
          ) : comingSoon ? (
            <span
              className="inline-flex items-center gap-1 h-9 px-3 rounded-lg text-[12px] font-medium text-[color:var(--color-g-ink-2)] bg-[color:var(--color-g-canvas-2)]"
              title="This agent isn't available to install yet."
            >
              <Clock className="size-3.5" />
              Coming soon
            </span>
          ) : (
            <Button size="sm" variant="solid" onClick={startInstall} disabled={installing || configuring}>
              {installing ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
              {installing ? "Installing…" : "Install"}
            </Button>
          )}
        </div>
      </div>

      {configuring && hasSchema && (
        <div className="mt-3 border-t border-[color:var(--color-g-line)] pt-3">
          <AgentConfigForm
            schema={m.config_schema!}
            value={config}
            onChange={setConfig}
            tone="light"
          />
          <div className="mt-3 flex items-center gap-2">
            <Button
              size="sm"
              variant="solid"
              onClick={() => {
                onInstall(config);
                setConfiguring(false);
              }}
              disabled={installing}
            >
              <Plus className="size-3.5" />
              Install with config
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfiguring(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {error && !installed && (
        <p className="mt-2 flex items-start gap-1.5 text-[12px] text-[color:var(--color-g-red)]">
          <AlertCircle className="size-3.5 shrink-0 mt-px" />
          <span className="min-w-0">
            {error}{" "}
            <button
              type="button"
              onClick={() => onInstall()}
              className="underline underline-offset-2 hover:opacity-80"
            >
              Retry
            </button>
          </span>
        </p>
      )}
    </li>
  );
}
