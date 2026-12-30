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

import { getSlots, getStorefront, type DaySlots, type StorefrontResponse } from "../api/storefront";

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

/**
 * One day's bookable times. Never from memory: what is free changes with
 * every booking anyone makes, so the times are fetched each time a screen or
 * a day is opened. The owner's screens ask with `owner`, for the times they
 * can still fill on a day closed to customers.
 */
export function useSlots(tenantId: string, agent: string | undefined, date: string, service = "", owner = false) {
  return useQuery<DaySlots>({
    queryKey: ["slots", tenantId, agent ?? "", date, service, owner],
    queryFn: ({ signal }) => getSlots(tenantId, date, agent, signal, service, owner),
    staleTime: 0,
    gcTime: 0,
    retry: 1,
  });
}
