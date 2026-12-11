import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";

import { GOOGLE_START_URL, probeGoogleStart, logoutOnboard, type Me } from "@/lib/api/onboard";
import { Btn } from "@/features/page/editor/controls";
import { Row, Rows, Section } from "@/features/console/parts";

import { Refused, Step } from "./parts";

/**
 * Step 1: sign in with Google.
 *
 * The start endpoint is a full-page redirect, so the button navigates (never
 * fetches). A cheap probe first catches a site where sign in has not been set
 * up, so the owner is told in a sentence and not left on a page of code.
 * Someone already signed in sees their businesses, and can add another.
 */
export function SignInStep({ me, onAddAnother }: { me: Me | null; onAddAnother: () => void }) {
  const navigate = useNavigate();
  const [problem, setProblem] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);

  // Signed in with no business yet: straight to finding it.
  if (me && me.tenants.length === 0 && !me.operator) return <Navigate to="/onboard?step=claim" replace />;
  if (me) {
    return (
      <Step title="Your businesses" note={`Signed in as ${me.email}.`}>
        <Section>
          {me.tenants.length === 0 ? (
            <p className="m-0 px-5 py-5 text-[15px] leading-[22px] text-bp-ink-2">You have not added a business yet.</p>
          ) : (
            <Rows>
              {me.tenants.map((t) => (
                <Row
                  key={t.tenant_id}
                  title={t.business_name}
                  note="Open its dashboard"
                  onOpen={() => navigate(`/console?tenant=${encodeURIComponent(t.tenant_id)}`)}
                />
              ))}
              {me.operator && (
                <Row title="Claims to check" note="Approve the businesses waiting to go live" onOpen={() => navigate("/operator")} />
              )}
            </Rows>
          )}
        </Section>
        <div className="flex flex-wrap gap-2">
          <Btn onClick={onAddAnother}>Add another business</Btn>
          <Btn kind="quiet" onClick={() => void logoutOnboard().then(() => window.location.reload())}>
            Use another Google account
          </Btn>
        </div>
      </Step>
    );
  }

  const start = async () => {
    setProbing(true);
    setProblem(null);
    try {
      if ((await probeGoogleStart()) === "unconfigured") {
        setProblem("Sign in is not set up on this site yet. Try again later.");
        return;
      }
      window.location.href = GOOGLE_START_URL;
    } catch {
      setProblem("We could not reach the site. Check your connection and try again.");
    } finally {
      setProbing(false);
    }
  };

  return (
    <Step
      title="Put your business on the map"
      note="Claim your business, set up its page, and take bookings from it. It takes about five minutes."
    >
      <div>
        <Btn kind="solid" className="min-w-[220px]" disabled={probing} onClick={() => void start()}>
          Continue with Google
        </Btn>
      </div>
      {problem && <Refused>{problem}</Refused>}
    </Step>
  );
}
