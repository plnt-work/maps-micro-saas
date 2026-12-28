/**
 * DepositCard: Stripe's card form for a deposit that holds a booked time.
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

import { clockOf, dayLong, say, useLang } from "@/features/page/lang";
import { settleDeposit } from "@/lib/api/payments";
import { money } from "@/lib/format";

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

export default function DepositCard({
  action,
  tenantId,
  onConfirmed,
}: {
  action: DepositAction;
  tenantId: string;
  onConfirmed: (bookingId: string) => void;
}) {
  const lang = useLang();
  const stripePromise = useMemo(
    () => (action.publishable_key ? stripeFor(action.publishable_key) : null),
    [action.publishable_key],
  );

  if (!stripePromise || !action.client_secret) {
    return <p className="alert">{say(lang, "depositOff")}</p>;
  }

  const amount = money(action.amount_cents, action.currency);
  const when = action.slot ? new Date(action.slot) : null;
  return (
    <div className="card" style={{ background: "var(--bg)", display: "flex", flexDirection: "column", gap: 10 }}>
      <p className="t-head">{say(lang, "depositNote", { amount })}</p>
      <p className="t-foot">{[action.business_name, when && `${dayLong(lang, when)}, ${clockOf(when)}`].filter(Boolean).join(", ")}</p>
      <Elements stripe={stripePromise} options={{ clientSecret: action.client_secret }}>
        <DepositForm bookingId={action.booking_id} tenantId={tenantId} amount={amount} name={action.business_name} onConfirmed={onConfirmed} />
      </Elements>
      <p className="t-foot">{say(lang, "paidThroughStripe", { name: action.business_name })}</p>
    </div>
  );
}

function DepositForm({
  bookingId,
  tenantId,
  amount,
  name,
  onConfirmed,
}: {
  bookingId: string;
  tenantId: string;
  amount: string;
  name: string;
  onConfirmed: (bookingId: string) => void;
}) {
  const lang = useLang();
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pay = async () => {
    if (!stripe || !elements) return;
    setBusy(true);
    setError(null);
    // Confirm the card without a full-page redirect where possible.
    const { error: confirmErr } = await stripe.confirmPayment({ elements, redirect: "if_required" });
    if (confirmErr) {
      setError(confirmErr.message ?? say(lang, "payFailed"));
      setBusy(false);
      return;
    }
    try {
      const res = await settleDeposit(tenantId, bookingId);
      if (res.status === "confirmed") onConfirmed(bookingId);
      else setError(say(lang, "payNotConfirmed", { name }));
    } catch {
      setError(say(lang, "payNotConfirmed", { name }));
    }
    setBusy(false);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <PaymentElement />
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="btn primary wide" type="button" onClick={() => void pay()} disabled={!stripe || busy}>
        {busy ? say(lang, "paying") : say(lang, "payAmount", { amount })}
      </button>
    </div>
  );
}
