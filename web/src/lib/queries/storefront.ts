/**
 * Storefront query hook — @tanstack/react-query around lib/api/storefront.ts.
 *
 * Mirrors the admin-v2 hook patterns (tuple cache keys, staleTime). Powers
 * the /atlas consumer surface: the tenant's real business + installed agents.
 *
 * The endpoint is being built in parallel (MA stream). Until it exists the
 * query resolves to an error and callers fall back to the local seed — hence
 * a low retry so we don't hammer a 404, and a moderate staleTime since a
 * tenant's storefront changes rarely within a session.
 */
import { useQuery } from "@tanstack/react-query";

import { getStorefront, type StorefrontResponse } from "../api/storefront";

const STALE = 60_000; // storefront changes rarely within a session

export function useStorefront(tenantId: string | null) {
  return useQuery<StorefrontResponse>({
    queryKey: ["storefront", tenantId],
    queryFn: ({ signal }) => getStorefront(tenantId!, signal),
    enabled: !!tenantId,
    staleTime: STALE,
    // Endpoint may 404 while it's being built — one retry, then fall back.
    retry: 1,
    refetchOnWindowFocus: false,
  });
}
