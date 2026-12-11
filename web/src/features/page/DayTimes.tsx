/**
 * DayTimes: pick a day, then one of the business's free times on it.
 *
 *   Day    [Today 8] [Wed 9] [Thu 10] [Fri 11] [Sat 12] [Later]
 *   Time   10:00 AM   10:30 AM   (11:00 AM, struck out)
 *
 * The times are the business's real ones: its schedule, less what is already
 * booked and what has passed by its own clock (`useSlots`). A customer books
 * with this on the page, and the business uses the same thing on its
 * dashboard to add a booking or move one.
 *
 * As everywhere on the page, text styles sit on spans inside buttons.
 */
import { useEffect, useRef, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { addDays, format } from "date-fns";
import { CalendarDays } from "lucide-react";

import type { DaySlots } from "@/lib/api/storefront";
import { cn } from "@/lib/cn";

import { clockOf, dayLong, dayMonth, say, useLang, weekdayShort } from "./lang";

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-bp-ink focus-visible:ring-offset-2";
const LABEL = "text-[13px] leading-[18px] font-medium text-bp-ink-2";
const CHIP = "flex h-14 w-[58px] flex-none flex-col items-center justify-center rounded-[12px] border p-0";

interface Props {
  /** yyyy-MM-dd */
  date: string;
  onDate: (date: string) => void;
  /** That day's times, from `useSlots`. */
  slots: UseQueryResult<DaySlots>;
  /** The picked time, as the slots endpoint gave it. */
  slot: string | null;
  onSlot: (slot: string) => void;
}

export default function DayTimes({ date, onDate, slots, slot, onSlot }: Props) {
  // Read once, so the row of days does not shift under a finger at midnight.
  const [now] = useState(() => new Date());
  const days = Array.from({ length: 5 }, (_, i) => addDays(now, i));
  const later = useRef<HTMLInputElement>(null);
  const isLater = !days.some((d) => format(d, "yyyy-MM-dd") === date);
  const day = new Date(`${date}T00:00:00`);
  const times = slots.data?.slots ?? [];
  const lang = useLang();
  // On a phone the row of days scrolls; a later day that was just picked is
  // brought into view so the customer sees which day they are on.
  useEffect(() => {
    if (isLater) later.current?.parentElement?.scrollIntoView({ block: "nearest", inline: "end" });
  }, [isLater, date]);

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <span className={LABEL}>{say(lang, "day")}</span>
        <div className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
          {days.map((d, i) => {
            const iso = format(d, "yyyy-MM-dd");
            const on = iso === date;
            return (
              <button
                key={iso}
                type="button"
                aria-pressed={on}
                aria-label={dayLong(lang, d)}
                onClick={() => onDate(iso)}
                className={cn(CHIP, FOCUS, on ? "border-bp-ink bg-bp-ink" : "border-bp-edge bg-white hover:bg-bp-ground")}
              >
                <span className={cn("text-[12px] leading-4", on ? "text-white" : "text-bp-ink-2")}>
                  {i === 0 ? say(lang, "today") : weekdayShort(lang, d)}
                </span>
                <span className={cn("text-[17px] leading-[22px] font-semibold tabular-nums", on ? "text-white" : "text-bp-ink")}>
                  {format(d, "d")}
                </span>
              </button>
            );
          })}
          {/* Any day after those: the device's own calendar. */}
          <button
            type="button"
            aria-pressed={isLater}
            aria-label={isLater ? say(lang, "pickAnother", { day: dayLong(lang, day) }) : say(lang, "pickLater")}
            onClick={() => {
              const input = later.current;
              if (!input) return;
              if (typeof input.showPicker === "function") input.showPicker();
              else input.focus();
            }}
            className={cn(CHIP, FOCUS, "relative", isLater ? "border-bp-ink bg-bp-ink" : "border-bp-edge bg-white hover:bg-bp-ground")}
          >
            {isLater ? (
              <>
                <span className="text-[12px] leading-4 text-white">{dayMonth(lang, day)}</span>
                <span className="text-[15px] leading-[22px] font-semibold text-white">{weekdayShort(lang, day)}</span>
              </>
            ) : (
              <>
                <CalendarDays className="size-[18px] text-bp-ink-2" aria-hidden />
                <span className="text-[12px] leading-4 text-bp-ink-2">{say(lang, "later")}</span>
              </>
            )}
            <input
              ref={later}
              type="date"
              tabIndex={-1}
              aria-hidden
              min={format(addDays(now, 1), "yyyy-MM-dd")}
              value={isLater ? date : ""}
              onChange={(e) => e.target.value && onDate(e.target.value)}
              className="pointer-events-none absolute bottom-0 left-0 size-px opacity-0"
            />
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className={LABEL}>{say(lang, "timeOn", { day: dayLong(lang, day) })}</span>
        {slots.isLoading ? (
          <div className="grid grid-cols-3 gap-2" aria-busy>
            {[0, 1, 2].map((i) => <span key={i} className="h-11 rounded-[12px] bg-bp-ground" />)}
          </div>
        ) : slots.isError ? (
          <p className="m-0 text-[14px] leading-5 text-bp-ink-2">
            {say(lang, "timesFailed")}{" "}
            <button type="button" className={cn("underline underline-offset-2", FOCUS)} onClick={() => void slots.refetch()}>
              {say(lang, "tryAgain")}
            </button>
          </p>
        ) : times.length === 0 ? (
          <p className="m-0 text-[14px] leading-5 text-bp-ink-2">
            {say(lang, date === format(now, "yyyy-MM-dd") ? "noTimesToday" : "noTimesDay")}
          </p>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {times.map((s) => {
              const label = clockOf(new Date(s.time));
              const taken = s.left <= 0;
              const on = s.time === slot;
              return (
                <button
                  key={s.time}
                  type="button"
                  disabled={taken}
                  aria-pressed={taken ? undefined : on}
                  aria-label={taken ? say(lang, "alreadyBooked", { time: label }) : label}
                  onClick={() => onSlot(s.time)}
                  className={cn(
                    "flex h-11 items-center justify-center rounded-[12px] border p-0",
                    FOCUS,
                    taken ? "cursor-not-allowed border-bp-ground bg-bp-ground"
                      : on ? "border-bp-ink bg-bp-ink"
                      : "border-bp-edge bg-white hover:bg-bp-ground",
                  )}
                >
                  <span
                    className={cn(
                      "text-[15px] leading-5 tabular-nums",
                      taken ? "font-medium text-[#6B7078] line-through" : on ? "font-semibold text-white" : "font-medium text-bp-ink",
                    )}
                  >
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
