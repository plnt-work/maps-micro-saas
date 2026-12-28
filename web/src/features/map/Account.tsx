/**
 * The person button on the map: who is signed in, the way to their own
 * business or to adding one, and signing in or out. A customer needs no
 * account (their bookings stay on the phone); an owner signs in with Google.
 */
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";

import { logoutOnboard } from "@/lib/api/onboard";
import { useOnboardMe } from "@/lib/queries/onboard";
import { say, useLang } from "@/features/page/lang";

import { Ico } from "./icons";

export default function Account({ onClose }: { onClose: () => void }) {
  const lang = useLang();
  const nav = useNavigate();
  const qc = useQueryClient();
  const me = useOnboardMe().data ?? null;
  const go = (to: string) => { onClose(); nav(to); };
  const signOut = async () => {
    await logoutOnboard();
    await qc.invalidateQueries({ queryKey: ["onboard-me"] });
    onClose();
  };
  return (
    <>
      <div className="acct-scrim" onClick={onClose} />
      <div className="glass thick acct" role="dialog" aria-label={say(lang, "yourAccount")}>
        <div className="acct-who">
          <span className="av" aria-hidden>{me ? me.email.charAt(0).toUpperCase() : <Ico name="person" size={18} sw={2} />}</span>
          <span style={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
            <span className="t-head" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{me ? me.email : say(lang, "notSignedIn")}</span>
            <span className="t-foot">{say(lang, me ? "signedInNote" : "bookingsOnPhone")}</span>
          </span>
        </div>
        <div className="acct-list">
          {(me?.tenants ?? []).map((t) => (
            <button key={t.tenant_id} className="res" type="button" onClick={() => go(`/business?tenant=${encodeURIComponent(t.tenant_id)}`)}>
              <Ico name="home" size={18} style={{ color: "var(--ink-2)" }} />
              <span style={{ minWidth: 0 }}>{t.business_name}<span className="sub">{say(lang, "yourBusiness")}</span></span>
            </button>
          ))}
          <button className="res" type="button" onClick={() => go(me ? "/onboard?step=claim" : "/onboard")}>
            <Ico name="plus" size={18} style={{ color: "var(--ink-2)" }} />
            {say(lang, "addBusiness")}
          </button>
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
