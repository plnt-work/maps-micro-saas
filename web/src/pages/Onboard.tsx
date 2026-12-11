/**
 * Onboard — merchant onboarding wizard (Journey A frontend, slice 5b).
 *
 * URL contract: /onboard?step=signin|claim|slug|install|menu|done drives
 * the wizard so refresh and back/forward work; install/menu/done also
 * carry ?tenant=<tid> once the tenant exists. In memory only: the claimed
 * business (a refresh at ?step=slug falls back to claim).
 */
import { useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";

import { ClaimStep } from "../features/onboard/ClaimStep";
import { DoneStep } from "../features/onboard/DoneStep";
import { InstallStep } from "../features/onboard/InstallStep";
import { LocationStep } from "../features/onboard/LocationStep";
import { MenuStep } from "../features/onboard/MenuStep";
import { SignInStep } from "../features/onboard/SignInStep";
import { SlugStep } from "../features/onboard/SlugStep";
import {
  STEP_KEYS,
  type ClaimedBusiness,
  type StepKey,
} from "../features/onboard/types";
import { Skeleton } from "../components/ui/Skeleton";
import Logo from "../components/Logo";
import AccountMenu from "../components/AccountMenu";
import { useOnboardMe } from "../lib/queries/onboard";

/** The steps that are counted for the owner: from finding the business to
 *  the menu. Signing in comes before them and the last screen after. */
const COUNTED: StepKey[] = ["claim", "slug", "location", "install", "menu"];

export default function Onboard() {
  const [params, setParams] = useSearchParams();
  const rawStep = params.get("step") ?? "signin";
  const step: StepKey = (STEP_KEYS as readonly string[]).includes(rawStep)
    ? (rawStep as StepKey)
    : "signin";
  const tenantId = params.get("tenant");

  const meQ = useOnboardMe();

  const [business, setBusiness] = useState<ClaimedBusiness | null>(null);

  const TENANT_STEPS: StepKey[] = ["location", "install", "menu", "done"];
  const go = (next: StepKey, tenant?: string) => {
    const p = new URLSearchParams({ step: next });
    const tid = tenant ?? tenantId;
    if (tid && TENANT_STEPS.includes(next)) p.set("tenant", tid);
    setParams(p);
  };

  // ─── guards — URL is the source of truth, so refreshes land sanely ──
  if (meQ.isLoading) {
    return (
      <Shell step={step}>
        <div className="flex flex-col gap-3">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-10 w-48" />
        </div>
      </Shell>
    );
  }
  const me = meQ.data ?? null;
  if (step !== "signin" && !me) return <Navigate to="/onboard?step=signin" replace />;
  if (step === "slug" && !business) return <Navigate to="/onboard?step=claim" replace />;
  if (TENANT_STEPS.includes(step) && !tenantId)
    return <Navigate to="/onboard?step=claim" replace />;

  return (
    <Shell step={step}>
      {step === "signin" && <SignInStep me={me} onAddAnother={() => go("claim")} />}
      {step === "claim" && (
        <ClaimStep
          onClaimed={(b) => {
            setBusiness(b);
            go("slug");
          }}
        />
      )}
      {step === "slug" && business && (
        <SlugStep
          business={business}
          onCreated={(tid) => go("location", tid)}
        />
      )}
      {step === "location" && tenantId && (
        <LocationStep tenantId={tenantId} business={business} onDone={() => go("install")} />
      )}
      {step === "install" && tenantId && (
        <InstallStep tenantId={tenantId} onInstalled={() => go("menu")} />
      )}
      {step === "menu" && tenantId && (
        <MenuStep tenantId={tenantId} onDone={() => go("done")} />
      )}
      {step === "done" && tenantId && <DoneStep tenantId={tenantId} />}
    </Shell>
  );
}

function Shell({ step, children }: { step: StepKey; children: React.ReactNode }) {
  const at = COUNTED.indexOf(step);
  return (
    <div className="min-h-full bg-bp-ground font-page text-[15px] leading-5 text-bp-ink">
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-6 px-4 py-8 sm:py-14">
        <div className="flex items-center justify-between">
          <a href="/atlas" aria-label="plnt, go to the map" className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-bp-ink">
            <Logo size={20} />
          </a>
          <AccountMenu />
        </div>
        {at >= 0 && (
          <p className="m-0 text-[13px] leading-[18px] font-medium text-bp-ink-2" aria-current="step">
            Step {at + 1} of {COUNTED.length}
          </p>
        )}
        {children}
      </div>
    </div>
  );
}
