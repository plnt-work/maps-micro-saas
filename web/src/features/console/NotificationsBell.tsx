/**
 * NotificationsBell: what has happened since the owner last looked.
 *
 * A notice about a booking is written here from who booked and for when
 * ("Asha Kulkarni booked", "Wednesday 9 December, 10:30 AM"), and opens that
 * booking. The server's own wording names a booking by its id, which tells
 * an owner nothing, so it is used only for notices with no booking behind
 * them.
 */
import { useState } from "react";
import { Bell } from "lucide-react";

import { cn } from "@/lib/cn";
import type { NotificationEntry } from "@/lib/api/admin-v2";
import { useMarkNotificationsRead, useNotifications } from "@/lib/queries/admin";
import { FOCUS } from "@/features/page/editor/controls";

import { Empty, Panel, Row, Rows } from "./parts";
import { happened, when } from "./words";

/** What happened to a booking, said about the person. */
const DID: Record<string, string> = {
  booking_confirmed: "booked",
  booking_cancelled: "cancelled their booking",
  booking_compensated: "could not be booked",
  booking_reminder: "was sent a reminder",
};

function said(n: NotificationEntry): { title: string; note: string } {
  const did = DID[n.kind];
  if (n.booking && did) {
    return {
      title: `${n.booking.name || "A customer"} ${did}`,
      note: `${n.kind === "booking_compensated" ? "They asked for" : "For"} ${when(n.booking.slot)}${n.data.refunded ? ". Their deposit was returned." : ""}`,
    };
  }
  return { title: n.title, note: n.booking ? when(n.booking.slot) : n.body };
}

export default function NotificationsBell({
  tenantId, onOpenBooking,
}: { tenantId: string | null; onOpenBooking: (bookingId: string) => void }) {
  const [open, setOpen] = useState(false);
  const { data } = useNotifications(tenantId, { limit: 50 });
  const markRead = useMarkNotificationsRead(tenantId);

  const notices = data?.notifications ?? [];
  const unread = data?.unread_count ?? 0;

  /** Closing the list is having read it. */
  const close = () => {
    setOpen(false);
    const ids = notices.filter((n) => !n.read).map((n) => n.id);
    if (ids.length > 0) markRead.mutate(ids);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={unread > 0 ? `What is new, ${unread} unread` : "What is new"}
        className={cn("relative grid size-9 place-items-center rounded-full hover:bg-bp-ground", FOCUS)}
      >
        <Bell className="size-5 text-bp-ink-2" aria-hidden />
        {unread > 0 && (
          <span className="absolute top-0 right-0 grid h-4 min-w-4 place-items-center rounded-full bg-bp-ink px-1 ring-2 ring-white">
            <span className="text-[10px] leading-none font-semibold text-white">{unread > 99 ? "99+" : unread}</span>
          </span>
        )}
      </button>

      <Panel open={open} onClose={close} title="What is new" note={unread > 0 ? `${unread} you have not seen` : "You have seen everything"}>
        <div className="-mx-5 -my-5">
          {notices.length === 0 ? (
            <Empty>Nothing yet. New bookings and cancellations are listed here as they happen.</Empty>
          ) : (
            <Rows>
              {notices.map((n) => {
                const { title, note } = said(n);
                const bookingId = n.booking ? String(n.data.booking_id ?? "") : "";
                return (
                  <Row
                    key={n.id}
                    lead={<span aria-hidden className={cn("size-2 flex-none rounded-full", n.read ? "bg-transparent" : "bg-bp-ink")} />}
                    title={title}
                    note={note}
                    wrap
                    metaNote={happened(n.ts)}
                    muted={n.read}
                    onOpen={bookingId ? () => { close(); onOpenBooking(bookingId); } : undefined}
                  />
                );
              })}
            </Rows>
          )}
        </div>
      </Panel>
    </>
  );
}
