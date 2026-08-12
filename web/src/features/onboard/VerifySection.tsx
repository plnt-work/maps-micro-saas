import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/Button";
import { Field, FieldInput, FieldLabel } from "@/components/ui/Field";
import { Skeleton } from "@/components/ui/Skeleton";
import { getBusiness } from "@/lib/api/admin-v2";
import { OnboardApiError, verifyConfirm, verifyStart } from "@/lib/api/onboard";

import { errText } from "./types";

/**
 * Ownership verification inside the wizard's final step. Publishing 409s
 * server-side until the merchant proves control of the business's contact
 * address via a one-time email code — surfacing the gate here means they
 * don't discover it later on the console's Publish card.
 */
export function VerifySection({ tenantId }: { tenantId: string }) {
  const qc = useQueryClient();
  const bizQ = useQuery({
    queryKey: ["onboard-business", tenantId],
    queryFn: () => getBusiness(tenantId),
    retry: false,
  });
  const status = bizQ.data?.verification ?? "unverified";

  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [devCode, setDevCode] = useState<string | null>(null);

  const invalidate = () =>
    qc.invalidateQueries({ queryKey: ["onboard-business", tenantId] });
  const start = useMutation({
    mutationFn: () => verifyStart(tenantId, email.trim()),
    onSuccess: (r) => {
      setDevCode(r.dev_code ?? null);
      invalidate();
    },
  });
  const confirm = useMutation({
    mutationFn: () => verifyConfirm(tenantId, code.trim()),
    onSuccess: invalidate,
  });

  if (bizQ.isLoading) return <Skeleton className="h-24" />;

  if (status === "verified") {
    return (
      <section className="rounded-md border border-paper-600 bg-white p-4">
        <p className="text-sm font-medium text-ink-700">Ownership verified</p>
        <p className="mt-1 text-sm text-ink-200">
          You're all set — publish your business from the dashboard whenever
          you're ready.
        </p>
      </section>
    );
  }

  // 429 = a code was already sent recently (cooldown) — the input stays up.
  const cooldown =
    start.error instanceof OnboardApiError && start.error.status === 429;
  const awaitingCode =
    start.data?.status === "pending" || status === "pending" || cooldown;

  return (
    <section className="flex flex-col gap-3 rounded-md border border-paper-600 bg-white p-4">
      <div>
        <p className="text-sm font-medium text-ink-700">Verify ownership</p>
        <p className="mt-1 text-sm text-ink-200">
          Before your business can go live on the map, prove you control it —
          we email a one-time code to your business contact address.
        </p>
      </div>
      <div className="flex items-end gap-2">
        <Field className="flex-1">
          <FieldLabel htmlFor="verify-email">Business contact email</FieldLabel>
          <FieldInput
            id="verify-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="owner@business.com"
          />
        </Field>
        <Button
          onClick={() => start.mutate()}
          disabled={!email.includes("@") || start.isPending}
        >
          {start.isPending ? "Sending…" : awaitingCode ? "Resend code" : "Send code"}
        </Button>
      </div>
      {start.isError && <p className="text-sm text-rust">{errText(start.error)}</p>}
      {devCode && (
        <p className="text-sm text-amber">
          Dev mode — code: <span className="font-mono">{devCode}</span>
        </p>
      )}
      {awaitingCode && (
        <div className="flex items-end gap-2">
          <Field className="flex-1">
            <FieldLabel htmlFor="verify-code">Enter code</FieldLabel>
            <FieldInput
              id="verify-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="6-digit code"
            />
          </Field>
          <Button
            onClick={() => confirm.mutate()}
            disabled={code.trim().length < 4 || confirm.isPending}
          >
            {confirm.isPending ? "Checking…" : "Verify"}
          </Button>
        </div>
      )}
      {confirm.isError && (
        <p className="text-sm text-rust">{errText(confirm.error)}</p>
      )}
    </section>
  );
}
