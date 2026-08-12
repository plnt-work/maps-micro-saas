/**
 * AccountMenu — the signed-in identity + sign-out control in the app chrome.
 *
 * Renders in AppNav (Atlas + Console) and the onboarding shell. Reads the
 * Google session via /onboard/me; shows the email + a Sign-out button when
 * signed in, and nothing (or a Sign-in link) when not. Sign-out clears the
 * `plnt_onboard` cookie and returns to onboarding so a different Google
 * account can be used.
 */
import { useEffect, useState } from "react";
import { LogOut } from "lucide-react";

import { getMe, logoutOnboard } from "@/lib/api/onboard";
import { cn } from "@/lib/cn";

export default function AccountMenu({ className }: { className?: string }) {
  const [email, setEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getMe()
      .then((me) => { if (!cancelled && me?.email) setEmail(me.email); })
      .catch(() => {}); // 401 when not signed in — just render nothing
    return () => { cancelled = true; };
  }, []);

  if (!email) return null;

  const signOut = () => {
    setBusy(true);
    void logoutOnboard().finally(() => {
      // Full reload so every surface drops the cleared session cleanly.
      window.location.href = "/onboard";
    });
  };

  return (
    <div className={cn("flex items-center gap-2", className)}>
      <span className="hidden sm:inline text-[12px] text-[color:var(--color-g-ink-2)] max-w-[180px] truncate">
        {email}
      </span>
      <button
        type="button"
        onClick={signOut}
        disabled={busy}
        title={`Sign out ${email}`}
        className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-[12.5px] font-medium
                   border border-[color:var(--color-g-line)] text-[color:var(--color-g-ink)]
                   hover:bg-[color:var(--color-g-canvas)] transition-colors disabled:opacity-50"
      >
        <LogOut className="size-3.5" />
        <span>{busy ? "Signing out…" : "Sign out"}</span>
      </button>
    </div>
  );
}
