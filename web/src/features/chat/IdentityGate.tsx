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

import { GOOGLE_START_URL } from "@/lib/api/onboard";
import { cn } from "@/lib/cn";
import { say, useLang } from "@/features/page/lang";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-bp-ink focus-visible:ring-offset-2";
const SOLID = "flex h-11 items-center justify-center rounded-[10px] bg-bp-ink px-4 enabled:hover:bg-black disabled:opacity-45";
const QUIET = "flex h-10 items-center rounded-[8px] px-1.5";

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
  const lang = useLang();
  const [email, setEmail] = useState("");
  const [guest, setGuest] = useState(false);
  const valid = EMAIL_RE.test(email.trim());

  const google = () => {
    // Come back to exactly where we are so the booking can resume.
    const next = window.location.pathname + window.location.search;
    window.location.href = `${GOOGLE_START_URL}?next=${encodeURIComponent(next)}`;
  };

  return (
    <div className="flex flex-col gap-3 rounded-[12px] border border-bp-line bg-white p-3.5 font-page text-bp-ink">
      <div className="flex flex-col gap-0.5">
        <span className="text-[15px] leading-5 font-semibold">{say(lang, "whereToSend")}</span>
        <span className="text-[13px] leading-[18px] text-bp-ink-2">{say(lang, "weEmail")}</span>
      </div>

      <button type="button" onClick={google} className={cn(SOLID, FOCUS)}>
        <span className="text-[15px] leading-5 font-semibold text-white">{say(lang, "withGoogle")}</span>
      </button>

      {!allowGuest ? (
        <button type="button" onClick={onCancel} className={cn(QUIET, FOCUS, "self-start")}>
          <span className="text-[14px] leading-5 text-bp-ink-2">{say(lang, "cancel")}</span>
        </button>
      ) : !guest ? (
        <button type="button" onClick={() => setGuest(true)} className={cn(QUIET, FOCUS, "self-start")}>
          <span className="text-[14px] leading-5 text-bp-ink-2 underline underline-offset-2">{say(lang, "asGuest")}</span>
        </button>
      ) : (
        <div className="flex flex-col gap-2">
          <input
            type="email"
            autoFocus
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && valid) onEmail(email.trim()); }}
            placeholder="you@email.com"
            className="h-11 rounded-[10px] border border-bp-edge bg-white px-3 outline-none placeholder:text-bp-ink-2/70 focus-visible:border-bp-ink focus-visible:ring-2 focus-visible:ring-bp-ink/15"
          />
          <div className="flex items-center gap-2">
            <button type="button" disabled={!valid} onClick={() => onEmail(email.trim())} className={cn(SOLID, FOCUS)}>
              <span className="text-[15px] leading-5 font-semibold text-white">{say(lang, "confirmBooking")}</span>
            </button>
            <button type="button" onClick={onCancel} className={cn(QUIET, FOCUS)}>
              <span className="text-[14px] leading-5 text-bp-ink-2">{say(lang, "cancel")}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
