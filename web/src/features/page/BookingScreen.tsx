/**
 * BookingScreen: booking a time from the business page.
 *
 *   ←  Book an appointment
 *      Sanjeevani Acupressure Clinic
 *   For    Acupressure session, 45 minutes, ₹400        Change
 *   Day    [Today 8] [Wed 9] [Thu 10] [Fri 11] [Sat 12]
 *   Time   10:00 AM   10:30 AM   (11:00 AM, struck out)
 *   The business asks: your name and phone number, then the owner's own questions
 *   [ Book Thursday, 5:45 PM ]
 *
 * The day and time are picked with `DayTimes`, from the business's real
 * times. The booking goes over the chat socket as one `book` frame and comes
 * back as one reply. No model reads or writes anything on the way, so this
 * works when the chat agent cannot.
 *
 * As in BusinessPage, text styles sit on spans inside buttons, and inputs
 * take their type from the root.
 */
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { ArrowLeft, CalendarPlus, Check, Navigation } from "lucide-react";

import DepositCard, { type DepositAction } from "@/features/chat/DepositCard";
import IdentityGate from "@/features/chat/IdentityGate";
import type { BookRequest, Status, TimelineItem } from "@/features/chat/useWsChat";
import type { StorefrontAgent, StorefrontBusiness } from "@/lib/api/storefront";
import { cn } from "@/lib/cn";
import { calendarUrl } from "@/lib/format";
import { useSlots } from "@/lib/queries/storefront";

import DayTimes from "./DayTimes";
import { clockOf, dayLong, given, refusal, say, useLang, weekday } from "./lang";
import { directionsHref, located } from "./rules";
import type { PageDoc, ServiceItem } from "./types";

interface Props {
  tenantId: string;
  business: StorefrontBusiness;
  page: PageDoc;
  /** The agent that takes this business's bookings. */
  agent: StorefrontAgent;
  /** The service whose row the customer tapped on the page, if any. */
  about?: string;
  status: Status;
  items: TimelineItem[];
  /** The socket's last error; a refused booking arrives here. */
  error: string | null;
  email: string | null;
  onEmail: (email: string) => void;
  /** Send the booking. False when the socket is not open. */
  onBook: (req: BookRequest) => boolean;
  onBack: () => void;
}

type Outcome =
  | { kind: "booking_confirmed"; slot: string; booking_id: string; at: number }
  | { kind: "booking_failed"; reason: string; at: number }
  | (DepositAction & { at: number });

/** The outcome of the booking sent when the timeline was `from` items long. */
function outcomeAfter(items: TimelineItem[], from: number): Outcome | null {
  for (let i = items.length - 1; i >= from; i--) {
    const it = items[i];
    if (it.kind !== "reply" || it.reply.role !== "say") continue;
    const a = (it.reply.content as { action?: Record<string, unknown> | null }).action;
    if (!a) continue;
    if (a.kind === "booking_confirmed") {
      return { kind: "booking_confirmed", slot: String(a.slot ?? ""), booking_id: String(a.booking_id ?? ""), at: i };
    }
    if (a.kind === "booking_failed") return { kind: "booking_failed", reason: String(a.reason ?? ""), at: i };
    if (a.kind === "collect_deposit") return { ...(a as unknown as DepositAction), at: i };
  }
  return null;
}

function money(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency", currency: currency.toUpperCase(), maximumFractionDigits: 0,
    }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(0)} ${currency.toUpperCase()}`;
  }
}

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-bp-ink focus-visible:ring-offset-2";
const INPUT =
  "h-12 w-full min-w-0 rounded-[12px] border border-bp-edge bg-white px-3.5 outline-none " +
  "placeholder:text-bp-ink-2/70 focus-visible:border-bp-ink focus-visible:ring-2 focus-visible:ring-bp-ink/15";
const LABEL = "text-[13px] leading-[18px] font-medium";

export default function BookingScreen({
  tenantId, business, page, agent, about, status, items, error, email, onEmail, onBook, onBack,
}: Props) {
  const lang = useLang();
  const book = page.actions.find((a) => a.type === "book");
  const questions = book?.type === "book" ? book.questions : [];
  const title = given(lang, book?.label ?? "Book");
  const services = useMemo<ServiceItem[]>(
    () => page.sections.flatMap((s) => (s.type === "services" && s.on ? s.data.items : [])),
    [page.sections],
  );

  const [date, setDate] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [picked, setPicked] = useState<string | null>(null);
  const [service, setService] = useState(about ?? "");
  const [choosing, setChoosing] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [askEmail, setAskEmail] = useState(false);
  const [offline, setOffline] = useState(false);
  // How long the timeline was when the booking was sent; its outcome is the
  // first booking reply after that.
  const [sent, setSent] = useState<number | null>(null);

  const outcome = sent === null ? null : outcomeAfter(items, sent);
  const refused = sent !== null && !outcome ? error : null;
  const pending = sent !== null && !outcome && !refused;
  const failure = outcome?.kind === "booking_failed"
    ? refusal(lang, outcome.reason)
    : refused ? refusal(lang, refused)
    : offline ? say(lang, "notConnected") : null;

  // The times are fetched each time the screen or the day is opened, and
  // again once this customer's booking settles either way.
  const slotsQ = useSlots(tenantId, agent.slug, date);
  const qc = useQueryClient();
  const settledAt = outcome?.at;
  useEffect(() => {
    if (settledAt !== undefined) void qc.invalidateQueries({ queryKey: ["slots", tenantId] });
  }, [settledAt, qc, tenantId]);
  // A picked time that has since been taken is no longer picked.
  const slot = picked && (slotsQ.data?.slots ?? []).some((s) => s.time === picked && s.left > 0) ? picked : null;

  const missing = questions.find((q) => q.required && !(answers[q.label] ?? "").trim());
  // A number someone could be rung on: eight digits or more.
  const phoneOk = phone.replace(/\D/g, "").length >= 8;
  const ready = !!slot && !!name.trim() && phoneOk && !missing && !pending;

  const send = () => {
    if (!slot) return;
    const ok = onBook({
      slot,
      agent: agent.slug,
      name: name.trim(),
      phone: phone.trim(),
      service: service || undefined,
      answers: questions
        .map((q) => ({ label: q.label, answer: (answers[q.label] ?? "").trim() }))
        .filter((a) => a.answer),
    });
    setOffline(!ok);
    setSent(ok ? items.length : null);
  };

  const shell = (body: React.ReactNode, footer?: React.ReactNode) => (
    <div
      className="flex min-h-0 flex-1 flex-col bg-white font-page text-[15px] leading-5 text-bp-ink"
    >
      <div className="flex h-14 flex-none items-center gap-1 px-2">
        <button
          type="button"
          onClick={onBack}
          aria-label={say(lang, "backTo", { name: business.name })}
          className={cn("grid size-11 place-items-center rounded-full hover:bg-bp-ground", FOCUS)}
        >
          <ArrowLeft className="size-5" aria-hidden />
        </button>
        <div className="flex min-w-0 flex-col">
          <h1 className="m-0 truncate text-[17px] leading-[22px] font-semibold tracking-normal">{title}</h1>
          <span className="truncate text-[13px] leading-[18px] text-bp-ink-2">{business.name}</span>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-[18px] overflow-y-auto px-5 pt-2 pb-5">{body}</div>
      {footer && <div className="flex flex-none flex-col gap-2 border-t border-bp-line px-5 pt-3 pb-4">{footer}</div>}
    </div>
  );

  /* ─── booked ─── */
  if (outcome?.kind === "booking_confirmed") {
    const when = new Date(outcome.slot);
    const cal = calendarUrl(business.name, outcome.slot, business.address);
    return shell(
      <div className="flex flex-col gap-4 pt-4">
        <span className="grid size-12 place-items-center rounded-full bg-bp-ink">
          <Check className="size-6 text-white" strokeWidth={2.4} aria-hidden />
        </span>
        <div className="flex flex-col gap-1" role="status">
          <h2 className="m-0 text-[22px] leading-7 font-bold tracking-normal [font-stretch:90%]">
            {say(lang, "bookedFor", { day: dayLong(lang, when), time: clockOf(when) })}
          </h2>
          <p className="m-0 text-[15px] leading-[22px] text-bp-ink-2">
            {business.name}
            {service ? `, ${service}` : ""}. {say(lang, "bookingNumber", { id: outcome.booking_id })}
          </p>
          {email && (
            <p className="m-0 text-[15px] leading-[22px] text-bp-ink-2">
              {say(lang, "changeOrCancel")}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {cal && (
            <LinkButton href={cal} icon={<CalendarPlus className="size-[18px]" aria-hidden />}>{say(lang, "addToCalendar")}</LinkButton>
          )}
          {located(business) && (
            <LinkButton href={directionsHref(business)} icon={<Navigation className="size-[18px]" aria-hidden />}>{say(lang, "directions")}</LinkButton>
          )}
        </div>
      </div>,
      <MainButton onClick={onBack}>{say(lang, "backTo", { name: business.name })}</MainButton>,
    );
  }

  /* ─── a deposit is due ─── */
  if (outcome?.kind === "collect_deposit") {
    return shell(
      <div className="flex flex-col gap-3 pt-2">
        <p className="m-0 text-[15px] leading-[22px]">
          {say(lang, "depositIntro", { name: business.name })}
        </p>
        <DepositCard action={outcome} tenantId={tenantId} onConfirmed={() => {}} />
      </div>,
    );
  }

  /* ─── the form ─── */
  const chosen = services.find((s) => s.name === service);
  return shell(
    <>
      {failure && (
        <p role="alert" className="m-0 rounded-[12px] bg-[#FDF3E7] px-3.5 py-3 text-[14px] leading-5">
          {say(lang, "failed", { reason: failure })}
        </p>
      )}

      {services.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className={cn(LABEL, "text-bp-ink-2")}>{say(lang, "forWhat")}</span>
          <div className="flex min-h-12 items-center justify-between gap-2.5 rounded-[12px] border border-bp-line py-1 pr-1.5 pl-3.5">
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-[15px] leading-5 font-medium">{chosen?.name ?? say(lang, "nothingPicked")}</span>
              {chosen && (chosen.note || chosen.price) && (
                <span className="truncate text-[13px] leading-[18px] text-bp-ink-2 tabular-nums">
                  {[chosen.note, chosen.price].filter(Boolean).join(", ")}
                </span>
              )}
            </span>
            <button
              type="button"
              aria-expanded={choosing}
              onClick={() => setChoosing((c) => !c)}
              className={cn("flex h-11 flex-none items-center rounded-[10px] px-2", FOCUS)}
            >
              <span className="text-[14px] leading-5 font-semibold underline underline-offset-2">
                {say(lang, chosen ? "change" : "choose")}
              </span>
            </button>
          </div>
          {choosing && (
            <ul className="m-0 flex list-none flex-col p-0">
              {services.map((s, i) => (
                <li key={i} className="border-b border-bp-line">
                  <button
                    type="button"
                    aria-pressed={s.name === service}
                    onClick={() => { setService(s.name); setChoosing(false); }}
                    className={cn("flex min-h-12 w-full items-center justify-between gap-3 bg-transparent px-3.5 py-1.5 text-left hover:bg-bp-ground/60", FOCUS)}
                  >
                    <span className={cn("text-[15px] leading-5", s.name === service ? "font-semibold" : "font-medium")}>{s.name}</span>
                    <span className="flex-none text-[14px] leading-5 text-bp-ink-2 tabular-nums">{s.price}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <DayTimes
        date={date}
        onDate={(d) => { setDate(d); setPicked(null); }}
        slots={slotsQ}
        slot={slot}
        onSlot={setPicked}
      />

      <div className="flex flex-col gap-3">
        <div className="flex flex-col">
          <h2 className="m-0 text-[16px] leading-[22px] font-semibold tracking-normal">{say(lang, "asks", { name: business.name })}</h2>
          <span className="text-[13px] leading-[18px] text-bp-ink-2">{say(lang, "answersGo")}</span>
        </div>
        <label className="flex flex-col gap-1">
          <span className={LABEL}>{say(lang, "yourName")}</span>
          <input
            type="text"
            autoComplete="name"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={INPUT}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL}>{say(lang, "phone")}</span>
          <input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            maxLength={20}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className={INPUT}
          />
          <span className="text-[13px] leading-[18px] text-bp-ink-2">{say(lang, "phoneWhy", { name: business.name })}</span>
        </label>
        {questions.map((q) => (
          <label key={q.label} className="flex flex-col gap-1">
            <span className={LABEL}>
              {q.label}
              {!q.required && <span className="font-normal text-bp-ink-2"> {say(lang, "optional")}</span>}
            </span>
            <input
              type="text"
              maxLength={300}
              value={answers[q.label] ?? ""}
              onChange={(e) => setAnswers((a) => ({ ...a, [q.label]: e.target.value }))}
              className={INPUT}
            />
          </label>
        ))}
      </div>
    </>,
    <>
      {askEmail && !email && (
        <IdentityGate
          onEmail={(e) => { setAskEmail(false); onEmail(e); send(); }}
          onCancel={() => setAskEmail(false)}
          allowGuest={agent.allow_guest !== false}
        />
      )}
      <MainButton disabled={!ready || status !== "connected"} onClick={() => (email ? send() : setAskEmail(true))}>
        {pending ? say(lang, "booking")
          : slot ? say(lang, "bookAt", { day: weekday(lang, new Date(slot)), time: clockOf(new Date(slot)) })
          : say(lang, "pickTime")}
      </MainButton>
      <span className="text-center text-[13px] leading-[18px] text-bp-ink-2">
        {status !== "connected" ? say(lang, "connecting")
          : slot && !name.trim() ? say(lang, "addName")
          : slot && !phoneOk ? say(lang, "addPhone")
          : slot && missing ? say(lang, "answerTo", { q: missing.label })
          : slotsQ.data && slotsQ.data.deposit_cents > 0
            ? say(lang, "depositNote", { amount: money(slotsQ.data.deposit_cents, slotsQ.data.currency) })
            : say(lang, "noPayment")}
      </span>
      {/* Said before the booking is sent, with the notice one press away. */}
      <span className="text-center text-[13px] leading-[18px] text-bp-ink-2">
        {say(lang, "detailsGo", { name: business.name })}{" "}
        <a href="/privacy" target="_blank" rel="noopener noreferrer" className={cn("rounded-[4px]", FOCUS)}>
          <span className="underline underline-offset-2">{say(lang, "howUsed")}</span>
        </a>
      </span>
    </>,
  );
}

function MainButton({
  disabled, onClick, children,
}: { disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn("flex h-[52px] items-center justify-center rounded-[12px] bg-bp-ink px-3 enabled:hover:bg-black disabled:opacity-45", FOCUS)}
    >
      <span className="truncate text-[17px] leading-[22px] font-semibold text-white">{children}</span>
    </button>
  );
}

function LinkButton({ href, icon, children }: { href: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn("flex h-12 items-center rounded-[12px] border border-bp-edge bg-white px-4 hover:bg-bp-ground", FOCUS)}
    >
      <span className="flex items-center gap-1.5 text-[15px] leading-5 font-medium text-bp-ink">{icon}{children}</span>
    </a>
  );
}
