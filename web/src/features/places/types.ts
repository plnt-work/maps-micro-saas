export type Vertical =
  | "restaurant"
  | "doctor"
  | "salon"
  | "pharmacy"
  | "gym";

export interface Business {
  place_id: string;
  display_name: string;
  vertical: Vertical;
  lat: number;
  lng: number;
  address: string;
  /** Rating fields are seed-only. A real per-tenant storefront business
   *  arrives without them and BusinessHeader hides the rating row rather
   *  than inventing numbers (no-vibe-code). */
  rating?: number;
  user_ratings?: number;
  /** Where this record came from. `storefront` = the tenant's real claimed
   *  business (map pin + header render it as primary); `seed` = the local
   *  SAMPLE_BUSINESSES fallback shown when the storefront is unavailable. */
  source?: "seed" | "storefront";
  /** Ownership-verified (merchant passed OTP). Drives the customer-facing
   *  "Verified" trust badge in BusinessHeader. */
  verified?: boolean;
  /** True when the storefront business has no usable lat/lng — the rail
   *  shows a "no location yet" note and the map skips the pin. */
  noLocation?: boolean;
  photo_uri?: string;
  /** Hero/carousel images. Sourced from Wikimedia Commons (preferred)
   *  or the venue's official site. Mobile renders these in VenueHero;
   *  web BusinessHeader still consumes `photo_uri` for now. */
  photos?: string[];
  hours?: string;
  phone?: string;
  web?: string;

  // ─── Rich storefront profile (from live Google Place Details) ─────
  // Populated by the storefront adapter for real claimed tenants. All are
  // optional and absent for seed businesses; the header renders each row
  // only when present — never a fabricated value.

  /** Proxied Google photos with required attribution. `url` is same-origin
   *  (`/v1/tenants/{tid}/photo/{i}`); attribution must be shown per ToS. */
  gallery?: PhotoRef[];
  /** Google editorial summary (one-liner about the place). */
  summary?: string;
  /** Google price level, e.g. "PRICE_LEVEL_MODERATE". */
  priceLevel?: string;
  /** Live open/closed state from Google opening hours. */
  openNow?: boolean;
  /** Per-day human hours lines, e.g. ["Monday: 9 AM – 9 PM", …]. */
  hoursLines?: string[];

  // ─── Vertical-specific details ────────────────────────────────────
  // Optional; when present the right-rail BusinessDetails surface
  // renders a section per applicable field. All entries are tappable
  // and dispatch a real chat message via ChatPanel — there is no
  // decorative-only data here. Seed today, MA-stream-driven later.

  /** Restaurant: signature dishes the agent should know about. */
  menu_highlights?: MenuItem[];
  /** Doctor: practitioner specialties / focus areas. */
  specialties?: string[];
  /** Salon: bookable services with optional price + duration. */
  services?: ServiceItem[];
  /** Pharmacy: categories the chemist commonly stocks / delivers. */
  categories?: string[];
  /** Gym: classes or amenities the membership unlocks. */
  classes?: string[];
}

export interface PhotoRef {
  /** Same-origin proxied URL — safe for <img src>. */
  url: string;
  /** Google author attribution; display alongside the photo per ToS. */
  attribution?: string;
}

export interface MenuItem {
  name: string;
  price?: string;
  note?: string;
}

export interface ServiceItem {
  name: string;
  price?: string;
  duration?: string;
}
