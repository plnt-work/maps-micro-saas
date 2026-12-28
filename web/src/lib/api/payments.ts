/**
 * Payments client — deposit settlement.
 *
 * The booking saga returns a Stripe `client_secret` inside the chat's
 * `collect_deposit` action; the browser confirms the card with Stripe's
 * Payment Element and then calls `settleDeposit` so the server verifies the
 * intent really succeeded and confirms the booking. Same-origin (Vite proxies
 * /v1 → uvicorn in dev).
 */

/** Whether this server can take a card payment at all. */
export async function paymentsOn(): Promise<boolean> {
  const r = await fetch("/v1/payments/config");
  if (!r.ok) return false;
  return Boolean((await r.json()).enabled);
}

export interface SettleResponse {
  status: string;
  payment_status: string;
  booking_id: string;
}

export async function settleDeposit(
  tenantId: string,
  bookingId: string,
): Promise<SettleResponse> {
  const r = await fetch("/v1/payments/settle-deposit", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ tenant_id: tenantId, booking_id: bookingId }),
  });
  if (!r.ok) throw new Error(`settleDeposit ${r.status}`);
  return r.json();
}
