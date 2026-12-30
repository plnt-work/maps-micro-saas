/**
 * The owner's own screens (design boards 9 to 20, "plnt, clean design"), at
 * /business. On a phone: Today, Chats, Numbers and Your page under one glass
 * tab bar. On a laptop: a glass sidebar over a map with every screen
 * (Today, Bookings, Chats, Customers, Numbers, Your page, Helpers,
 * Settings), and each screen in its wide layout. Which business: ?tenant=,
 * else the first one this owner has. Who may see it is the server's call:
 * every request goes through the owner gate.
 *
 * Chats carries a count while questions wait for the owner's answer. The
 * person button (top right on a phone, the account at the sidebar's foot on
 * a laptop) opens the map's account menu: back to the map, the page, the
 * other businesses, sign out, and on a phone the screens the tabs leave out.
 */
import { useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useMatch, useSearchParams } from "react-router-dom";

import { useOnboardMe } from "@/lib/queries/onboard";
import { useStorefront } from "@/lib/queries/storefront";
import { LogoMark } from "@/components/Logo";
import Account from "@/features/map/Account";
import { DotButton, Ico, type IconName } from "@/features/map/icons";
import { useSwipeClose } from "@/features/map/hooks";
import { areaOf } from "@/features/map/look";

import { initials, useBusinessApp, useChats, useDesk, type Owner } from "./owner";

type Tab = { to: string; label: string; icon: IconName };

const PHONE: Tab[] = [
  { to: "", label: "Today", icon: "book" },
  { to: "chats", label: "Chats", icon: "chats" },
  { to: "numbers", label: "Numbers", icon: "numbers" },
  { to: "page", label: "Your page", icon: "home" },
];
const DESK: Tab[] = [
  { to: "", label: "Today", icon: "book" },
  { to: "bookings", label: "Bookings", icon: "list" },
  { to: "chats", label: "Chats", icon: "chats" },
  { to: "customers", label: "Customers", icon: "people" },
  { to: "numbers", label: "Numbers", icon: "numbers" },
  { to: "page", label: "Your page", icon: "home" },
  { to: "helpers", label: "Helpers", icon: "helpers" },
  { to: "settings", label: "Settings", icon: "settings" },
];
const href = (t: Tab, keep: string) => `/business${t.to ? `/${t.to}` : ""}${keep}`;

export default function OwnerApp() {
  const [params] = useSearchParams();
  const me = useOnboardMe();
  const desk = useDesk();
  useBusinessApp();
  const asked = params.get("tenant");
  const tenantId = asked || me.data?.tenants[0]?.tenant_id || null;
  const keep = asked ? `?tenant=${encodeURIComponent(asked)}` : "";
  // A conversation covers the whole phone screen, the tab bar with it.
  const inThread = !!useMatch("/business/chats/:sid");
  // The laptop's screens without a phone layout of their own get the phone's
  // margins; Settings has its own.
  const screen = useMatch("/business/:screen")?.params.screen;
  const wideOnly = screen === "bookings" || screen === "customers" || screen === "helpers";

  if (!tenantId) {
    return (
      <div className="p screen owner" style={{ display: "grid", placeItems: "center", padding: 24 }}>
        {me.isPending ? <p className="t-sub" aria-busy>Loading</p> : (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14, textAlign: "center" }}>
            <p className="t-head">Sign in to see your business</p>
            <Link className="btn primary" to="/onboard">Sign in</Link>
          </div>
        )}
      </div>
    );
  }
  const ctx = { tenantId, keep } satisfies Owner;
  if (desk) {
    return (
      <div className="p d desk owner-desk">
        <aside className="n-side">
          <img className="n-map" src="/plnt/side-map.svg" alt="" />
          <Side tenantId={tenantId} keep={keep} />
        </aside>
        <main className="n-main">
          <Outlet context={ctx} />
        </main>
      </div>
    );
  }
  return (
    <div className="p screen owner">
      {wideOnly ? <div className="owner-col"><Outlet context={ctx} /></div> : <Outlet context={ctx} />}
      {!inThread && <Me tenantId={tenantId} keep={keep} />}
      {!inThread && <Tabs tenantId={tenantId} keep={keep} />}
    </div>
  );
}

function Badge({ tenantId, desk }: { tenantId: string; desk?: boolean }) {
  const waiting = useChats(tenantId).data?.waiting_count ?? 0;
  if (!waiting) return null;
  return <span className={desk ? "d-badge" : "tab-badge"} aria-label={`${waiting} waiting for your answer`}>{waiting}</span>;
}

function Tabs({ tenantId, keep }: Owner) {
  return (
    <>
      <div className="edge-bottom" aria-hidden />
      <nav className="tabbar" aria-label="Your business">
        <div className="tabs glass thick">
          {PHONE.map((t) => (
            <NavLink key={t.label} to={href(t, keep)} end={!t.to} className={({ isActive }) => (isActive ? "tab on" : "tab")}>
              <Ico name={t.icon} size={24} sw={1.9} />
              {t.label}
              {t.to === "chats" && <Badge tenantId={tenantId} />}
            </NavLink>
          ))}
        </div>
      </nav>
    </>
  );
}

/** The person button over an owner's phone screen. */
function Me({ tenantId, keep }: Owner) {
  const [open, setOpen] = useState(false);
  const email = useOnboardMe().data?.email ?? "";
  return (
    <>
      <button className="gbtn glass o-me" type="button" aria-label="Your account" aria-expanded={open} onClick={() => setOpen(!open)}>
        {email ? <span className="av" aria-hidden>{email.charAt(0).toUpperCase()}</span> : <Ico name="person" size={22} sw={2} />}
      </button>
      {open && <Account onClose={() => setOpen(false)} here={{ tenantId, keep, phone: true }} />}
    </>
  );
}

/** The laptop sidebar: the business, every screen, and who is signed in. */
function Side({ tenantId, keep }: Owner) {
  const [open, setOpen] = useState(false);
  const email = useOnboardMe().data?.email ?? "";
  const b = useStorefront(tenantId).data?.business;
  return (
    <>
    <div className="glass thick n-panel">
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "2px 4px" }}>
        <span aria-hidden style={{ width: 36, height: 36, borderRadius: 11, background: "var(--ink)", color: "#FFFFFF", display: "grid", placeItems: "center", flex: "none" }}>
          <LogoMark size={18} color="currentColor" />
        </span>
        <span style={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
          <span className="d-title" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{b?.name ?? "Your business"}</span>
          <span className="d-mut" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{b ? areaOf(b.address) : ""}</span>
        </span>
      </div>
      <nav className="d-nav" aria-label="Your business">
        {DESK.map((t) => (
          <NavLink key={t.label} to={href(t, keep)} end={!t.to} className={({ isActive }) => (isActive ? "on" : "")}>
            <Ico name={t.icon} size={18} sw={1.8} />
            {t.label}
            {t.to === "chats" && <Badge tenantId={tenantId} desk />}
          </NavLink>
        ))}
      </nav>
      <button className="n-user" type="button" aria-label="Your account" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden className="av">{email ? initials(email.split("@")[0].replace(/[._-]+/g, " ")) : <Ico name="person" size={16} sw={2} />}</span>
        <span style={{ minWidth: 0, flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{email || "Not signed in"}</span>
        <Ico name="chevron" size={16} sw={2} style={{ color: "var(--ink-3)", transform: "rotate(180deg)" }} />
      </button>
    </div>
    {open && <Account onClose={() => setOpen(false)} here={{ tenantId, keep, phone: false }} />}
    </>
  );
}

/** A sheet from the bottom over an owner's phone screen, with its title and a
 *  close. On a laptop the same content is a card in the screen's side column. */
export function Sheet({ title, sub, onClose, children }: { title: string; sub?: string; onClose: () => void; children: ReactNode }) {
  const desk = useDesk();
  const { sheet, scrim, zone, close: slideOut } = useSwipeClose(onClose);
  const head = (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <h2 className={desk ? "d-title" : "t-title"}>{title}</h2>
        {sub && <p className={desk ? "d-mut" : "t-sub"}>{sub}</p>}
      </div>
      <div style={{ margin: "-6px -8px 0 0" }}><DotButton onClick={desk ? onClose : slideOut} /></div>
    </div>
  );
  if (desk) return <section className="d-card d-pad" aria-label={title}>{head}{children}</section>;
  return (
    <>
      <div className="modal-scrim" ref={scrim} onClick={slideOut} />
      <div className="p o-sheet glass thick" ref={sheet} role="dialog" aria-modal="true" aria-label={title}>
        <div className="sw-zone" {...zone}>
          <div className="grab" />
          <div style={{ padding: "4px 18px 10px" }}>{head}</div>
        </div>
        <div className="o-sheet-body">{children}</div>
      </div>
    </>
  );
}
