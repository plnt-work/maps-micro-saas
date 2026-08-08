/**
 * motion primitives — one source of truth for the app's spring feel.
 *
 * Design brief: default critically-damped spring (bounce 0, ~0.3–0.4s),
 * interruptible, transform+opacity only, and a cross-fade fallback when
 * the user asks for reduced motion. Components import these instead of
 * hand-rolling `transition={{ type: "spring", ... }}` each time so the
 * timing stays consistent and the reduced-motion contract holds.
 */
import type { Transition, Variants } from "motion/react";

/** Critically-damped spring — no overshoot. The workhorse for panels,
 *  tab-content swaps, and enter/exit. motion's `bounce` maps to damping. */
export const springBase: Transition = {
  type: "spring",
  bounce: 0,
  duration: 0.35,
};

/** Snappier variant for small state-layer / press feedback. */
export const springFast: Transition = {
  type: "spring",
  bounce: 0,
  duration: 0.22,
};

/** Slight bounce — only for elements arriving after a momentum gesture. */
export const springExpressive: Transition = {
  type: "spring",
  bounce: 0.18,
  duration: 0.4,
};

/** Reduced-motion fallback: a plain, near-instant cross-fade. */
export const crossFade: Transition = { duration: 0.12, ease: "linear" };

/** Pick the right transition given the user's reduced-motion preference.
 *  Pass the value from motion's `useReducedMotion()`. */
export function transitionFor(reduced: boolean | null, base: Transition = springBase): Transition {
  return reduced ? crossFade : base;
}

/** Standard fade-and-rise for content that mounts (tab bodies, cards).
 *  Animates transform + opacity only. */
export const fadeRise: Variants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6 },
};

/** Fade-only — the reduced-motion counterpart (no translate). */
export const fadeOnly: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1 },
  exit: { opacity: 0 },
};
