/**
 * ConsoleShell — the owner's dashboard: one sidebar, one page.
 *
 *   ┌──────────────┬───────────────────────────────────────────┐
 *   │ plnt  (bell) │ Overview                                  │
 *   │ ┌──────────┐ │ Today, Tuesday 8 December                 │
 *   │ │ business │ ├───────────────────────────────────────────┤
 *   │ └──────────┘ │                                           │
 *   │ Overview     │   (each page is a feature module          │
 *   │ Bookings     │    under ./tabs)                          │
 *   │ …            │                                           │
 *   │ SETTINGS     │                                           │
 *   │ Business     │                                           │
 *   │ you@…  out   │                                           │
 *   └──────────────┴───────────────────────────────────────────┘
 *
 * The sidebar is the only navigation: no top bar and no breadcrumb. On a
 * phone it folds into a bar with a Menu button.
 *
 * Pages are URL-scoped via ?tab=… so reload + share links work. The ids are
 * the older names (reservations, conversations, users, settings); the labels
 * are the owner's words. A page can open one row of another (?booking=,
 * ?session=): `go` carries that along and drops it when the page changes.
 */
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Bot,
  CalendarDays,
  ExternalLink,
  LayoutGrid,
  Menu,
  MessageSquareText,
  PanelTop,
  Plus,
  Settings,
  ShieldCheck,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";

import { cn } from "@/lib/cn";
import { Combobox, type ComboboxItem } from "@/components/ui/Combobox";
import AccountMenu from "@/components/AccountMenu";
import Logo from "@/components/Logo";
import { useBusiness } from "@/lib/queries/admin";

import NotificationsBell from "./NotificationsBell";
import OverviewTab from "./tabs/OverviewTab";
import ReservationsTab from "./tabs/ReservationsTab";
import ConversationsTab from "./tabs/ConversationsTab";
import UsersTab from "./tabs/UsersTab";
import AgentsTab from "./tabs/AgentsTab";
import SettingsTab from "./tabs/SettingsTab";

import { listClaims, type TenantSummary } from "@/api/admin";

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
  Icon: LucideIcon;
}

const NAV: NavItem[] = [
  { id: "overview", label: "Overview", Icon: LayoutGrid },
  { id: "reservations", label: "Bookings", Icon: CalendarDays },
  { id: "conversations", label: "Chats", Icon: MessageSquareText },
  { id: "users", label: "Customers", Icon: Users },
  { id: "agents", label: "Agents", Icon: Bot },
];
const SETTINGS: NavItem[] = [{ id: "settings", label: "Business", Icon: Settings }];
const TABS = [...NAV, ...SETTINGS];

interface Props {
  tenants: TenantSummary[];
  selected: string | null;
  onSelectTenant: (id: string) => void;
  onProvision: () => void;
  onDeleteTenant: (id: string) => void;
  /** Merchant-scoped console: no tenant picker, no provisioning chrome. */
  merchantMode?: boolean;
}

const ROW =
  "flex h-10 w-full items-center gap-3 rounded-[10px] px-2.5 text-left outline-none transition-colors " +
  "focus-visible:ring-2 focus-visible:ring-bp-ink";
/** The words of a sidebar row. */
const WORDS = "text-[15px] leading-5";

export default function ConsoleShell({
  tenants, selected, onSelectTenant, onProvision, onDeleteTenant,
  merchantMode = false,
}: Props) {
  const [params, setParams] = useSearchParams();
  const tabFromUrl = params.get("tab") as ConsoleTab | null;
  const [tab, setTab] = useState<ConsoleTab>(
    tabFromUrl && TABS.some((n) => n.id === tabFromUrl) ? tabFromUrl : "overview",
  );
  // On a phone the sidebar is a bar; this opens the rest of it.
  const [menuOpen, setMenuOpen] = useState(false);

  // Mirror local tab state back into URL.
  useEffect(() => {
    if (params.get("tab") !== tab) {
      params.set("tab", tab);
      setParams(params, { replace: true });
    }
  }, [tab, params, setParams]);

  /** Show a page, with one of its rows open when `open` names it. */
  const go = (id: ConsoleTab, open: Record<string, string> = {}) => {
    params.delete("booking");
    params.delete("session");
    for (const [key, value] of Object.entries(open)) params.set(key, value);
    params.set("tab", id);
    setParams(params, { replace: true });
    setTab(id);
    setMenuOpen(false);
  };

  const tenantItems: ComboboxItem[] = useMemo(
    () => tenants.map((t) => ({
      value: t.tenant_id,
      label: <span className="truncate">{t.display_name || t.tenant_id}</span>,
      keywords: [t.display_name, t.tenant_id],
      trailing: t.tenant_id,
    })),
    [tenants],
  );

  const claimsQ = useQuery({ queryKey: ["claims"], queryFn: listClaims, enabled: !merchantMode, retry: false });
  const waiting = claimsQ.data?.length ?? 0;
  const bizQ = useBusiness(selected);
  const name = bizQ.data?.name ?? tenants.find((t) => t.tenant_id === selected)?.display_name ?? selected;
  const live = !!bizQ.data?.published;
  const internal = params.get("internal") === "true" ? "&internal=true" : "";
  const pageHref = `/your-page?tenant=${encodeURIComponent(selected ?? "")}${internal}`;

  const item = (n: NavItem) => {
    const on = n.id === tab;
    return (
      <li key={n.id}>
        <button
          type="button"
          onClick={() => go(n.id)}
          aria-current={on ? "page" : undefined}
          className={cn(ROW, on ? "bg-bp-fill" : "hover:bg-bp-ground")}
        >
          <n.Icon className={cn("size-[18px] shrink-0", on ? "text-bp-ink" : "text-bp-ink-2")} aria-hidden />
          <span className={cn(WORDS, on ? "font-medium text-bp-ink" : "text-bp-ink-2")}>{n.label}</span>
        </button>
      </li>
    );
  };

  return (
    <div className="theme-console grid h-full font-page text-[15px] leading-5 text-bp-ink max-md:grid-rows-[auto_1fr] md:grid-cols-[244px_1fr]">
      <aside className="flex min-h-0 flex-col border-bp-line bg-white max-md:border-b md:border-r">
        {/* ─── brand ─── */}
        <div className="flex flex-none items-center gap-2 px-4 pt-5 pb-3 max-md:py-2.5">
          <Link to="/atlas" aria-label="plnt, go to the map" className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-bp-ink">
            <Logo size={20} />
          </Link>
          <span className="text-[13px] leading-5 text-bp-ink-2">for business</span>
          <span className="ml-auto flex items-center gap-1">
            <NotificationsBell tenantId={selected} onOpenBooking={(booking) => go("reservations", { booking })} />
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-expanded={menuOpen}
              aria-label={menuOpen ? "Close the menu" : "Open the menu"}
              className="grid size-9 place-items-center rounded-full outline-none hover:bg-bp-ground focus-visible:ring-2 focus-visible:ring-bp-ink md:hidden"
            >
              {menuOpen ? <X className="size-5" aria-hidden /> : <Menu className="size-5" aria-hidden />}
            </button>
          </span>
        </div>

        <div className={cn("min-h-0 flex-1 flex-col md:flex", menuOpen ? "flex" : "hidden")}>
          {/* ─── which business ─── */}
          <div className="flex-none px-4 pb-3">
            {merchantMode ? (
              <div className="rounded-[10px] border border-bp-line px-3 py-2">
                <div className="truncate text-[15px] leading-5 font-medium">{name}</div>
                <div className="mt-0.5 flex items-center gap-1.5 text-[13px] leading-[18px] text-bp-ink-2">
                  <span aria-hidden className={cn("size-1.5 rounded-full", live ? "bg-g-green" : "bg-[#9AA0A8]")} />
                  {live ? "Live on the map" : "Not on the map yet"}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <Combobox
                  value={selected}
                  onChange={(v) => v && onSelectTenant(v)}
                  items={tenantItems}
                  placeholder="Pick a business"
                  searchPlaceholder="Search businesses"
                  emptyText="No businesses yet"
                  ariaLabel="Business"
                  triggerClassName="h-10 w-[212px] rounded-[10px]"
                />
                <button type="button" onClick={onProvision} className={cn(ROW, "hover:bg-bp-ground")}>
                  <Plus className="size-[18px] shrink-0 text-bp-ink-2" aria-hidden />
                  <span className={cn(WORDS, "text-bp-ink-2")}>New business</span>
                </button>
                {/* Whoever picks from every business also approves their claims. */}
                <Link to="/operator" className={cn(ROW, "hover:bg-bp-ground")}>
                  <ShieldCheck className="size-[18px] shrink-0 text-bp-ink-2" aria-hidden />
                  <span className={cn(WORDS, "flex-1 text-bp-ink-2")}>Claims to check</span>
                  {waiting > 0 && (
                    <span className="rounded-full bg-bp-ink px-1.5 text-[12px] leading-[18px] font-semibold text-white">{waiting}</span>
                  )}
                </Link>
              </div>
            )}
          </div>

          {/* ─── pages ─── */}
          <nav className="min-h-0 flex-1 overflow-y-auto border-t border-bp-line px-3 pt-3 pb-2" aria-label="Dashboard">
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
              {NAV.map(item)}
              {selected && (
                <li>
                  {/* The page editor has a screen of its own: it needs the
                      width for the page and its preview. */}
                  <Link to={pageHref} className={cn(ROW, "hover:bg-bp-ground")}>
                    <PanelTop className="size-[18px] shrink-0 text-bp-ink-2" aria-hidden />
                    <span className={cn(WORDS, "text-bp-ink-2")}>Your page</span>
                  </Link>
                </li>
              )}
            </ul>
            <div className="mt-5 px-2.5 text-[13px] leading-[18px] font-medium text-bp-ink-2">Settings</div>
            <ul className="m-0 mt-1 flex list-none flex-col gap-0.5 p-0">{SETTINGS.map(item)}</ul>
          </nav>

          {/* ─── foot ─── */}
          <div className="flex flex-none flex-col gap-2 border-t border-bp-line px-3 py-3">
            {selected && (
              <a
                href={`/${encodeURIComponent(selected)}`}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(ROW, "hover:bg-bp-ground")}
              >
                <ExternalLink className="size-[18px] shrink-0 text-bp-ink-2" aria-hidden />
                <span className={cn(WORDS, "text-bp-ink-2")}>View live page</span>
              </a>
            )}
            <AccountMenu className="flex-wrap px-2.5" />
          </div>
        </div>
      </aside>

      <main className="min-h-0 min-w-0 overflow-y-auto bg-bp-ground">
        <div className="p-8 max-md:p-4">
          {!selected ? (
            <div className="grid min-h-[50vh] place-items-center text-[15px] leading-[22px] text-bp-ink-2">
              Pick a business in the sidebar, or add a new one.
            </div>
          ) : tab === "overview" ? (
            <OverviewTab tenantId={selected} onNavigate={go} />
          ) : tab === "reservations" ? (
            <ReservationsTab tenantId={selected} />
          ) : tab === "conversations" ? (
            <ConversationsTab tenantId={selected} />
          ) : tab === "users" ? (
            <UsersTab tenantId={selected} onNavigate={go} />
          ) : tab === "agents" ? (
            <AgentsTab tenantId={selected} />
          ) : (
            <SettingsTab tenantId={selected} pageHref={pageHref} onDelete={() => onDeleteTenant(selected)} />
          )}
        </div>
      </main>
    </div>
  );
}
