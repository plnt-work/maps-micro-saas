export const STEP_KEYS = ["signin", "claim", "slug", "location", "hours", "install", "menu", "done"] as const;
export type StepKey = (typeof STEP_KEYS)[number];

/** Business selected (or manually entered) in the claim step, plus the
 *  slug the backend suggested for it. In-memory only — a refresh at the
 *  slug step sends the user back to claim (URL carries the step, not the
 *  selection). */
export interface ClaimedBusiness {
  place_id: string;
  name: string;
  address: string;
  lat?: number;
  lng?: number;
  /** What kind of business, for one added by hand (Google listings carry
   *  their own). It picks the helpers that suit it. */
  category?: string;
  suggestedSlug: string;
}

/** Why a step was refused, for the owner to read. The server's sentences
 *  that are about its own workings are said again in plain words. */
export function errText(e: unknown): string {
  if (e && typeof e === "object" && "status" in e && "detail" in e) {
    const err = e as { status: number; detail: string };
    if (err.status === 401) return "You have been signed out. Sign in again to carry on.";
    if (/already exists/.test(err.detail)) return "That link is taken. Try another.";
    if (/reserved/.test(err.detail)) return "That link is kept for the site itself. Try another.";
    if (/^(tenant|invalid|cannot derive)/.test(err.detail)) return "That did not work. Check what you typed and try again.";
    return err.detail;
  }
  return "That did not work. Check your connection and try again.";
}
