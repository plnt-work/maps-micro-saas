/**
 * Map discovery client — real published businesses for the /atlas map.
 *
 * `GET /v1/places/area` returns the tenants that have published a located
 * storefront. This replaces the local SAMPLE_BUSINESSES seed as the pin source
 * (the seed stays only behind ?demo=1 for pitch screenshots).
 */

export interface AreaBusiness {
  tenant_id: string;
  place_id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  category: string;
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
