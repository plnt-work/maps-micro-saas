/**
 * Bookings: who is coming, and what they told you.
 *
 *   [ Coming up | Earlier | Cancelled ]                 [ Add a booking ]
 *   Today
 *     5:30 PM   Asha Kulkarni                       >
 *               Knee pain therapy
 *   Tomorrow
 *     …
 *
 * A row opens the booking beside the list: the person, the time, how to reach
 * them and their answers to the questions on the page's Book button. From
 * there the business moves it to another free time, cancels it, or records
 * afterwards that the customer did not come. Add a booking is for someone who
 * rang or walked in: it goes into the same diary, so the page stops offering
 * that time. ?booking=<id> opens one directly; the overview and the bell link
 * here that way.
 */
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { format } from "date-fns";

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
import { cn } from "@/lib/cn";
import { RefusedError, type Booking } from "@/lib/api/admin-v2";
import {
  useAddBooking, useBookings, useBusiness, useCancelBooking, useMarkNoShow, useMoveBooking,
} from "@/lib/queries/admin";
import { useSlots } from "@/lib/queries/storefront";
import DayTimes from "@/features/page/DayTimes";
import { Btn, FieldInput, Labelled } from "@/features/page/editor/controls";

import PageHeader from "../PageHeader";
import {
  Avatar, Empty, Fact, LinkBtn, Loading, Panel, Problem, Row, Rows, Section, Segmented, Status,
} from "../parts";
import {
  answers, clock, count, dayName, depositLine, happened, phoneWords, serviceOf, standing, statusWord, when,
  whatsappHref, who,
} from "../words";

type View = "coming" | "earlier" | "cancelled";

const VIEWS: { id: View; label: string }[] = [
  { id: "coming", label: "Coming up" },
  { id: "earlier", label: "Earlier" },
  { id: "cancelled", label: "Cancelled" },
];

const NOTHING: Record<View, string> = {
  coming: "Nobody is booked from here on. A new booking shows here the moment it is made.",
  earlier: "No earlier bookings yet.",
  cancelled: "No booking has been cancelled.",
};

const SAID = "m-0 text-[14px] leading-5";

const at = (b: Booking) => new Date(b.slot).getTime();
const today = () => format(new Date(), "yyyy-MM-dd");

/** Why a change was refused, in the server's own words when it gave them. */
const why = (err: unknown) =>
  err instanceof RefusedError && err.detail ? err.detail : "That did not save. Check your connection and try again.";

/** The three views of the same list. A booking that stands is coming up or
 *  earlier by its time; one that was cancelled or failed is in neither. */
function sorted(all: Booking[]): Record<View, Booking[]> {
  const now = Date.now();
  const live = all.filter((b) => standing(b.status));
  return {
    coming: live.filter((b) => at(b) >= now).sort((a, b) => at(a) - at(b)),
    earlier: live.filter((b) => at(b) < now).sort((a, b) => at(b) - at(a)),
    cancelled: all.filter((b) => !standing(b.status)).sort((a, b) => at(b) - at(a)),
  };
}

/** Bookings already in time order, cut into days. */
function byDay(list: Booking[]): { day: string; items: Booking[] }[] {
  const out: { day: string; items: Booking[] }[] = [];
  for (const b of list) {
    const day = dayName(new Date(b.slot));
    const last = out[out.length - 1];
    if (last?.day === day) last.items.push(b);
    else out.push({ day, items: [b] });
  }
  return out;
}

export default function ReservationsTab({ tenantId }: { tenantId: string }) {
  const [view, setView] = useState<View>("coming");
  const [adding, setAdding] = useState(false);
  const [params, setParams] = useSearchParams();
  const openId = params.get("booking");
  const setOpenId = (id: string | null) => {
    if (id) params.set("booking", id);
    else params.delete("booking");
    setParams(params, { replace: true });
  };

  const { data, isLoading, isError, refetch } = useBookings(tenantId, { limit: 500 });
  const lists = useMemo(() => sorted(data?.bookings ?? []), [data]);
  const shown = lists[view];
  const open = data?.bookings.find((b) => b.booking_id === openId) ?? null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Bookings" description="Who is coming, and what they told you." />

      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Which bookings to show" options={VIEWS} value={view} onChange={setView} />
        {data && <span className="text-[14px] leading-5 text-bp-ink-2">{count(shown.length, "booking")}</span>}
        <Btn kind="solid" className="ml-auto" onClick={() => setAdding(true)}>Add a booking</Btn>
      </div>

      {isLoading ? (
        <Section><Loading /></Section>
      ) : isError ? (
        <Section><Problem onRetry={() => void refetch()}>Your bookings did not load.</Problem></Section>
      ) : shown.length === 0 ? (
        <Section>
          <Empty>
            {NOTHING[view]}
            {view === "coming" && lists.earlier.length > 0 && " The ones that have passed are under Earlier."}
          </Empty>
        </Section>
      ) : (
        byDay(shown).map((group) => (
          <div key={group.day} className="flex flex-col gap-2">
            <h2 className="m-0 px-1 text-[14px] leading-5 font-semibold tracking-normal">{group.day}</h2>
            <Section>
              <Rows>
                {group.items.map((b) => (
                  <Row
                    key={b.booking_id}
                    lead={
                      <span className={cn("w-[76px] flex-none text-[15px] leading-5 font-semibold tabular-nums", !standing(b.status) && "text-bp-ink-2")}>
                        {clock(new Date(b.slot))}
                      </span>
                    }
                    title={who(b.customer_name, b.customer_email)}
                    note={serviceOf(b.notes) || (b.party_size ? count(b.party_size, "person", "people") : undefined)}
                    meta={b.status === "confirmed" ? undefined : statusWord(b.status)}
                    muted={!standing(b.status)}
                    active={b.booking_id === openId}
                    onOpen={() => setOpenId(b.booking_id)}
                  />
                ))}
              </Rows>
            </Section>
          </div>
        ))
      )}

      {/* Keyed by the booking, so a move or a question in progress does not
          carry over to the next one opened. */}
      <OpenBooking key={open?.booking_id ?? "none"} tenantId={tenantId} booking={open} onClose={() => setOpenId(null)} />
      {adding && (
        <AddBooking
          tenantId={tenantId}
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            setView("coming");
          }}
        />
      )}
    </div>
  );
}

/* ───────────────────────────── one booking ────────────────────────── */

function OpenBooking({ tenantId, booking: b, onClose }: { tenantId: string; booking: Booking | null; onClose: () => void }) {
  const business = useBusiness(tenantId).data?.name ?? "";
  const cancel = useCancelBooking(tenantId);
  const move = useMoveBooking(tenantId);
  const mark = useMarkNoShow(tenantId);
  const [moving, setMoving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [date, setDate] = useState(today);
  const [picked, setPicked] = useState<string | null>(null);
  const slotsQ = useSlots(tenantId, undefined, date, "", true);

  const name = who(b?.customer_name, b?.customer_email);
  const first = name.split(" ")[0];
  const busy = cancel.isPending || move.isPending || mark.isPending;
  const failed = cancel.error ?? move.error ?? mark.error;
  // Read once, when the booking is opened.
  const [now] = useState(() => Date.now());
  const past = !!b && at(b) < now;

  const foot = !b || !standing(b.status) ? undefined : moving ? (
    <>
      <Btn
        kind="solid"
        className="flex-1"
        disabled={!picked || busy}
        onClick={() => picked && move.mutate({ bookingId: b.booking_id, slot: picked }, { onSuccess: () => setMoving(false) })}
      >
        {move.isPending ? "Moving" : picked ? `Move to ${when(picked)}` : "Pick the new time"}
      </Btn>
      <Btn disabled={busy} onClick={() => setMoving(false)}>Keep the time</Btn>
    </>
  ) : b.status === "no_show" ? (
    <Btn disabled={busy} onClick={() => mark.mutate({ bookingId: b.booking_id, noShow: false })}>They did come</Btn>
  ) : past ? (
    b.status === "confirmed" && (
      <Btn disabled={busy} onClick={() => mark.mutate({ bookingId: b.booking_id, noShow: true })}>They did not come</Btn>
    )
  ) : (
    <>
      <Btn disabled={busy} onClick={() => { setPicked(null); setMoving(true); }}>Move</Btn>
      <Btn kind="danger" className="px-2" disabled={busy} onClick={() => setAsking(true)}>Cancel booking</Btn>
    </>
  );

  return (
    <>
      <Panel
        open={!!b}
        onClose={onClose}
        lead={<Avatar name={b?.customer_name} email={b?.customer_email} />}
        title={name}
        note={b ? when(b.slot) : undefined}
        foot={foot || undefined}
      >
        {b && (
          <>
            {failed && <p role="alert" className={cn(SAID, "rounded-[10px] bg-[#FDF3E7] px-3.5 py-2.5")}>{why(failed)}</p>}
            {moving ? (
              <>
                <p className={cn(SAID, "text-bp-ink-2")}>
                  Pick the new time for {first}.
                  {b.customer_email ? " We email them the change." : " They left no email, so tell them yourself."}
                </p>
                <DayTimes date={date} onDate={(d) => { setDate(d); setPicked(null); }} slots={slotsQ} slot={picked} onSlot={setPicked} />
              </>
            ) : (
              <>
                <Status status={b.status} />
                <Reach booking={b} first={first} business={business} />
                <BookingFacts booking={b} />
              </>
            )}
          </>
        )}
      </Panel>

      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel the booking for {name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {b ? when(b.slot) : ""}. The time opens up for someone else.
              {b?.payment_status === "paid" && " Their deposit goes back to them."}
              {b?.customer_email ? " We email them that it is cancelled." : " They left no email, so tell them yourself."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setAsking(false);
                if (b) cancel.mutate(b.booking_id);
              }}
            >
              Cancel the booking
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** How to reach the customer: ring, message, or write. */
function Reach({ booking: b, first, business }: { booking: Booking; first: string; business: string }) {
  if (!b.customer_phone && !b.customer_email) return null;
  const hello = `Hello ${first}, this is ${business || "us"}, about your booking for ${when(b.slot)}.`;
  return (
    <div className="flex flex-wrap gap-2">
      {b.customer_phone && (
        <>
          <LinkBtn href={`tel:${b.customer_phone}`}>Call</LinkBtn>
          <LinkBtn href={whatsappHref(b.customer_phone, hello)} external>WhatsApp</LinkBtn>
        </>
      )}
      {b.customer_email && <LinkBtn href={`mailto:${b.customer_email}`}>Email</LinkBtn>}
    </div>
  );
}

/** Everything the business knows about one booking, in the order it is asked
 *  on the page: what for, the customer's answers, how to reach them. */
function BookingFacts({ booking: b }: { booking: Booking }) {
  const told = answers(b.notes);
  const deposit = depositLine(b.deposit_cents, b.payment_status, b.currency);
  return (
    <>
      {told.map((a, i) => (
        <Fact key={i} label={a.label || "Note"}>{a.value}</Fact>
      ))}
      {!!b.party_size && <Fact label="How many">{count(b.party_size, "person", "people")}</Fact>}
      {b.customer_phone && <Fact label="Phone">{phoneWords(b.customer_phone)}</Fact>}
      {b.customer_email && <Fact label="Email">{b.customer_email}</Fact>}
      {deposit && <Fact label="Deposit">{deposit}</Fact>}
      <Fact label="Booked on">{happened(b.created_at)}</Fact>
    </>
  );
}

/* ───────────────────────────── add a booking ──────────────────────── */

/** A booking the business takes itself, for someone who rang or walked in. */
function AddBooking({ tenantId, onClose, onAdded }: { tenantId: string; onClose: () => void; onAdded: () => void }) {
  const add = useAddBooking(tenantId);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [service, setService] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(today);
  const [picked, setPicked] = useState<string | null>(null);
  const slotsQ = useSlots(tenantId, undefined, date, "", true);
  const ready = !!picked && !!name.trim() && !add.isPending;

  return (
    <Panel
      open
      onClose={onClose}
      title="Add a booking"
      note="For someone who rang or walked in"
      foot={
        <Btn
          kind="solid"
          className="flex-1"
          disabled={!ready}
          onClick={() =>
            picked && add.mutate(
              { slot: picked, name: name.trim(), phone: phone.trim(), service: service.trim(), note: note.trim() },
              { onSuccess: onAdded },
            )
          }
        >
          {add.isPending ? "Adding" : picked ? `Book ${when(picked)}` : "Pick a time"}
        </Btn>
      }
    >
      {add.isError && <p role="alert" className={cn(SAID, "rounded-[10px] bg-[#FDF3E7] px-3.5 py-2.5")}>{why(add.error)}</p>}
      <Labelled label="Their name">
        <FieldInput spec={{ type: "text", label: "Their name", max: 80 }} value={name} onChange={(v) => setName(String(v))} />
      </Labelled>
      <Labelled label="Phone number" hint="So you can ring or message them. Leave it empty for a walk in.">
        <FieldInput spec={{ type: "text", label: "Phone number", max: 20 }} value={phone} onChange={(v) => setPhone(String(v))} />
      </Labelled>
      <Labelled label="What it is for" hint="A service, or the reason for the visit.">
        <FieldInput spec={{ type: "text", label: "What it is for", max: 80 }} value={service} onChange={(v) => setService(String(v))} />
      </Labelled>
      <DayTimes date={date} onDate={(d) => { setDate(d); setPicked(null); }} slots={slotsQ} slot={picked} onSlot={setPicked} />
      <Labelled label="Note">
        <FieldInput spec={{ type: "text", label: "Note", max: 300 }} value={note} onChange={(v) => setNote(String(v))} />
      </Labelled>
    </Panel>
  );
}
