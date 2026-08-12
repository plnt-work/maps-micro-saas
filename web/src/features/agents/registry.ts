/**
 * Agent registry — display metadata for the micro-agents the right rail can
 * mount per business.
 *
 * As of FE-A3 the *set* of agents shown on /atlas comes from the tenant's
 * storefront (`/v1/tenants/{tid}/storefront` → `agents[]`), not this file.
 * The registry now serves one job: presentation. Each known slug maps to a
 * label / hint / placeholder / prompt-chips bundle. Storefront agents are
 * joined against it via `agentDisplayFor`; a slug the registry doesn't know
 * still renders with a sensible default derived from the slug string.
 *
 * The `slug` is what gets serialized into the outgoing message envelope
 *   `[biz:<biz_id> agent:<slug>] <user text>`
 * so the backend MA stream can route to the right micro-agent worker. It is
 * a passthrough string — keep it stable and never rewrite it in the UI.
 */
import type { Vertical } from "../places/types";

/** Slugs the local registry carries rich display metadata for. Real tenant
 *  storefronts may ship arbitrary slugs (e.g. `booking-restaurant`); those
 *  still render via `agentDisplayFor` with a slug-derived default. This union
 *  is only the "known" set, not the runtime type. */
export type KnownAgentSlug =
  | "reservations"
  | "appointments"
  | "menu"
  | "inventory"
  | "membership"
  | "concierge";

/** Any agent slug — known-in-registry or backend-defined. The envelope
 *  serializes it verbatim, so it must stay a passthrough string. */
export type AgentSlug = string;

export interface AgentDef {
  slug: AgentSlug;
  label: string;
  /** One-line description shown in the strip tooltip. */
  hint: string;
  /** Which verticals this agent applies to (for the local-seed fallback). */
  verticals: Vertical[];
  /** Composer placeholder text shown when this agent is active. */
  placeholder: string;
  /** Suggested-prompt chips shown in ChatPanel's empty state. Each chip
   *  is tappable and sends the literal text as a real chat turn. Keep
   *  4 short ones — the rail is 420px wide. */
  prompts: string[];
  /** Booking policy: whether guest checkout (email, no Google) is offered.
   *  Undefined = allowed (default). Set false by the merchant's agent config
   *  to force Google sign-in. Only meaningful on booking agents. */
  allowGuest?: boolean;
}

export const AGENTS: AgentDef[] = [
  {
    slug: "reservations",
    label: "Reservations",
    hint: "Check availability, hold tables, confirm bookings.",
    verticals: ["restaurant"],
    placeholder: "Table for two tonight at 8pm…",
    prompts: [
      "Table for 2 tonight at 8pm",
      "What's available tomorrow evening?",
      "Any patio seating this Friday?",
      "Earliest dinner slot today",
    ],
  },
  {
    slug: "menu",
    label: "Menu",
    hint: "Browse dishes, prices, dietary tags. No mutation.",
    verticals: ["restaurant"],
    placeholder: "What's good here?",
    prompts: [
      "Signature dishes",
      "Anything vegetarian?",
      "Under ₹500 mains",
      "What pairs with a Kingfisher?",
    ],
  },
  {
    slug: "appointments",
    label: "Appointments",
    hint: "Find slots and book with the practitioner / stylist.",
    verticals: ["doctor", "salon"],
    placeholder: "Earliest slot this week…",
    prompts: [
      "Earliest slot this week",
      "Saturday morning?",
      "Walk-in possible today?",
      "Book the next available 30-min",
    ],
  },
  {
    slug: "inventory",
    label: "Inventory",
    hint: "Stock check, refill requests, prescription handoff.",
    verticals: ["pharmacy"],
    placeholder: "Do you have ibuprofen 400mg?",
    prompts: [
      "Do you have ibuprofen 400mg?",
      "Refill my prescription",
      "Home delivery to Cuffe Parade?",
      "Generic substitute for Crocin",
    ],
  },
  {
    slug: "membership",
    label: "Membership",
    hint: "Plans, day-passes, class sign-ups.",
    verticals: ["gym"],
    placeholder: "Day pass for today…",
    prompts: [
      "Day pass for today",
      "Monthly plans",
      "Trial class — what's available?",
      "First-timer offer?",
    ],
  },
  {
    slug: "concierge",
    label: "Concierge",
    hint: "Open-ended questions: hours, location, recommendations.",
    verticals: ["restaurant", "doctor", "salon", "pharmacy", "gym"],
    placeholder: "Ask anything about this place…",
    prompts: [
      "What time do they close today?",
      "Is parking available?",
      "How busy is it right now?",
      "Best time to visit?",
    ],
  },
];

const BY_SLUG: Record<string, AgentDef> = Object.fromEntries(
  AGENTS.map((a) => [a.slug, a]),
);

/** Local-seed vertical → applicable agents (used only by the sample-business
 *  fallback path when the storefront endpoint is unavailable). */
export function agentsFor(vertical: Vertical): AgentDef[] {
  return AGENTS.filter((a) => a.verticals.includes(vertical));
}

/** Registry lookup for a known slug, or undefined for a backend-only one. */
export function agentBySlug(slug: AgentSlug): AgentDef | undefined {
  return BY_SLUG[slug];
}

/**
 * Presentation for any storefront agent slug. Known slugs use the rich
 * registry entry; unknown ones get a clean default — a Title-Cased label
 * derived from the slug, a generic hint, and the optional backend
 * `display_name` override. Never returns undefined so the strip + chat can
 * render every installed agent, wired or not.
 */
export function agentDisplayFor(
  slug: AgentSlug,
  displayName?: string,
): AgentDef {
  const known = BY_SLUG[slug];
  if (known) {
    // Honor a backend display_name override if one was provided, else the
    // registry label. Everything else (hint/prompts/placeholder) comes from
    // the registry since the backend doesn't ship those.
    return displayName ? { ...known, label: displayName } : known;
  }
  return {
    slug,
    label: displayName || titleCase(slug),
    hint: "Ask this agent anything about the business.",
    verticals: [],
    placeholder: "Type a message…",
    prompts: [],
  };
}

/** `booking-restaurant` → `Booking Restaurant`. */
function titleCase(slug: string): string {
  return slug
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
