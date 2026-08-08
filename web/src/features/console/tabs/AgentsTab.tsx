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
import { AlertCircle, Bot, Check, Clock, Loader2, Plus, Power, Trash2 } from "lucide-react";

import { DataTable } from "@/components/ui/DataTable";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  Drawer, DrawerBody, DrawerContent, DrawerFooter, DrawerHeader,
} from "@/components/ui/Drawer";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/Dialog";
import { Field, FieldHint, FieldInput, FieldLabel } from "@/components/ui/Field";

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

import type { ColumnDef } from "@tanstack/react-table";
import type { InstalledAgent, MarketplaceAgent } from "@/lib/api/admin-v2";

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
  // The agent whose config step is open (null = no dialog).
  const [configAgent, setConfigAgent] = useState<MarketplaceAgent | null>(null);

  /** Does this agent have config worth a one-step form on install? */
  function hasConfigForm(m: MarketplaceAgent): boolean {
    return editableConfigKeys(m.default_config).length > 0;
  }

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
        onSuccess: () => setConfigAgent(null),
      },
    );
  }

  /** Entry point from a card: config-first if the schema warrants it. */
  function onInstallClick(m: MarketplaceAgent) {
    if (m.available === false) return; // guarded; button is disabled anyway
    if (hasConfigForm(m)) setConfigAgent(m);
    else runInstall(m.slug);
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
            {!marketQ.isLoading && marketQ.data?.agents.length === 0 && (
              <EmptyState
                icon={Bot}
                title="Nothing in this vertical"
                description="Try a different vertical or 'All'."
              />
            )}
            {(marketQ.data?.agents ?? []).map((m) => (
              <MarketplaceCard
                key={m.slug}
                m={m}
                installed={installedBySlug.has(m.slug)}
                installing={install.isPending && install.variables?.slug === m.slug}
                error={installErrors[m.slug]}
                onInstall={() => onInstallClick(m)}
              />
            ))}
          </ul>
        </section>
      </div>

      <Drawer open={!!drawerSlug} onOpenChange={(o) => !o && setDrawerSlug(null)}>
        {drawerSlug && (() => {
          const a = installedBySlug.get(drawerSlug);
          if (!a) return null;
          const market = marketQ.data?.agents.find((m) => m.slug === a.slug);
          return (
            <DrawerContent size="md">
              <DrawerHeader
                title={market?.display_name ?? a.slug}
                subtitle={a.slug}
                badge={
                  <Badge tone={a.enabled ? "ok" : "neutral"}>
                    {a.enabled ? "enabled" : "disabled"}
                  </Badge>
                }
              />
              <DrawerBody className="space-y-4">
                {market && (
                  <p className="text-[13px] text-[color:var(--color-g-ink)]">{market.description}</p>
                )}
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
                  <pre className="rounded-lg border border-[color:var(--color-g-line)] bg-[color:var(--color-g-canvas)] p-2.5 font-mono text-[11.5px] text-[color:var(--color-g-ink)] whitespace-pre-wrap break-all">
                    {JSON.stringify(a.config, null, 2) || "{}"}
                  </pre>
                </section>
                <section className="text-[12.5px] text-[color:var(--color-g-ink-2)]">
                  Installed {absoluteFromSeconds(a.installed_at)} · {a.conversation_count} conversations · last used {a.last_used_at ? relativeFromSeconds(a.last_used_at) : "never"}.
                </section>
              </DrawerBody>
              <DrawerFooter>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => patch.mutate({ slug: a.slug, body: { enabled: !a.enabled } })}
                  disabled={patch.isPending}
                >
                  <Power className="size-3.5" />
                  {a.enabled ? "Disable" : "Enable"}
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    uninstall.mutate(a.slug);
                    setDrawerSlug(null);
                  }}
                  disabled={uninstall.isPending}
                >
                  <Trash2 className="size-3.5" />
                  Uninstall
                </Button>
              </DrawerFooter>
            </DrawerContent>
          );
        })()}
      </Drawer>

      <InstallConfigDialog
        agent={configAgent}
        pending={install.isPending}
        error={configAgent ? installErrors[configAgent.slug] : undefined}
        onCancel={() => setConfigAgent(null)}
        onSubmit={(config) => configAgent && runInstall(configAgent.slug, config)}
      />
    </div>
  );
}

/* ─── config helpers ────────────────────────────────────────────────
 * The marketplace catalog carries a `default_config`. We only surface the
 * keys a merchant would sensibly set at install time (strings + booleans),
 * and skip the machinery knobs (max_steps, confirm_before_mutation) which
 * are policy, not preference. */
const CONFIG_HIDDEN = new Set(["max_steps", "confirm_before_mutation"]);

function editableConfigKeys(cfg: Record<string, unknown>): string[] {
  return Object.entries(cfg)
    .filter(([k, v]) => !CONFIG_HIDDEN.has(k) && (typeof v === "string" || typeof v === "boolean"))
    .map(([k]) => k);
}

function labelFor(key: string): string {
  return key.replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function InstallConfigDialog({
  agent,
  pending,
  error,
  onCancel,
  onSubmit,
}: {
  agent: MarketplaceAgent | null;
  pending: boolean;
  error?: string;
  onCancel: () => void;
  onSubmit: (config: Record<string, unknown>) => void;
}) {
  const keys = agent ? editableConfigKeys(agent.default_config) : [];
  // Local editable copy, seeded from defaults each time a new agent opens.
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [seededFor, setSeededFor] = useState<string | null>(null);
  if (agent && seededFor !== agent.slug) {
    setSeededFor(agent.slug);
    setValues(
      Object.fromEntries(keys.map((k) => [k, agent.default_config[k]])),
    );
  }

  return (
    <Dialog open={!!agent} onOpenChange={(o) => !o && onCancel()}>
      {agent && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Install {agent.display_name}</DialogTitle>
            <DialogDescription>
              Set defaults for this agent. You can change these later in its settings.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4">
            {keys.map((k) => {
              const v = values[k];
              if (typeof agent.default_config[k] === "boolean") {
                return (
                  <label key={k} className="flex items-center justify-between gap-3 text-sm text-ink-700">
                    <span className="font-medium">{labelFor(k)}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(v)}
                      onChange={(e) => setValues((s) => ({ ...s, [k]: e.target.checked }))}
                      className="size-4 accent-[color:var(--color-iri-violet)]"
                    />
                  </label>
                );
              }
              return (
                <Field key={k}>
                  <FieldLabel htmlFor={`cfg-${k}`}>{labelFor(k)}</FieldLabel>
                  <FieldInput
                    id={`cfg-${k}`}
                    value={String(v ?? "")}
                    onChange={(e) => setValues((s) => ({ ...s, [k]: e.target.value }))}
                  />
                </Field>
              );
            })}
            {keys.length === 0 && (
              <FieldHint>No configuration needed — installs with sensible defaults.</FieldHint>
            )}
            {error && (
              <p className="flex items-start gap-1.5 text-[12.5px] text-rust">
                <AlertCircle className="size-4 shrink-0 mt-px" />
                {error}
              </p>
            )}
          </div>

          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={onCancel} disabled={pending}>
              Cancel
            </Button>
            <Button size="sm" onClick={() => onSubmit(values)} disabled={pending}>
              {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
              {pending ? "Installing…" : "Install"}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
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
  onInstall: () => void;
}) {
  const comingSoon = m.available === false;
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
            <Button size="sm" variant="solid" onClick={onInstall} disabled={installing}>
              {installing ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
              {installing ? "Installing…" : "Install"}
            </Button>
          )}
        </div>
      </div>

      {error && !installed && (
        <p className="mt-2 flex items-start gap-1.5 text-[12px] text-[color:var(--color-g-red)]">
          <AlertCircle className="size-3.5 shrink-0 mt-px" />
          <span className="min-w-0">
            {error}{" "}
            <button type="button" onClick={onInstall} className="underline underline-offset-2 hover:text-rust/80">
              Retry
            </button>
          </span>
        </p>
      )}
    </li>
  );
}
