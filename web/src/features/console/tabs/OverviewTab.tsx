/**
 * Overview: the first page of the owner's dashboard.
 *
 *   [ Page views ][ Button presses ][ Bookings ][ Chats ]   this week
 *   [ Coming up: the next bookings, who and when             ]
 *   [ Last 30 days: bars for views, bookings or chats         ]
 *   [ What people press        ][ Most booked                 ]
 *
 * Every number comes from GET /stats (and /overview for what needs a
 * human). A business with nothing yet sees zeros and what to do next, never
 * made up figures.
 */
import { useState } from "react";
import { format } from "date-fns";
import { CalendarDays, Eye, MessageSquareText, MousePointerClick, type LucideIcon } from "lucide-react";

import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/cn";
import type { Business, StatsResponse, StatsWeek } from "@/lib/api/admin-v2";
import { useBusiness, useOverview, useStats } from "@/lib/queries/admin";
import { pageLinkWords } from "@/lib/tenant";
import { Btn, FOCUS } from "@/features/page/editor/controls";

import PageHeader from "../PageHeader";
import type { ConsoleTab } from "../ConsoleShell";
import { Empty, Loading, Problem, Row, Rows, Section, Segmented } from "../parts";
import { count, happened, statusWord, when, who } from "../words";

interface Props {
  tenantId: string;
  onNavigate: (t: ConsoleTab, open?: Record<string, string>) => void;
}

const CARD = "rounded-[12px] border border-bp-line bg-white";

type Series = "views" | "bookings" | "chats";
const SERIES: { id: Series; label: string; unit: string }[] = [
  { id: "views", label: "Page views", unit: "page views" },
  { id: "bookings", label: "Bookings", unit: "bookings" },
  { id: "chats", label: "Chats", unit: "chats" },
];

const TAPS: { id: keyof StatsResponse["taps"]; label: string }[] = [
  { id: "book", label: "Book" },
  { id: "call", label: "Call" },
  { id: "directions", label: "Directions" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "ask", label: "Ask a question" },
  { id: "link", label: "Links" },
];

/** "3 more than last week" / "2 fewer than last week" / "Same as last week". */
function against(now: number, before: number): string {
  if (now === before) return before === 0 ? "None last week either" : "Same as last week";
  const by = Math.abs(now - before);
  return `${by} ${now > before ? "more" : "fewer"} than last week`;
}

export default function OverviewTab({ tenantId, onNavigate }: Props) {
  const statsQ = useStats(tenantId);
  const overviewQ = useOverview(tenantId);
  const bizQ = useBusiness(tenantId);
  const [series, setSeries] = useState<Series>("views");

  const s = statsQ.data;
  const attention = overviewQ.data?.needs_attention ?? [];
  const pressed = s ? TAPS.map((t) => ({ ...t, n: s.taps[t.id] })).filter((t) => t.n > 0).sort((a, b) => b.n - a.n) : [];
  const mostPressed = Math.max(1, ...pressed.map((t) => t.n));
  const quiet = !!s && s.views.every((v) => v === 0);

  const stat = (key: keyof StatsWeek, label: string, Icon: LucideIcon) => (
    <div className={cn(CARD, "flex items-start justify-between gap-3 p-5 max-sm:p-4")}>
      <div className="min-w-0">
        <div className="text-[14px] leading-5 font-medium text-bp-ink-2">{label}</div>
        <div className="mt-1 text-[30px] leading-9 font-semibold tabular-nums">
          {s ? s.this_week[key].toLocaleString() : <Skeleton className="h-9 w-12" />}
        </div>
        <div className="mt-1 text-[13px] leading-[18px] text-bp-ink-2">
          {s ? against(s.this_week[key], s.last_week[key]) : "This week"}
        </div>
      </div>
      <span aria-hidden className="grid size-9 flex-none place-items-center rounded-[10px] bg-bp-ground max-sm:hidden">
        <Icon className="size-[18px] text-bp-ink-2" />
      </span>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Overview"
        description={`Today, ${format(new Date(), "EEEE d MMMM")}. The numbers are for the last 7 days.`}
      />

      <GoLive biz={bizQ.data} onNavigate={onNavigate} />

      {statsQ.isError && (
        <Section><Problem onRetry={() => void statsQ.refetch()}>Your numbers did not load.</Problem></Section>
      )}

      <div className="grid grid-cols-2 gap-4 max-sm:gap-3 xl:grid-cols-4">
        {stat("views", "Page views", Eye)}
        {stat("taps", "Button presses", MousePointerClick)}
        {stat("bookings", "Bookings", CalendarDays)}
        {stat("chats", "Chats", MessageSquareText)}
      </div>

      <Section
        title="Coming up"
        note={s ? (s.upcoming_total ? `${count(s.upcoming_total, "booking")} from here on` : undefined) : undefined}
        action={<Btn className="h-9 flex-none px-3" onClick={() => onNavigate("reservations")}>All bookings</Btn>}
      >
        {!s ? (
          <Loading />
        ) : s.upcoming.length === 0 ? (
          <Empty>Nobody is booked from here on. A new booking shows here the moment it is made.</Empty>
        ) : (
          <Rows>
            {s.upcoming.slice(0, 5).map((b) => (
              <Row
                key={b.booking_id}
                title={who(b.name)}
                note={b.service || undefined}
                meta={when(b.slot)}
                metaNote={b.status === "confirmed" ? undefined : statusWord(b.status)}
                onOpen={() => onNavigate("reservations", { booking: b.booking_id })}
              />
            ))}
          </Rows>
        )}
      </Section>

      <Section
        title="Last 30 days"
        action={<Segmented label="What the bars count" options={SERIES} value={series} onChange={setSeries} />}
      >
        <div className="px-5 pt-4 pb-5">
          {s ? (
            <Bars days={s.days} values={s[series]} unit={SERIES.find((o) => o.id === series)!.unit} />
          ) : (
            <Skeleton className="h-44 w-full" />
          )}
          {quiet && (
            <p className="m-0 mt-4 border-t border-bp-line pt-4 text-[15px] leading-[22px] text-bp-ink-2">
              Nobody has opened your page yet. Share its link where your customers already are:{" "}
              <span className="font-medium text-bp-ink">{pageLinkWords(tenantId)}</span>
            </p>
          )}
        </div>
      </Section>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Section title="What people press" note="On your page, in the last 7 days.">
          {!s ? (
            <Loading rows={2} />
          ) : pressed.length === 0 ? (
            <Empty>Nothing was pressed on your page this week.</Empty>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-3 px-5 py-4">
              {pressed.map((t) => (
                <li key={t.id} className="flex flex-col gap-1.5">
                  <div className="flex items-baseline justify-between text-[15px] leading-5">
                    <span>{t.label}</span>
                    <span className="font-medium tabular-nums">{t.n}</span>
                  </div>
                  <span aria-hidden className="h-1 rounded-full bg-bp-fill">
                    <span className="block h-full rounded-full bg-bp-ink" style={{ width: `${(t.n / mostPressed) * 100}%` }} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Most booked" note="What customers book with you.">
          {!s ? (
            <Loading rows={2} />
          ) : s.top_services.length === 0 ? (
            <Empty>Add your services to your page and customers pick one when they book. The ones picked most show here.</Empty>
          ) : (
            <Rows>
              {s.top_services.map((t) => (
                <Row key={t.name} title={t.name} meta={count(t.count, "booking")} />
              ))}
            </Rows>
          )}
        </Section>
      </div>

      {attention.length > 0 && (
        <Section title="Needs you">
          <Rows>
            {attention.map((a, i) => (
              <Row key={i} title={a.detail} wrap metaNote={happened(a.ts)} />
            ))}
          </Rows>
        </Section>
      )}
    </div>
  );
}

/** One bar per day, tallest day full height. A day with nothing keeps a faint
 *  stub so the row of days still reads as a row. */
function Bars({ days, values, unit }: { days: string[]; values: number[]; unit: string }) {
  const max = Math.max(1, ...values);
  const total = values.reduce((a, b) => a + b, 0);
  const best = values.indexOf(Math.max(...values));
  const label = (iso: string) => format(new Date(`${iso}T00:00:00`), "d MMM");
  return (
    <div>
      <p className="m-0 text-[14px] leading-5 text-bp-ink-2">
        <span className="text-[15px] font-medium text-bp-ink tabular-nums">{total.toLocaleString()}</span> {unit}
        {total > 0 && `, most on ${label(days[best])} (${values[best].toLocaleString()})`}
      </p>
      <div
        role="img"
        aria-label={`${total} ${unit} in the last ${days.length} days`}
        className="mt-3 flex h-40 items-end gap-[3px]"
      >
        {values.map((v, i) => (
          <div key={days[i]} title={`${label(days[i])}: ${v}`} className="flex h-full min-w-0 flex-1 items-end">
            <div
              className={cn("w-full rounded-t-[3px]", v ? "bg-bp-ink" : "bg-bp-fill")}
              style={{ height: v ? `${Math.max(3, (v / max) * 100)}%` : "2px" }}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-[13px] leading-[18px] text-bp-ink-2 tabular-nums">
        <span>{label(days[0])}</span>
        <span>{label(days[Math.floor(days.length / 2)])}</span>
        <span>Today</span>
      </div>
    </div>
  );
}

/** Why the business is not on the map yet, and the one step that fixes it. */
function GoLive({ biz, onNavigate }: { biz?: Business; onNavigate: (t: ConsoleTab) => void }) {
  if (!biz) return null;
  const claim = biz.verification ?? "unverified";
  const verified = claim === "verified";
  if (verified && biz.published) return null;
  const waiting = claim === "review";
  return (
    <div className={cn(CARD, "flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4")}>
      <span aria-hidden className="size-2 flex-none rounded-full bg-[#B45F06]" />
      <div className="min-w-0 flex-1">
        <div className="text-[15px] leading-5 font-medium">
          {verified
            ? "Your claim is approved. Go live to be on the map."
            : waiting
              ? "We are checking that this business is yours"
              : claim === "declined"
                ? "We could not confirm that this business is yours"
                : "Customers cannot see your page yet"}
        </div>
        <div className="text-[13px] leading-[18px] text-bp-ink-2">
          {verified
            ? "Your page opens from its link. Customers cannot find it on the map until you go live."
            : waiting
              ? "It usually takes a day, and we email you when it is done. Until then only you can open your page."
              : claim === "declined"
                ? "Your page stays hidden from customers."
                : "Show that the business is yours. Until then only you can open your page."}
        </div>
      </div>
      <button
        type="button"
        onClick={() => onNavigate("settings")}
        className={cn("flex h-11 flex-none items-center rounded-[10px] bg-bp-ink px-4 hover:bg-black", FOCUS)}
      >
        <span className="text-[15px] leading-5 font-semibold text-white">
          {verified ? "Go live" : waiting || claim === "declined" ? "See where it stands" : "Show it is yours"}
        </span>
      </button>
    </div>
  );
}
