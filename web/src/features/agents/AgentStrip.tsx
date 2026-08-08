/**
 * AgentStrip — segmented control of the tenant's installed agents for the
 * currently-selected business. The active agent is solid; the rest are
 * outline chips. Selecting one scopes the chat: the slug is threaded back
 * into Atlas state and serialized into the outgoing `[biz: agent:]` envelope.
 *
 * The `options` come from the storefront (`/v1/tenants/{tid}/storefront`)
 * joined against the local registry for display metadata — not from a static
 * vertical → agents map. When the tenant has zero installed agents the caller
 * renders a clean empty state instead of mounting an empty strip.
 *
 * Motion: the active-pill slide uses a spring; `prefers-reduced-motion`
 * users get a crossfade instead of the sliding highlight.
 */
import { motion, useReducedMotion } from "motion/react";

import { cn } from "@/lib/cn";

import type { AgentDef, AgentSlug } from "./registry";

interface Props {
  /** Installed+enabled agents for this business, already display-joined. */
  options: AgentDef[];
  active: AgentSlug;
  /** Accent color for the active pill (from the business's vertical meta). */
  accent: string;
  onPick: (slug: AgentSlug) => void;
}

export default function AgentStrip({ options, active, accent, onPick }: Props) {
  const reduceMotion = useReducedMotion();

  // Single installed agent → no need for a chooser; the label alone is
  // enough wayfinding and a lone radio would read as broken.
  if (options.length <= 1) {
    const only = options[0];
    if (!only) return null;
    return (
      <div className="px-4 pb-3 border-b border-paper-500/60">
        <div className="text-[11px] uppercase tracking-wide text-ink-100 mb-2">Agent</div>
        <span
          className="inline-flex items-center px-3 py-1.5 rounded-full text-[12.5px] font-medium text-white"
          style={{ background: accent }}
          title={only.hint}
        >
          {only.label}
        </span>
      </div>
    );
  }

  return (
    <div
      role="radiogroup"
      aria-label="Agent"
      className="px-4 pb-3 border-b border-paper-500/60"
    >
      <div className="text-[11px] uppercase tracking-wide text-ink-100 mb-2">Agent</div>
      <div className="flex flex-wrap gap-1.5">
        {options.map((a: AgentDef) => {
          const isActive = a.slug === active;
          return (
            <button
              key={a.slug}
              type="button"
              role="radio"
              aria-checked={isActive}
              onClick={() => onPick(a.slug)}
              title={a.hint}
              className={cn(
                "relative px-3 py-1.5 rounded-full text-[12.5px] font-medium transition-colors outline-none",
                "focus-visible:ring-2 focus-visible:ring-iri-blue/40 focus-visible:ring-offset-1 focus-visible:ring-offset-white",
                isActive
                  ? "text-white"
                  : "text-ink-200 hover:text-ink-700 bg-paper-200 hover:bg-paper-300",
              )}
            >
              {isActive &&
                (reduceMotion ? (
                  <span
                    aria-hidden
                    className="absolute inset-0 rounded-full"
                    style={{ background: accent }}
                  />
                ) : (
                  <motion.span
                    layoutId="agent-strip-active"
                    transition={{ type: "spring", stiffness: 380, damping: 30 }}
                    className="absolute inset-0 rounded-full"
                    style={{ background: accent }}
                  />
                ))}
              <span className="relative z-10">{a.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
