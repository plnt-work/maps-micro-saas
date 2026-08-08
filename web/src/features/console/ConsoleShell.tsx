/**
 * ConsoleShell — Vertex AI-shaped admin chrome.
 *
 *   ┌────────────────────────────────────────────────────────────┐
 *   │ Atlas  ▾ tenant            console / overview        → /atlas │  topbar
 *   ├────────┬─────────────────────────────────────────────────┤
 *   │ Nav    │ Tabbed content                                  │
 *   │ rail   │                                                 │
 *   │ ─ ovv  │   (each tab is a feature module)                │
 *   │ ─ rsv  │                                                 │
 *   │ ─ cnv  │                                                 │
 *   │ ─ usr  │                                                 │
 *   │ ─ agt  │                                                 │
 *   │ ─ set  │                                                 │
 *   └────────┴─────────────────────────────────────────────────┘
 *
 * Tabs are URL-scoped via ?tab=… so reload + share links work.
 */
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  BookOpenCheck,
  Bot,
  Cog,
  LayoutGrid,
  MessageSquareText,
  TicketCheck,
  Users,
} from "lucide-react";

import { motion, AnimatePresence, useReducedMotion } from "motion/react";

import { cn } from "@/lib/cn";
import { Combobox, type ComboboxItem } from "@/components/ui/Combobox";
import AppNav from "@/components/AppNav";
import { fadeRise, fadeOnly, transitionFor } from "@/components/ui/motion";

import NotificationsBell from "./NotificationsBell";
import OverviewTab from "./tabs/OverviewTab";
import ReservationsTab from "./tabs/ReservationsTab";
import ConversationsTab from "./tabs/ConversationsTab";
import UsersTab from "./tabs/UsersTab";
import AgentsTab from "./tabs/AgentsTab";
import SettingsTab from "./tabs/SettingsTab";

import type { TenantSummary } from "@/api/admin";

export type ConsoleTab =
  | "overview"
  | "reservations"
  | "conversations"
  | "users"
  | "agents"
  | "settings";

interface NavItem {
  id: ConsoleTab;
  label: string;
  Icon: typeof LayoutGrid;
  hint: string;
}

const NAV: NavItem[] = [
  { id: "overview", label: "Overview", Icon: LayoutGrid, hint: "Tenant health at a glance" },
  { id: "reservations", label: "Reservations", Icon: TicketCheck, hint: "Bookings ledger" },
  { id: "conversations", label: "Conversations", Icon: MessageSquareText, hint: "Sessions + transcripts" },
  { id: "users", label: "Users", Icon: Users, hint: "End-user activity" },
  { id: "agents", label: "Agents", Icon: Bot, hint: "Installed micro-agents + marketplace" },
  { id: "settings", label: "Settings", Icon: Cog, hint: "API keys, retention, tenant ops" },
];

interface Props {
  tenants: TenantSummary[];
  selected: string | null;
  onSelectTenant: (id: string) => void;
  onProvision: () => void;
  onDeleteTenant: (id: string) => void;
  /** Merchant-scoped console: no tenant picker, no provisioning chrome. */
  merchantMode?: boolean;
}

export default function ConsoleShell({
  tenants, selected, onSelectTenant, onProvision, onDeleteTenant,
  merchantMode = false,
}: Props) {
  const [params, setParams] = useSearchParams();
  const tabFromUrl = params.get("tab") as ConsoleTab | null;
  const [tab, setTab] = useState<ConsoleTab>(
    tabFromUrl && NAV.some((n) => n.id === tabFromUrl) ? tabFromUrl : "overview",
  );

  // Mirror local tab state back into URL.
  useEffect(() => {
    if (params.get("tab") !== tab) {
      params.set("tab", tab);
      setParams(params, { replace: true });
    }
  }, [tab, params, setParams]);

  const tenantItems: ComboboxItem[] = useMemo(
    () => tenants.map((t) => ({
      value: t.tenant_id,
      label: (
        <span className="flex items-center gap-2">
          <span className="size-1.5 rounded-full bg-iri-blue" />
          <span className="truncate">{t.display_name || t.tenant_id}</span>
        </span>
      ),
      keywords: [t.display_name, t.tenant_id],
      trailing: t.tenant_id,
    })),
    [tenants],
  );

  const active = NAV.find((n) => n.id === tab) ?? NAV[0]!;
  const reduced = useReducedMotion();

  return (
    <div className="theme-console h-full grid grid-rows-[auto_1fr] bg-coal-700 text-coal-50">
      {/* ─── Global app chrome (brand + Chat/Dashboard + right slot) ─── */}
      <AppNav active="console">
        {!merchantMode && (
          <button
            type="button"
            onClick={onProvision}
            className={cn(
              "h-9 px-4 rounded-lg bg-[color:var(--color-g-blue)] text-white text-[13px] font-medium",
              "shadow-[var(--shadow-g-1)] transition-colors hover:bg-[color:var(--color-g-blue-700)] active:bg-[color:var(--color-g-blue-700)]",
              "outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--color-g-blue)]/40",
            )}
          >
            + Tenant
          </button>
        )}
        <NotificationsBell tenantId={selected} />
      </AppNav>

      {/* ─── Body: nav rail + content ─── */}
      <div className="grid grid-cols-[256px_1fr] min-h-0">
        <nav className="flex flex-col border-r border-[color:var(--color-g-line)] bg-white py-3 overflow-y-auto">
          {/* Contextual: tenant selector lives in the rail head (wayfinding
              — "which tenant am I operating on"). */}
          <div className="px-3 pb-3 mb-2 border-b border-[color:var(--color-g-line)]">
            <div className="text-[11px] uppercase tracking-wider text-[color:var(--color-g-ink-2)] font-medium mb-1.5">Tenant</div>
            {merchantMode ? (
              <span className="inline-flex items-center gap-2 text-[13px] text-[color:var(--color-g-ink)] font-medium">
                <span className="size-1.5 rounded-full bg-[color:var(--color-g-blue)]" />
                <span className="truncate">
                  {tenants.find((t) => t.tenant_id === selected)?.display_name ?? selected}
                </span>
              </span>
            ) : (
              <Combobox
                value={selected}
                onChange={(v) => v && onSelectTenant(v)}
                items={tenantItems}
                placeholder="Select tenant…"
                searchPlaceholder="Search tenants"
                emptyText="No tenants. Provision one →"
                ariaLabel="Tenant"
              />
            )}
          </div>

          {/* Google left-nav: full-height pill rows, active = light-blue
              tint with blue text+icon, inactive grey with grey-100 hover. */}
          <ul className="space-y-0.5 px-2">
            {NAV.map((n) => {
              const Icon = n.Icon;
              const isActive = n.id === tab;
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => setTab(n.id)}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "group relative w-full inline-flex items-center gap-3 pl-3 pr-2.5 h-10 rounded-full text-[14px] text-left outline-none",
                      "transition-colors focus-visible:ring-2 focus-visible:ring-[color:var(--color-g-blue)]/40",
                      isActive
                        ? "text-[color:var(--color-g-blue)] font-medium"
                        : "text-[color:var(--color-g-ink-2)] hover:bg-[color:var(--color-g-canvas-2)] hover:text-[color:var(--color-g-ink)]",
                    )}
                    title={n.hint}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="console-nav-active"
                        transition={transitionFor(reduced)}
                        className="absolute inset-0 rounded-full bg-[color:var(--color-g-blue-tint)]"
                      />
                    )}
                    <Icon className={cn("relative z-10 size-5 shrink-0", isActive ? "text-[color:var(--color-g-blue)]" : "text-[color:var(--color-g-ink-2)]")} />
                    <span className="relative z-10">{n.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="mt-auto px-3 pt-4">
            <Link
              to="/atlas"
              className="w-full inline-flex items-center gap-3 pl-3 pr-2.5 h-9 rounded-full text-[13px] text-[color:var(--color-g-ink-2)] hover:text-[color:var(--color-g-ink)] hover:bg-[color:var(--color-g-canvas-2)] transition-colors"
            >
              <BookOpenCheck className="size-4" />
              Consumer surface
            </Link>
          </div>
        </nav>

        <main className="min-w-0 min-h-0 overflow-y-auto bg-[color:var(--color-g-canvas)]">
          {/* breadcrumb strip — wayfinding "where am I" */}
          <div className="sticky top-0 z-10 flex items-center gap-2 px-8 h-10 text-[12px] text-[color:var(--color-g-ink-2)] bg-[color:var(--color-g-canvas)]/85 backdrop-blur-md border-b border-[color:var(--color-g-line)]">
            <span>console</span>
            <span className="text-[color:var(--color-g-ink-3)]">/</span>
            <span className="text-[color:var(--color-g-ink-2)] font-medium truncate max-w-[220px]">{selected ?? "—"}</span>
            <span className="text-[color:var(--color-g-ink-3)]">/</span>
            <span className="text-[color:var(--color-g-ink)] font-medium">{active.label}</span>
          </div>

          <div className="p-8">
            {!selected ? (
              <div className="grid min-h-[50vh] place-items-center text-[color:var(--color-g-ink-2)] text-[13px]">
                Pick a tenant in the rail, or provision a new one.
              </div>
            ) : (
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={tab}
                  variants={reduced ? fadeOnly : fadeRise}
                  initial="hidden"
                  animate="show"
                  exit="exit"
                  transition={transitionFor(reduced)}
                >
                  {tab === "overview" ? (
                    <OverviewTab tenantId={selected} onNavigate={setTab} />
                  ) : tab === "reservations" ? (
                    <ReservationsTab tenantId={selected} />
                  ) : tab === "conversations" ? (
                    <ConversationsTab tenantId={selected} />
                  ) : tab === "users" ? (
                    <UsersTab tenantId={selected} onJumpToConversations={() => setTab("conversations")} />
                  ) : tab === "agents" ? (
                    <AgentsTab tenantId={selected} />
                  ) : (
                    <SettingsTab
                      tenantId={selected}
                      tenant={tenants.find((t) => t.tenant_id === selected) ?? null}
                      onDelete={() => onDeleteTenant(selected)}
                    />
                  )}
                </motion.div>
              </AnimatePresence>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
