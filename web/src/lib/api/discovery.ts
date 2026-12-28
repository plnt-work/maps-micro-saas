/**
 * Map discovery client — real published businesses for the /atlas map.
 *
 * `GET /v1/places/area` returns the tenants that have published a located
 * storefront. This replaces the local SAMPLE_BUSINESSES seed as the pin source
 * (the seed stays only behind ?demo=1 for pitch screenshots).
 */
import type { StorefrontHours } from "./storefront";

export interface AreaBusiness {
  tenant_id: string;
  place_id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  category: string;
  /** A real place nobody has claimed yet: no Book button, a claim line. */
  listing?: boolean;
  /** A made up shop for trying plnt. */
  sample?: boolean;
  /** restaurant, clinic, salon, gym, shop, or empty. */
  kind?: string;
  /** The name in the shop's own script, as on its page. */
  name_local?: string;
  rating?: number | null;
  user_rating_count?: number | null;
  photo?: string;
  hours?: StorefrontHours | null;
  phone?: string;
  /** It takes bookings here. */
  books?: boolean;
  book_label?: string;
  whatsapp?: string;
  /** Today's first free times, the shop's own clock, ISO without a zone. */
  free?: string[];
}

export async function getAreaBusinesses(
  opts: { bbox?: string; vertical?: string } = {},
  signal?: AbortSignal,
): Promise<AreaBusiness[]> {
  const url = new URL("/v1/places/area", window.location.origin);
  if (opts.bbox) url.searchParams.set("bbox", opts.bbox);
  if (opts.vertical) url.searchParams.set("vertical", opts.vertical);
  const r = await fetch(url.toString(), { signal, headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`getAreaBusinesses ${r.status}`);
  const body = (await r.json()) as { businesses?: AreaBusiness[] };
  return Array.isArray(body.businesses) ? body.businesses : [];
}
