/**
 * Hooks for the owner's page editor: the page document with its registry,
 * and the one way to change it.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getPage, postPageOps, PageApiError, type PageOp, type PageResponse } from "../api/page";

export function usePage(tenantId: string | null) {
  return useQuery<PageResponse>({
    queryKey: ["page", tenantId],
    queryFn: () => getPage(tenantId!),
    enabled: !!tenantId,
    staleTime: 30_000,
    retry: false,
  });
}

/** Send changes made against the page now in the cache. The saved page
 *  replaces it; the customer's copy (the storefront) is fetched again. A
 *  page that moved on in the meantime (409) is loaded again, and the error
 *  still reaches the caller so it can say what happened. */
export function usePageOps(tenantId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ops: PageOp[]) => {
      const current = qc.getQueryData<PageResponse>(["page", tenantId]);
      if (!tenantId || !current) throw new PageApiError(0, "the page has not loaded yet");
      return postPageOps(tenantId, current.page.version, ops);
    },
    onSuccess: (page) => {
      qc.setQueryData<PageResponse>(["page", tenantId], (old) => (old ? { ...old, page } : old));
      void qc.invalidateQueries({ queryKey: ["storefront", tenantId] });
    },
    onError: (e) => {
      if (e instanceof PageApiError && e.status === 409) {
        void qc.invalidateQueries({ queryKey: ["page", tenantId] });
      }
    },
  });
}
