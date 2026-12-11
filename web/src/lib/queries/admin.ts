/**
 * Admin v2 query hooks — @tanstack/react-query around lib/api/admin-v2.ts.
 *
 * The backend admin-v2 endpoints are all live; these hooks hit them directly.
 * There is intentionally NO mock transport — a fresh tenant degrades to a
 * designed empty state, never seeded demo data. (The old in-memory mock layer
 * was removed once the endpoints shipped.)
 *
 * Cache keys are tuples [resource, tenantId, ...filters] so a tenant
 * switch invalidates cleanly and filter changes only refetch their
 * scoped variant.
 */
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryOptions,
} from "@tanstack/react-query";

import * as live from "../api/admin-v2";
import type { OverviewResponse, StatsResponse } from "../api/admin-v2";

/** Live transport for every admin resource. Centralized so the hooks below
 *  never reference individual client functions directly. */
const src = {
  bookings: live.listBookings,
  sessions: live.listSessions,
  transcript: live.getTranscript,
  users: live.listUsers,
  user: live.getUser,
  marketplace: live.listMarketplace,
  installed: live.listInstalledAgents,
  install: live.installAgent,
  patch: live.patchAgent,
  uninstall: live.uninstallAgent,
  business: live.getBusiness,
  patchBusiness: live.patchBusiness,
  notifications: live.listNotifications,
  markRead: live.markNotificationsRead,
  overview: live.getOverview,
  stats: live.getStats,
};

const STALE = {
  fast: 5_000,    // tables that should feel live
  med: 30_000,    // backgroundy
  slow: 5 * 60_000,
};

const POLL = {
  fast: 10_000,
  med: 30_000,
};

/* ─── Overview ──────────────────────────────────────────────────── */

export function useOverview(tenantId: string | null) {
  return useQuery<OverviewResponse>({
    queryKey: ["overview", tenantId],
    queryFn: () => src.overview(tenantId!),
    enabled: !!tenantId,
    staleTime: STALE.fast,
    refetchInterval: POLL.fast,
    // A missing /overview endpoint (404) or a fresh tenant must degrade to
    // the empty state, not spin forever. Don't hammer a 404 on a schedule.
    retry: false,
  });
}

export function useStats(tenantId: string | null) {
  return useQuery<StatsResponse>({
    queryKey: ["stats", tenantId],
    queryFn: () => src.stats(tenantId!),
    enabled: !!tenantId,
    staleTime: STALE.med,
    refetchInterval: POLL.med,
    retry: false,
  });
}

/* ─── Bookings ──────────────────────────────────────────────────── */

interface BookingsFilters {
  status?: live.BookingStatus;
  user_id?: string;
  since?: number;
  limit?: number;
}

export function useBookings(tenantId: string | null, filters: BookingsFilters = {}) {
  return useQuery<live.BookingsResponse>({
    queryKey: ["bookings", tenantId, filters],
    queryFn: () => src.bookings(tenantId!, filters),
    enabled: !!tenantId,
    staleTime: STALE.fast,
    refetchInterval: POLL.fast,
  });
}

/** A change to one booking. Everything the dashboard shows about the business
 *  can move with it (the lists, the overview, the numbers), so all of that
 *  business's data is fetched again. */
function useBookingChange<A>(tenantId: string | null, fn: (tenantId: string, arg: A) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (arg: A) => fn(tenantId!, arg),
    onSuccess: () => qc.invalidateQueries({ predicate: (q) => q.queryKey[1] === tenantId }),
  });
}

export const useAddBooking = (tenantId: string | null) =>
  useBookingChange(tenantId, live.addBooking);
export const useCancelBooking = (tenantId: string | null) =>
  useBookingChange(tenantId, live.cancelBooking);
export const useMoveBooking = (tenantId: string | null) =>
  useBookingChange(tenantId, (tid, a: { bookingId: string; slot: string }) => live.moveBooking(tid, a.bookingId, a.slot));
export const useMarkNoShow = (tenantId: string | null) =>
  useBookingChange(tenantId, (tid, a: { bookingId: string; noShow: boolean }) => live.markNoShow(tid, a.bookingId, a.noShow));

/* ─── Sessions ──────────────────────────────────────────────────── */

export function useSessions(
  tenantId: string | null,
  filters: { user_id?: string; limit?: number } = {},
) {
  return useQuery<live.SessionsResponse>({
    queryKey: ["sessions", tenantId, filters],
    queryFn: () => src.sessions(tenantId!, filters),
    enabled: !!tenantId,
    staleTime: STALE.fast,
    refetchInterval: POLL.fast,
  });
}

export function useTranscript(
  tenantId: string | null,
  sessionId: string | null,
  opts?: Partial<UseQueryOptions<live.TranscriptResponse>>,
) {
  return useQuery<live.TranscriptResponse>({
    queryKey: ["transcript", tenantId, sessionId],
    queryFn: () => src.transcript(tenantId!, sessionId!),
    enabled: !!tenantId && !!sessionId,
    staleTime: STALE.med,
    ...opts,
  });
}

/* ─── Notifications ─────────────────────────────────────────────── */

export function useNotifications(
  tenantId: string | null,
  filters: { limit?: number; unread?: boolean } = {},
) {
  return useQuery<live.NotificationsResponse>({
    queryKey: ["notifications", tenantId, filters],
    queryFn: () => src.notifications(tenantId!, filters),
    enabled: !!tenantId,
    staleTime: STALE.fast,
    refetchInterval: POLL.fast,
  });
}

export function useMarkNotificationsRead(tenantId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => src.markRead(tenantId!, ids),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["notifications", tenantId] });
    },
  });
}

/* ─── Users ─────────────────────────────────────────────────────── */

export function useUsers(tenantId: string | null) {
  return useQuery<live.UsersResponse>({
    queryKey: ["users", tenantId],
    queryFn: () => src.users(tenantId!),
    enabled: !!tenantId,
    staleTime: STALE.med,
    refetchInterval: POLL.med,
  });
}

export function useUser(tenantId: string | null, userId: string | null) {
  return useQuery<live.UserDetail>({
    queryKey: ["user", tenantId, userId],
    queryFn: () => src.user(tenantId!, userId!),
    enabled: !!tenantId && !!userId,
    staleTime: STALE.med,
  });
}

/* ─── Agents (marketplace + installed) ──────────────────────────── */

export function useMarketplace(vertical?: string) {
  return useQuery<live.MarketplaceResponse>({
    queryKey: ["marketplace", vertical ?? "all"],
    queryFn: () => src.marketplace(vertical),
    staleTime: STALE.slow,
  });
}

export function useInstalledAgents(tenantId: string | null) {
  return useQuery<live.InstalledAgentsResponse>({
    queryKey: ["installed-agents", tenantId],
    queryFn: () => src.installed(tenantId!),
    enabled: !!tenantId,
    staleTime: STALE.med,
  });
}

export interface InstallVars {
  slug: string;
  config?: Record<string, unknown>;
}

export function useInstallAgent(tenantId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    // Accept either a bare slug (no-config install from onboarding) or the
    // full InstallVars object (config-carrying install from AgentsTab).
    mutationFn: (arg: string | InstallVars) => {
      const { slug, config } = typeof arg === "string" ? { slug: arg, config: undefined } : arg;
      return src.install(tenantId!, slug, config);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["installed-agents", tenantId] });
    },
  });
}

export function usePatchAgent(tenantId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, body }: { slug: string; body: { enabled?: boolean; config?: Record<string, unknown> } }) =>
      src.patch(tenantId!, slug, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["installed-agents", tenantId] });
    },
  });
}

export function useUninstallAgent(tenantId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (slug: string) => src.uninstall(tenantId!, slug),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["installed-agents", tenantId] });
    },
  });
}

/* ─── Business (location + address) ─────────────────────────────── */

export function useBusiness(tenantId: string | null) {
  return useQuery<live.Business>({
    queryKey: ["business", tenantId],
    queryFn: () => src.business(tenantId!),
    enabled: !!tenantId,
    staleTime: STALE.med,
    retry: false,
  });
}

export function usePatchBusiness(tenantId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: live.BusinessPatch) => src.patchBusiness(tenantId!, body),
    onSuccess: (updated) => {
      qc.setQueryData(["business", tenantId], updated);
    },
  });
}

export function useOwnPhotos(tenantId: string | null) {
  return useQuery<live.OwnPhotos>({
    queryKey: ["own-photos", tenantId],
    queryFn: () => live.listOwnPhotos(tenantId!),
    enabled: !!tenantId,
  });
}

/** Add or remove one of the owner's photos. The page the customer sees is
 *  fetched again, so the editor's preview shows the change. */
function usePhotoChange<A>(tenantId: string | null, fn: (tenantId: string, arg: A) => Promise<live.OwnPhotos>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (arg: A) => fn(tenantId!, arg),
    onSuccess: (photos) => {
      qc.setQueryData(["own-photos", tenantId], photos);
      void qc.invalidateQueries({ queryKey: ["storefront", tenantId] });
    },
  });
}

export const useAddOwnPhoto = (tenantId: string | null) => usePhotoChange(tenantId, live.addOwnPhoto);
export const useRemoveOwnPhoto = (tenantId: string | null) => usePhotoChange(tenantId, live.removeOwnPhoto);

export function usePeople(tenantId: string | null) {
  return useQuery<live.People>({
    queryKey: ["people", tenantId],
    queryFn: () => live.getPeople(tenantId!),
    enabled: !!tenantId,
  });
}

export function useSetPeople(tenantId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (emails: string[]) => live.putPeople(tenantId!, emails),
    onSuccess: (people) => qc.setQueryData(["people", tenantId], people),
  });
}

export function useFaqs(tenantId: string | null) {
  return useQuery<live.Faq[]>({
    queryKey: ["faqs", tenantId],
    queryFn: () => live.getFaqs(tenantId!),
    enabled: !!tenantId,
    staleTime: STALE.med,
    retry: false,
  });
}

export function usePutFaqs(tenantId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (faqs: live.Faq[]) => live.putFaqs(tenantId!, faqs),
    onSuccess: (saved) => qc.setQueryData(["faqs", tenantId], saved),
  });
}

export function useSetPublished(tenantId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (published: boolean) => live.setPublished(tenantId!, published),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["business", tenantId] });
    },
  });
}

export function useDeleteUserData(tenantId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => live.deleteUserData(tenantId!, userId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["users", tenantId] });
    },
  });
}
