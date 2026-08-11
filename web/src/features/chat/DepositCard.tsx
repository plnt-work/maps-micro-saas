/**
 * DepositCard — inline Stripe Payment Element for a no-show deposit.
 *
 * Rendered when a booking turn returns a `collect_deposit` action. The card
 * data is handled entirely by Stripe's Element (this app never sees it); on a
 * successful confirmation we call the server's settle-deposit endpoint, which
 * verifies the intent and confirms the booking.
 *
 * The publishable key + client_secret arrive in the action payload, so no
 * config round-trip is needed. `loadStripe` is memoized per key.
 */
import { useMemo, useState } from "react";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";

import { Button } from "@/components/ui/Button";
import { settleDeposit } from "@/lib/api/payments";

export interface DepositAction {
  kind: "collect_deposit";
  booking_id: string;
  business_name: string;
  slot: string;
  client_secret: string;
  publishable_key: string;
  amount_cents: number;
  currency: string;
}

const _stripeCache = new Map<string, Promise<Stripe | null>>();
function stripeFor(pk: string): Promise<Stripe | null> {
  if (!_stripeCache.has(pk)) _stripeCache.set(pk, loadStripe(pk));
  return _stripeCache.get(pk)!;
}

function formatAmount(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: currency.toUpperCase(),
      maximumFractionDigits: 0,
    }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(0)} ${currency.toUpperCase()}`;
  }
}

export default function DepositCard({
  action,
  tenantId,
  onConfirmed,
}: {
  action: DepositAction;
  tenantId: string;
  onConfirmed: (bookingId: string) => void;
}) {
  const stripePromise = useMemo(
    () => (action.publishable_key ? stripeFor(action.publishable_key) : null),
    [action.publishable_key],
  );

  if (!stripePromise || !action.client_secret) {
    return (
      <div className="rounded-lg border border-paper-500/60 p-3 text-[12.5px] text-ink-100">
        Deposit setup is unavailable right now — no payment was taken.
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-paper-500/60 p-3">
      <div className="text-[12.5px] font-medium text-ink-700 mb-2">
        {formatAmount(action.amount_cents, action.currency)} refundable deposit ·{" "}
        {action.business_name}
      </div>
      <Elements stripe={stripePromise} options={{ clientSecret: action.client_secret }}>
        <DepositForm
          bookingId={action.booking_id}
          tenantId={tenantId}
          onConfirmed={onConfirmed}
        />
      </Elements>
    </div>
  );
}

function DepositForm({
  bookingId,
  tenantId,
  onConfirmed,
}: {
  bookingId: string;
  tenantId: string;
  onConfirmed: (bookingId: string) => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const pay = async () => {
    if (!stripe || !elements) return;
    setBusy(true);
    setError(null);
    // Confirm the card without a full-page redirect where possible.
    const { error: confirmErr } = await stripe.confirmPayment({
      elements,
      redirect: "if_required",
    });
    if (confirmErr) {
      setError(confirmErr.message ?? "Payment failed — try again.");
      setBusy(false);
      return;
    }
    try {
      const res = await settleDeposit(tenantId, bookingId);
      if (res.status === "confirmed") {
        setDone(true);
        onConfirmed(bookingId);
      } else {
        setError("Payment went through but the booking didn't confirm — contact the venue.");
      }
    } catch {
      setError("Payment succeeded but we couldn't confirm the booking — please retry.");
    }
    setBusy(false);
  };

  if (done) {
    return (
      <div className="text-[12.5px] text-green-700 font-medium">
        ✓ Deposit received — your booking is confirmed.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      <PaymentElement />
      {error && <div className="text-[12px] text-rust">{error}</div>}
      <Button size="sm" onClick={pay} disabled={!stripe || busy}>
        {busy ? "Processing…" : "Pay deposit & confirm"}
      </Button>
    </div>
  );
}
