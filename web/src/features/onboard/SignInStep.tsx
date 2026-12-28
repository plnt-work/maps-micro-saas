import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";

import { GOOGLE_START_URL, probeGoogleStart, logoutOnboard, type Me } from "@/lib/api/onboard";

import { Pick, Refused, Step } from "./parts";

/**
 * Signing in, with Google.
 *
 * The start endpoint is a full page redirect, so the button navigates (never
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
        {me.tenants.length === 0 && !me.operator ? (
          <p className="t-sub">You have not added a business yet.</p>
        ) : (
          <div className="group">
            {me.tenants.map((t) => (
              <Pick key={t.tenant_id} title={t.business_name} note="Open its dashboard"
                onPick={() => navigate(`/business?tenant=${encodeURIComponent(t.tenant_id)}`)} />
            ))}
            {me.operator && <Pick title="Claims to check" note="Approve the businesses waiting to go live" onPick={() => navigate("/operator")} />}
          </div>
        )}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          <button className="btn primary" type="button" onClick={onAddAnother}>Add another business</button>
          <button className="btn plain" type="button" onClick={() => void logoutOnboard().then(() => window.location.reload())}>
            Use another Google account
          </button>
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
      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <p className="t-sub" style={{ color: "var(--ink)" }}>
          People near you find your page on the map, see your free times, book, and ask you things. You see it all on your phone.
        </p>
        <button className="btn primary wide" type="button" disabled={probing} onClick={() => void start()}>Continue with Google</button>
      </div>
      {problem && <Refused>{problem}</Refused>}
    </Step>
  );
}
