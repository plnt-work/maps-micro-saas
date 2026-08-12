/**
 * AppNav — the global product top-bar.
 *
 * Replaces the old "console link in the chat rail's corner" with a proper
 * Google-style app chrome: brand (Logo) left, primary destinations in the
 * middle (Chat / Dashboard) with an animated active indicator, and a right
 * slot for surface-specific chrome (notifications, tenant, account).
 *
 * It is theme-aware: `active="console"` renders on the dark operator
 * surface (coal), `active="atlas"` on the light paper surface. Atlas mounts
 * it separately (A3); Console mounts it in pages/Console.tsx.
 *
 * Translucent floating chrome: semi-transparent bg + backdrop-blur + a
 * bright top edge so it reads as a material layer over the content beneath.
 */
import { Link, useLocation } from "react-router-dom";
import { MessageSquareText, LayoutGrid } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";

import { cn } from "@/lib/cn";
import Logo from "./Logo";
import AccountMenu from "./AccountMenu";
import { springFast, crossFade } from "./ui/motion";

export type AppSurface = "atlas" | "console";

interface Dest {
  key: AppSurface;
  to: string;
  label: string;
  Icon: typeof MessageSquareText;
}

const DESTS: Dest[] = [
  { key: "atlas", to: "/atlas", label: "Chat", Icon: MessageSquareText },
  { key: "console", to: "/console", label: "Dashboard", Icon: LayoutGrid },
];

interface Props {
  /** Which surface is showing — drives the active tab + theme. */
  active: AppSurface;
  /** Right-aligned chrome: notifications, tenant picker, account. */
  children?: ReactNode;
  className?: string;
}

export default function AppNav({ active, children, className }: Props) {
  const reduced = useReducedMotion();
  const location = useLocation();
  // The console is now a light Google surface — no longer a dark chrome.
  const consoleSurface = active === "console";

  return (
    <header
      className={cn(
        "relative z-30 flex h-14 items-center gap-4 px-4",
        consoleSurface
          // Google-clean: white bar, hairline bottom border, no blur wash.
          ? "bg-white text-[color:var(--color-g-ink)] border-b border-[color:var(--color-g-line)]"
          : "bg-paper-50/80 text-ink-800 border-b border-paper-500/70 backdrop-blur-xl",
        className,
      )}
      style={
        consoleSurface
          ? undefined
          : { boxShadow: "inset 0 1px 0 rgba(255,255,255,0.6)" }
      }
    >
      {/* Brand — links home to Chat. */}
      <Link
        to="/atlas"
        className="inline-flex items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-iri-violet/40"
        aria-label="plnt — go to Chat"
      >
        <Logo tone="dark" size={20} />
      </Link>

      {/* Primary destinations. */}
      <nav className="flex items-center gap-1" aria-label="Primary">
        {DESTS.map((d) => {
          const isActive = d.key === active;
          const Icon = d.Icon;
          // Preserve ?tenant / ?internal when hopping to the console so the
          // operator keeps their scope; strip tab-scoped params.
          const to =
            d.key === "console" && location.search.includes("tenant=")
              ? `${d.to}${location.search}`
              : d.to;
          return (
            <Link
              key={d.key}
              to={to}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "relative inline-flex items-center gap-2 h-9 rounded-full px-3.5 text-[13px] font-medium",
                "outline-none transition-colors focus-visible:ring-2 focus-visible:ring-iri-violet/40",
                isActive
                  ? consoleSurface ? "text-[color:var(--color-g-blue)]" : "text-ink-800"
                  : consoleSurface
                    ? "text-[color:var(--color-g-ink-2)] hover:text-[color:var(--color-g-ink)] hover:bg-[color:var(--color-g-canvas-2)]"
                    : "text-ink-200 hover:text-ink-700 hover:bg-paper-200",
              )}
            >
              {isActive && (
                <motion.span
                  layoutId="appnav-active"
                  transition={reduced ? crossFade : springFast}
                  className={cn(
                    "absolute inset-0 rounded-full",
                    consoleSurface ? "bg-[color:var(--color-g-blue-tint)]" : "bg-paper-300 ring-1 ring-inset ring-paper-600/60",
                  )}
                />
              )}
              <Icon className="relative z-10 size-4" />
              <span className="relative z-10">{d.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Right slot — surface-specific chrome + the global account/sign-out. */}
      <div className="ml-auto flex items-center gap-3">
        {children}
        <AccountMenu />
      </div>
    </header>
  );
}
