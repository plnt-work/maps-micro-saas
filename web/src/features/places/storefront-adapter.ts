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
import type { AreaBusiness } from "../../lib/api/discovery";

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
  const gallery = (b.photos ?? [])
    .filter((p) => p && p.url)
    .map((p) => ({ url: p.url, attribution: p.attribution }));
  return {
    place_id: b.id || `tenant:${tenantId}`,
    display_name: b.name,
    vertical: verticalForCategory(b.category) || "restaurant",
    lat: located ? (b.lat as number) : 0,
    lng: located ? (b.lng as number) : 0,
    address: b.address,
    source: "storefront",
    noLocation: !located,
    phone: b.phone,
    web: b.website,
    summary: b.summary || undefined,
    priceLevel: b.price_level || undefined,
    // Real Google-derived values only; left undefined when the backend
    // returned null (Places disabled / manual claim) — never fabricated.
    rating: typeof b.rating === "number" ? b.rating : undefined,
    user_ratings: typeof b.user_rating_count === "number" ? b.user_rating_count : undefined,
    gallery: gallery.length ? gallery : undefined,
    hoursLines: b.hours?.weekday_descriptions?.length ? b.hours.weekday_descriptions : undefined,
    openNow: typeof b.hours?.open_now === "boolean" ? b.hours.open_now : undefined,
    verified: b.verified === true,
  };
}

/**
 * Adapt a lightweight map-discovery pin (`/v1/places/area`) into `Business`.
 * Rich fields (photos/rating/hours) load from the storefront when the pin is
 * selected; the pin itself carries only what's needed to place + label it.
 */
export function businessFromArea(b: AreaBusiness): Business {
  return {
    place_id: b.place_id,
    display_name: b.name,
    vertical: verticalForCategory(b.category) || "restaurant",
    lat: b.lat,
    lng: b.lng,
    address: b.address,
    source: "storefront",
  };
}
