/**
 * Reservations client — the customer "Your bookings" return loop.
 *
 * Reads the chat-saga bookings (surface/reservations.py) and lets a customer
 * cancel one (which refunds a deposit). The server decides whose bookings
 * these are from cookies it issued itself: this browser's httponly guest
 * cookie, or a Google session. Same-origin fetches carry both; nothing the
 * page could type (an email, a user id) is accepted as proof.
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

/**
 * This browser's chat user id. The first call also sets the guest cookie the
 * id is derived from; the chat socket must open under this id so that
 * bookings made in the chat belong to this browser.
 */
export async function getIdentity(): Promise<string> {
  const r = await fetch("/v1/reservations/identity");
  if (!r.ok) throw new Error(`identity ${r.status}`);
  return String((await r.json()).user_id ?? "");
}

export async function getReservations(): Promise<Reservation[]> {
  const r = await fetch("/v1/reservations");
  if (!r.ok) throw new Error(`reservations ${r.status}`);
  return ((await r.json()).reservations ?? []) as Reservation[];
}

export async function cancelReservation(
  tenantId: string,
  bookingId: string,
): Promise<{ status: string; refunded: boolean }> {
  const r = await fetch(
    `/v1/reservations/${encodeURIComponent(tenantId)}/${encodeURIComponent(bookingId)}/cancel`,
    { method: "POST" },
  );
  if (!r.ok) throw new Error(`cancel ${r.status}`);
  return r.json();
}
