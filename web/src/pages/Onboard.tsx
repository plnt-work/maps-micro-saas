/**
 * Signing a business up, in the clean design: find it, choose its link, put
 * the pin, set the opening hours, pick what the page can do, add a price
 * list. Then the page exists, and what is left before customers can open it
 * is on the owner's Today screen.
 *
 * URL contract: /onboard?step=signin|claim|slug|location|hours|install|menu|done
 * drives the steps, so refresh and back and forward work; from location on
 * the URL also carries ?tenant=<tid>. In memory only: the business picked in
 * the first step (a refresh at ?step=slug goes back to it).
 */
import { useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";

import { LogoMark } from "../components/Logo";
import { logoutOnboard } from "../lib/api/onboard";
import { useOnboardMe } from "../lib/queries/onboard";
import { ClaimStep } from "../features/onboard/ClaimStep";
import { DoneStep } from "../features/onboard/DoneStep";
import { HoursStep } from "../features/onboard/HoursStep";
import { InstallStep } from "../features/onboard/InstallStep";
import { LocationStep } from "../features/onboard/LocationStep";
import { MenuStep } from "../features/onboard/MenuStep";
import { SignInStep } from "../features/onboard/SignInStep";
import { SlugStep } from "../features/onboard/SlugStep";
import { STEP_KEYS, type ClaimedBusiness, type StepKey } from "../features/onboard/types";

/** The steps that are counted for the owner: from finding the business to
 *  the price list. Signing in comes before them and the last screen after. */
const COUNTED: StepKey[] = ["claim", "slug", "location", "hours", "install", "menu"];
const TENANT_STEPS: StepKey[] = ["location", "hours", "install", "menu", "done"];

export default function Onboard() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("step") ?? "signin";
  const step: StepKey = (STEP_KEYS as readonly string[]).includes(raw) ? (raw as StepKey) : "signin";
  const tenantId = params.get("tenant");
  const meQ = useOnboardMe();
  const [business, setBusiness] = useState<ClaimedBusiness | null>(null);

  const go = (next: StepKey, tenant?: string) => {
    const p = new URLSearchParams({ step: next });
    const tid = tenant ?? tenantId;
    if (tid && TENANT_STEPS.includes(next)) p.set("tenant", tid);
    setParams(p);
  };

  // The URL is the source of truth, so a refresh lands somewhere sane.
  if (meQ.isLoading) return <Shell step={step} signedIn={false}><div className="card" style={{ height: 160 }} aria-busy /></Shell>;
  const me = meQ.data ?? null;
  if (step !== "signin" && !me) return <Navigate to="/onboard?step=signin" replace />;
  if (step === "slug" && !business) return <Navigate to="/onboard?step=claim" replace />;
  if (TENANT_STEPS.includes(step) && !tenantId) return <Navigate to="/onboard?step=claim" replace />;

  return (
    <Shell step={step} signedIn={!!me}>
      {step === "signin" && <SignInStep me={me} onAddAnother={() => go("claim")} />}
      {step === "claim" && <ClaimStep onClaimed={(b) => { setBusiness(b); go("slug"); }} />}
      {step === "slug" && business && <SlugStep business={business} onCreated={(tid) => go("location", tid)} />}
      {step === "location" && tenantId && <LocationStep tenantId={tenantId} business={business} onDone={() => go("hours")} />}
      {step === "hours" && tenantId && <HoursStep tenantId={tenantId} onDone={() => go("install")} />}
      {step === "install" && tenantId && <InstallStep tenantId={tenantId} onInstalled={() => go("menu")} />}
      {step === "menu" && tenantId && <MenuStep tenantId={tenantId} onDone={() => go("done")} />}
      {step === "done" && tenantId && <DoneStep tenantId={tenantId} />}
    </Shell>
  );
}

function Shell({ step, signedIn, children }: { step: StepKey; signedIn: boolean; children: React.ReactNode }) {
  const at = COUNTED.indexOf(step);
  return (
    <div className="p screen ob">
      <div className="ob-col">
        <div className="ob-top">
          <a href="/" aria-label="plnt, go to the map" className="brand"><LogoMark size={19} color="currentColor" />plnt</a>
          {signedIn && (
            <button className="btn plain" type="button" style={{ minHeight: 36, padding: "0 14px", fontSize: 14 }}
              onClick={() => void logoutOnboard().then(() => window.location.assign("/onboard"))}>
              Sign out
            </button>
          )}
        </div>
        {at >= 0 && (
          <div className="ob-steps" role="img" aria-label={`Step ${at + 1} of ${COUNTED.length}`}>
            {COUNTED.map((s, i) => <i key={s} className={i <= at ? "on" : ""} />)}
            <span className="t-foot">Step {at + 1} of {COUNTED.length}</span>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
