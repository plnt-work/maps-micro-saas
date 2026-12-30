/**
 * What a business page shows for one business: which buttons can work and
 * which sections have something in them. The page draws by these rules and
 * the owner's editor explains them ("not shown: no phone number on your
 * profile").
 */
import type { StorefrontAgent, StorefrontBusiness } from "../../lib/api/storefront";

import { weekRows } from "./hours.ts";
import type { PageAction, PageSection } from "./types";

export function located(b: StorefrontBusiness): boolean {
  return typeof b.lat === "number" && typeof b.lng === "number" && !(b.lat === 0 && b.lng === 0);
}

/** Why a button cannot be shown for this business, or null when it can. */
export function actionBlocked(
  a: PageAction,
  b: StorefrontBusiness,
  agents: StorefrontAgent[],
): string | null {
  switch (a.type) {
    case "book":
      return agents.some((x) => x.books) ? null : "No booking agent is installed";
    case "ask":
      return agents.length > 0 ? null : "No agent is installed";
    case "call":
      return b.phone ? null : "No phone number on your profile";
    case "directions":
      return located(b) ? null : "No map location on your profile";
    default:
      return null;
  }
}

/** Whether a section has nothing to show for this business. */
export function sectionEmpty(s: PageSection, b: StorefrontBusiness): boolean {
  switch (s.type) {
    case "services":
    case "questions":
    case "links":
      return s.data.items.length === 0;
    case "text":
      return !s.data.body;
    case "photos":
      return (b.photos ?? []).length === 0;
    case "hours":
      return weekRows(b.hours).length === 0 && !b.address;
  }
}

/** A Google place id, not the stand in a manual claim or a tenant gets. */
function onGoogle(id?: string): id is string {
  return !!id && !id.startsWith("tenant:") && !id.startsWith("manual:");
}

export function directionsHref(b: StorefrontBusiness): string {
  const p = new URLSearchParams({ api: "1", destination: `${b.lat},${b.lng}` });
  // A Google place id sends Maps to the place itself; a manual claim has none.
  if (onGoogle(b.id)) p.set("destination_place_id", b.id);
  return `https://www.google.com/maps/dir/?${p.toString()}`;
}

/** Google's own form for reviewing the place, for a visit that happened; ""
 *  for one still ahead, cancelled, missed, at a sample shop, or a business
 *  not on Google. */
export function reviewHref(r: { upcoming: boolean; status: string; place_id?: string; sample?: boolean }): string {
  if (r.upcoming || r.sample || r.status !== "confirmed" || !onGoogle(r.place_id)) return "";
  return `https://search.google.com/local/writereview?placeid=${encodeURIComponent(r.place_id)}`;
}

/** A sign colour's name as words: "bottle-green" → "Bottle green". */
export function colourName(key: string): string {
  const words = key.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A day is closed when the weekly hours open on none of it, or the owner
 *  marked it as a day off. A shop with no hours on file is open every day.
 *  Google counts the week from Sunday, as `getDay` does. */
export function closedOn(b: StorefrontBusiness, d: Date): boolean {
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  if ((b.closed_dates ?? []).includes(iso)) return true;
  const periods = b.hours?.periods ?? [];
  if (periods.length === 0) return false;
  return !periods.some((p) => p.open?.day === d.getDay() || !p.close);
}

/** Which part of the day a booking time falls in: morning before noon,
 *  afternoon until five, evening from five. */
export function partOf(iso: string): "morning" | "afternoon" | "evening" {
  const h = new Date(iso).getHours();
  return h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
}

/** A number a business can ring, by the server's own rule (booking_phone in
 *  tenancy/page.py): 8 to 15 digits, a leading plus allowed; with India's
 *  code, ten digits after it. */
export function phoneOk(typed: string): boolean {
  const d = typed.replace(/[\s().-]/g, "");
  return /^(\+|00)91/.test(d) ? /^(\+|00)91\d{10}$/.test(d) : /^\+?\d{8,15}$/.test(d);
}
