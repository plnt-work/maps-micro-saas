/**
 * YourBookings — the customer return loop. A header button (shown once the
 * customer has an email on file) that opens a dialog of their upcoming
 * bookings across every business, each cancellable (refunds the deposit).
 * Which bookings are theirs is the server's call (this browser's guest cookie
 * or a Google session); the email only decides whether the button shows.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import {
  getReservations,
  cancelReservation,
  type Reservation,
} from "@/lib/api/reservations";

function slotLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit",
  });
}

function money(cents?: number | null, currency?: string | null): string | null {
  if (!cents) return null;
  const sym = (currency ?? "inr").toLowerCase() === "inr" ? "₹" : "";
  return `${sym}${(cents / 100).toLocaleString("en-IN")}`;
}

export default function YourBookings({ email }: { email: string | null }) {
  const [open, setOpen] = useState(false);
  if (!email) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-[12.5px] font-medium
                     border border-paper-500 text-ink-700 hover:bg-paper-200 transition-colors"
        >
          <CalendarClock className="size-3.5" />
          <span className="hidden sm:inline">Your bookings</span>
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Your bookings</DialogTitle>
        </DialogHeader>
        {open && <BookingsList />}
      </DialogContent>
    </Dialog>
  );
}

function BookingsList() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["reservations"],
    queryFn: getReservations,
    staleTime: 10_000,
  });

  if (q.isLoading) {
    return <div className="py-6 text-center text-[13px] text-ink-100">Loading…</div>;
  }
  if (q.isError) {
    return <div className="py-6 text-center text-[13px] text-rust">Couldn't load your bookings.</div>;
  }
  const items = q.data ?? [];
  if (items.length === 0) {
    return (
      <div className="py-6 text-center text-[13px] text-ink-100">
        No upcoming bookings — pick a place on the map to book one.
      </div>
    );
  }
  return (
    <ul className="flex flex-col gap-2 max-h-[60vh] overflow-y-auto">
      {items.map((r) => (
        <BookingRow
          key={`${r.tenant_id}:${r.booking_id}`}
          r={r}
          onChanged={() => qc.invalidateQueries({ queryKey: ["reservations"] })}
        />
      ))}
    </ul>
  );
}

function BookingRow({
  r,
  onChanged,
}: {
  r: Reservation;
  onChanged: () => void;
}) {
  const cancel = useMutation({
    mutationFn: () => cancelReservation(r.tenant_id, r.booking_id),
    onSuccess: onChanged,
  });
  const deposit = money(r.deposit_cents, r.currency);
  const paid = r.payment_status === "paid";

  return (
    <li className="rounded-lg border border-paper-500/70 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[13.5px] font-medium text-ink-700 truncate">{r.business_name}</div>
          <div className="text-[12.5px] text-ink-200">{slotLabel(r.slot)}</div>
          <div className="mt-0.5 text-[11.5px] text-ink-100">
            {r.party_size ? `Party of ${r.party_size}` : "Booking"}
            {deposit ? ` · ${deposit} deposit${paid ? " held" : ""}` : ""}
            {r.status === "pending_payment" ? " · awaiting payment" : ""}
          </div>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={cancel.isPending || cancel.isSuccess}
          onClick={() => cancel.mutate()}
        >
          {cancel.isSuccess ? "Cancelled" : cancel.isPending ? "Cancelling…" : "Cancel"}
        </Button>
      </div>
      {cancel.isSuccess && cancel.data?.refunded && (
        <div className="mt-1.5 text-[11.5px] text-green-700">Deposit refunded.</div>
      )}
      {cancel.isError && (
        <div className="mt-1.5 text-[11.5px] text-rust">Couldn't cancel — try again.</div>
      )}
    </li>
  );
}
