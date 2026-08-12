/**
 * IdentityGate — captures the customer's email before a booking confirms, so
 * confirmations and reminders can reach them.
 *
 * Google-default: the prominent path is "Continue with Google" (verified
 * identity + email, reusing the same OAuth as merchant onboarding with a
 * `next` back to this Atlas URL). Guest checkout — just an email — is the
 * fallback. On success the email is handed back to the caller, which fires the
 * `set_contact` control frame and proceeds with the pending slot.
 */
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { GOOGLE_START_URL } from "@/lib/api/onboard";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export default function IdentityGate({
  onEmail,
  onCancel,
  allowGuest = true,
}: {
  onEmail: (email: string) => void;
  onCancel: () => void;
  /** When false the merchant's agent forbids guest checkout — Google only. */
  allowGuest?: boolean;
}) {
  const [email, setEmail] = useState("");
  const [guest, setGuest] = useState(false);
  const valid = EMAIL_RE.test(email.trim());

  const google = () => {
    // Come back to exactly where we are so the booking can resume.
    const next = window.location.pathname + window.location.search;
    window.location.href = `${GOOGLE_START_URL}?next=${encodeURIComponent(next)}`;
  };

  return (
    <div className="rounded-xl border border-paper-500/60 bg-white p-3.5 flex flex-col gap-3">
      <div>
        <div className="text-[13px] font-semibold text-ink-700">
          Almost there — how should we send your confirmation?
        </div>
        <div className="text-[11.5px] text-ink-100 mt-0.5">
          We'll email your booking confirmation and a reminder before your time.
        </div>
      </div>

      <Button size="sm" onClick={google}>Continue with Google</Button>

      {!allowGuest ? (
        <button
          type="button"
          className="self-start text-[12px] text-ink-200 hover:text-ink-500"
          onClick={onCancel}
        >
          Cancel
        </button>
      ) : !guest ? (
        <button
          type="button"
          className="self-start text-[12px] text-ink-200 underline underline-offset-2 hover:text-ink-500"
          onClick={() => setGuest(true)}
        >
          or continue as guest with email
        </button>
      ) : (
        <div className="flex flex-col gap-2">
          <input
            type="email"
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && valid) onEmail(email.trim()); }}
            placeholder="you@email.com"
            className="h-9 rounded-md border border-paper-600 bg-white px-3 text-[13px] text-ink-700 placeholder:text-ink-100 outline-none focus-visible:ring-2 focus-visible:ring-iri-blue/40"
          />
          <div className="flex items-center gap-2">
            <Button size="sm" disabled={!valid} onClick={() => onEmail(email.trim())}>
              Confirm booking
            </Button>
            <button
              type="button"
              className="text-[12px] text-ink-200 hover:text-ink-500"
              onClick={onCancel}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
