/**
 * The person button on the map: who is signed in, the way to their own
 * business or to adding one, and signing in or out. A customer needs no
 * account (their bookings stay on the phone); an owner signs in with Google.
 *
 * The owner's screens open the same menu with `here`: it then says whether
 * this account owns the business or was added to it, marks the business on
 * screen, leads back to the map and to the business's own page, and on a
 * phone lists the screens the tab bar has no room for. Those screens are in
 * English, like the rest of the dashboard.
 */
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";

import { logoutOnboard } from "@/lib/api/onboard";
import { useBusiness } from "@/lib/queries/admin";
import { useOnboardMe } from "@/lib/queries/onboard";
import { say, useLang } from "@/features/page/lang";

import { Ico, type IconName } from "./icons";

/** The owner's screens on a phone that are not on its tab bar. */
const MORE: { to: string; label: string; icon: IconName }[] = [
  { to: "bookings", label: "Bookings", icon: "list" },
  { to: "customers", label: "Customers", icon: "people" },
  { to: "helpers", label: "Helpers", icon: "helpers" },
  { to: "settings", label: "Settings", icon: "settings" },
];

export interface Here {
  tenantId: string;
  /** The query string the owner's screens carry, "?tenant=..." or "". */
  keep: string;
  phone: boolean;
}

export default function Account({ onClose, here }: { onClose: () => void; here?: Here }) {
  const chosen = useLang();
  const lang = here ? "en" : chosen;
  const nav = useNavigate();
  const qc = useQueryClient();
  const me = useOnboardMe().data ?? null;
  const biz = useBusiness(here?.tenantId ?? null).data;
  const go = (to: string) => { onClose(); nav(to); };
  const signOut = async () => {
    await logoutOnboard();
    await qc.invalidateQueries({ queryKey: ["onboard-me"] });
    onClose();
    if (here) nav("/", { replace: true });
  };
  const role = !here || !me || !biz ? null : biz.owner_email === me.email ? "Owner" : "Staff";
  const row = (icon: IconName, label: string, to: string) => (
    <button key={to} className="res" type="button" onClick={() => go(to)}>
      <Ico name={icon} size={18} style={{ color: "var(--ink-2)" }} />
      {label}
    </button>
  );
  return (
    <>
      <div className="acct-scrim" onClick={onClose} />
      <div className={here && !here.phone ? "glass thick acct above" : "glass thick acct"} role="dialog" aria-label={say(lang, "yourAccount")}>
        <div className="acct-who">
          <span className="av" aria-hidden>{me ? me.email.charAt(0).toUpperCase() : <Ico name="person" size={18} sw={2} />}</span>
          <span style={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
            <span className="t-head" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{me ? me.email : say(lang, "notSignedIn")}</span>
            <span className="t-foot">{role ? `${role}, ${biz?.name ?? ""}` : say(lang, me ? "signedInNote" : "bookingsOnPhone")}</span>
          </span>
        </div>
        <div className="acct-list">
          {here?.phone && MORE.map((s) => row(s.icon, s.label, `/business/${s.to}${here.keep}`))}
          {here && row("map", "Open the map", "/")}
          {here && row("external", "See your page", `/${here.tenantId}`)}
          {(me?.tenants ?? []).filter((t) => t.tenant_id !== here?.tenantId).map((t) => (
            <button key={t.tenant_id} className="res" type="button" onClick={() => go(`/business?tenant=${encodeURIComponent(t.tenant_id)}`)}>
              <Ico name="home" size={18} style={{ color: "var(--ink-2)" }} />
              <span style={{ minWidth: 0 }}>{t.business_name}<span className="sub">{say(lang, "yourBusiness")}</span></span>
            </button>
          ))}
          {!here && (
            <button className="res" type="button" onClick={() => go(me ? "/onboard?step=claim" : "/onboard")}>
              <Ico name="plus" size={18} style={{ color: "var(--ink-2)" }} />
              {say(lang, "addBusiness")}
            </button>
          )}
          {me ? (
            <button className="res" type="button" onClick={() => void signOut()}>
              <Ico name="signout" size={18} style={{ color: "var(--ink-2)" }} />
              {say(lang, "signOut")}
            </button>
          ) : (
            <button className="res" type="button" onClick={() => go("/onboard")}>
              <Ico name="person" size={18} style={{ color: "var(--ink-2)" }} />
              <span>{say(lang, "signIn")}<span className="sub">{say(lang, "signInNote")}</span></span>
            </button>
          )}
        </div>
      </div>
    </>
  );
}
