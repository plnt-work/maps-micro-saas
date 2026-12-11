/**
 * Operator: the claims waiting for a person at the service to check them.
 *
 *   Claims to check
 *     Bakasur Pizza Kitchen                    Baner, Pune
 *     Claimed by  aditi@example.com
 *     Reachable at  owner@bakasur.com
 *     [ Open the Google listing ]  [ Approve ]  Decline
 *
 * Approving a claim is what puts a business in front of customers, so each
 * one comes with the Google listing to check it against: the number to ring
 * is the one Google shows, never one the claimer typed in here.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/AlertDialog";
import AppNav from "@/components/AppNav";
import { cn } from "@/lib/cn";
import { AdminError, decideClaim, listClaims, type Claim } from "@/api/admin";
import PageHeader from "@/features/console/PageHeader";
import { Empty, Fact, LinkBtn, Loading, Problem, Section } from "@/features/console/parts";
import { happened } from "@/features/console/words";
import { Btn, FOCUS } from "@/features/page/editor/controls";

const LINK = "font-medium text-bp-ink underline underline-offset-2";

export default function Operator() {
  const qc = useQueryClient();
  const claimsQ = useQuery({ queryKey: ["claims"], queryFn: listClaims, retry: false, refetchInterval: 60_000 });
  const decide = useMutation({
    mutationFn: (d: { claim: Claim; approve: boolean }) => decideClaim(d.claim.tenant_id, d.approve),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["claims"] }),
  });
  // The decision being confirmed.
  const [asking, setAsking] = useState<{ claim: Claim; approve: boolean } | null>(null);
  const refused = claimsQ.error instanceof AdminError && claimsQ.error.status === 401;
  const claims = claimsQ.data ?? [];

  return (
    <div className="grid h-full grid-rows-[auto_1fr] bg-bp-ground font-page text-[15px] text-bp-ink">
      <AppNav />
      <main className="overflow-y-auto">
        <div className="mx-auto flex max-w-[760px] flex-col gap-4 px-4 py-6">
          <PageHeader
            title="Claims to check"
            description="A business reaches customers only after its claim is approved here."
          />

          {claimsQ.isLoading ? (
            <Section><Loading /></Section>
          ) : refused ? (
            <Section>
              <Empty>
                This page is for the people who run the service.{" "}
                <Link to="/onboard" className={cn("rounded-[4px]", FOCUS)}><span className={LINK}>Sign in</span></Link>
              </Empty>
            </Section>
          ) : claimsQ.isError ? (
            <Section><Problem onRetry={() => void claimsQ.refetch()}>The claims did not load.</Problem></Section>
          ) : claims.length === 0 ? (
            <Section><Empty>No claim is waiting. A new one shows here when an owner confirms their address.</Empty></Section>
          ) : (
            <>
              <p className="m-0 px-1 text-[14px] leading-5 text-bp-ink-2">
                Before you approve one, open its Google listing, ring the number shown there, and ask whether
                the person below may run its page.
              </p>
              {claims.map((c) => (
                <Section key={c.tenant_id} title={c.name} note={c.address || "No address given"}>
                  <div className="flex flex-col gap-3 px-5 py-4">
                    <Fact label="Claimed by">{c.owner_email}</Fact>
                    <Fact label="Reachable at">{c.contact}</Fact>
                    <Fact label="Asked">{happened(c.asked_at)}</Fact>
                    {c.same_place.length > 0 && (
                      <p role="note" className="m-0 rounded-[10px] bg-[#FDF3E7] px-3.5 py-2.5 text-[14px] leading-5">
                        {c.same_place.length === 1 ? "Another claim says" : "Other claims say"} it is this same
                        place: {c.same_place.join(", ")}. Approve one of them at most.
                      </p>
                    )}
                    {!c.maps_url && (
                      <p className="m-0 text-[14px] leading-5 text-bp-ink-2">
                        This business is not on Google Maps. Check it another way before you approve.
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      {c.maps_url && <LinkBtn href={c.maps_url} external>Open the Google listing</LinkBtn>}
                      <Btn kind="solid" disabled={decide.isPending} onClick={() => setAsking({ claim: c, approve: true })}>
                        Approve
                      </Btn>
                      <Btn kind="danger" className="px-2" disabled={decide.isPending} onClick={() => setAsking({ claim: c, approve: false })}>
                        Decline
                      </Btn>
                      <Link
                        to={`/console?tenant=${encodeURIComponent(c.tenant_id)}&internal=true`}
                        className={cn("ml-auto rounded-[4px]", FOCUS)}
                      >
                        <span className="text-[14px] leading-5 text-bp-ink-2 underline underline-offset-2">Open its dashboard</span>
                      </Link>
                    </div>
                  </div>
                </Section>
              ))}
              {decide.isError && <p role="alert" className="m-0 px-1 text-[14px] leading-5">That did not save. Try again.</p>}
            </>
          )}
        </div>
      </main>

      <AlertDialog open={!!asking} onOpenChange={(open) => !open && setAsking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {asking?.approve ? "Approve" : "Decline"} {asking?.claim.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {asking?.approve
                ? `${asking.claim.owner_email} will run its page, and customers will be able to open it and book.`
                : `Its page stays hidden from customers, and ${asking?.claim.owner_email} is told.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (asking) decide.mutate(asking);
                setAsking(null);
              }}
            >
              {asking?.approve ? "Approve" : "Decline"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
