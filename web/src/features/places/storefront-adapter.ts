/**
 * Storefront → Business adapter.
 *
 * The storefront endpoint returns a narrow `StorefrontBusiness` (name,
 * address, optional coords, category). The map + right-rail components all
 * consume the richer seed `Business` shape, so this maps one to the other
 * without inventing data: no fake ratings, no fake photos, no fake menu.
 * Rating fields are simply left undefined (BusinessHeader hides them).
 *
 * `category` is best-effort mapped to a `Vertical` so the pin gets a color
 * and the default-agent logic has something to key off; unknown categories
 * fall back to "restaurant" only for accent purposes — the actual agent set
 * still comes from the storefront's `agents[]`, never from the vertical.
 */
import type { Business, Vertical } from "./types";
import type { StorefrontBusiness } from "../../lib/api/storefront";

const VERTICAL_KEYWORDS: Record<Vertical, string[]> = {
  restaurant: ["restaurant", "cafe", "café", "food", "dining", "eatery", "bar", "bistro"],
  doctor: ["doctor", "clinic", "hospital", "medical", "health", "physician", "dental", "dentist"],
  salon: ["salon", "spa", "barber", "grooming", "beauty", "stylist"],
  pharmacy: ["pharmacy", "chemist", "drugstore", "medical store"],
  gym: ["gym", "fitness", "yoga", "studio", "crossfit", "wellness"],
};

/** Best-effort category → vertical. Returns null when nothing matches so the
 *  caller can decide the fallback (currently "restaurant" for pin color). */
export function verticalForCategory(category?: string): Vertical | null {
  if (!category) return null;
  const c = category.toLowerCase();
  for (const [v, words] of Object.entries(VERTICAL_KEYWORDS) as [Vertical, string[]][]) {
    if (words.some((w) => c.includes(w))) return v;
  }
  return null;
}

/** Whether the storefront business has coordinates we can pin. */
function hasCoords(b: StorefrontBusiness): boolean {
  return (
    typeof b.lat === "number" &&
    typeof b.lng === "number" &&
    !(b.lat === 0 && b.lng === 0) // 0,0 is Null Island — treat as "no location"
  );
}

/**
 * Adapt the tenant's real storefront business into the app's `Business`
 * shape. `place_id` uses the backend id when present so the outgoing envelope
 * routes correctly; otherwise a stable synthetic id derived from the tenant.
 */
export function businessFromStorefront(
  b: StorefrontBusiness,
  tenantId: string,
): Business {
  const located = hasCoords(b);
  return {
    place_id: b.id || `tenant:${tenantId}`,
    display_name: b.name,
    vertical: verticalForCategory(b.category) || "restaurant",
    lat: located ? (b.lat as number) : 0,
    lng: located ? (b.lng as number) : 0,
    address: b.address,
    source: "storefront",
    noLocation: !located,
    hours: b.hours,
    phone: b.phone,
    web: b.web,
    // rating / user_ratings / photos deliberately omitted — no fabricated data.
  };
}
