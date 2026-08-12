/**
 * Reservations client — the customer "Your bookings" return loop.
 *
 * Reads the chat-saga bookings (surface/reservations.py) keyed off the email
 * captured at booking time; lets a customer cancel (which refunds a deposit).
 * Public endpoints — same-origin fetch, no auth header.
 */
export interface Reservation {
  tenant_id: string;
  booking_id: string;
  business_name: string;
  slot: string;
  party_size?: number | null;
  status: string;
  deposit_cents?: number | null;
  payment_status?: string | null;
  currency?: string | null;
}

export async function getReservations(email: string): Promise<Reservation[]> {
  const r = await fetch(`/v1/reservations?email=${encodeURIComponent(email)}`);
  if (!r.ok) throw new Error(`reservations ${r.status}`);
  return ((await r.json()).reservations ?? []) as Reservation[];
}

export async function cancelReservation(
  tenantId: string,
  bookingId: string,
  email: string,
): Promise<{ status: string; refunded: boolean }> {
  const r = await fetch(
    `/v1/reservations/${encodeURIComponent(tenantId)}/${encodeURIComponent(bookingId)}/cancel`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    },
  );
  if (!r.ok) throw new Error(`cancel ${r.status}`);
  return r.json();
}
