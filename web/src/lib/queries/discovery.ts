/**
 * Map discovery query — real published businesses as map pins.
 *
 * Low retry + a moderate staleTime: the published set changes rarely within a
 * session, and a 404/empty simply yields no pins (the caller can fall back to
 * the demo seed behind ?demo=1).
 */
import { useQuery } from "@tanstack/react-query";

import { getAreaBusinesses, type AreaBusiness } from "../api/discovery";

export function useAreaBusinesses(enabled: boolean, vertical?: string) {
  return useQuery<AreaBusiness[]>({
    queryKey: ["area", vertical ?? ""],
    queryFn: ({ signal }) => getAreaBusinesses({ vertical }, signal),
    enabled,
    staleTime: 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}
