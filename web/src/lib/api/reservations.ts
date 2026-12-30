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
  /** confirmed, pending_payment, cancelled or no_show. */
  status: string;
  /** Still ahead by the business's clock, and not cancelled. */
  upcoming: boolean;
  /** The service picked on the page, when one was. */
  service?: string;
  address?: string;
  lat?: number | null;
  lng?: number | null;
  place_id?: string;
  /** A sample shop for trying plnt: its place id is a real business's, and
   *  the booking never reached it. */
  sample?: boolean;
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

/** What a business wrote back in its chat to this browser's person. */
export interface ShopReply {
  id: string;
  /** Unix seconds. */
  ts: number;
  text: string;
}

export async function getReplies(tenantId: string): Promise<ShopReply[]> {
  const r = await fetch(`/v1/reservations/replies/${encodeURIComponent(tenantId)}`);
  if (!r.ok) throw new Error(`replies ${r.status}`);
  return ((await r.json()).replies ?? []) as ShopReply[];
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

/** Move a booking this browser made to another free time. */
export async function moveReservation(tenantId: string, bookingId: string, slot: string): Promise<void> {
  const r = await fetch(
    `/v1/reservations/${encodeURIComponent(tenantId)}/${encodeURIComponent(bookingId)}/move`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slot }) },
  );
  if (!r.ok) {
    let detail = "";
    try {
      detail = String((await r.json()).detail ?? "");
    } catch {
      // no body to read
    }
    throw new Error(detail || `move ${r.status}`);
  }
}
