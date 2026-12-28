/**
 * The day of a booking: one week at a time, the whole month on a tap of its
 * name. Picking a day in the month folds it back to that day's week, so the
 * times stay close. Days before today or after `last` cannot be picked; days
 * the shop is closed are struck through. Weeks start on Sunday, as phone
 * calendars in India do.
 */
import { useState } from "react";
import {
  addDays, addMonths, eachDayOfInterval, endOfMonth, endOfWeek, format,
  isSameDay, isSameMonth, startOfDay, startOfMonth, startOfWeek,
} from "date-fns";

import { Ico } from "@/features/map/icons";

import { dayLong, monthYear, say, weekdayShort, type Lang } from "./lang";

interface Props {
  lang: Lang;
  /** The picked day, yyyy-MM-dd. */
  value: string;
  onPick: (iso: string) => void;
  closed: (d: Date) => boolean;
  /** The last day that can be booked. */
  last: Date;
}

export default function DayPick({ lang, value, onPick, closed, last }: Props) {
  const today = startOfDay(new Date());
  const picked = new Date(`${value}T12:00:00`);
  const [month, setMonth] = useState(false);
  // A day inside the week or month on show.
  const [at, setAt] = useState(picked);

  const first = month ? startOfWeek(startOfMonth(at)) : startOfWeek(at);
  const end = month ? endOfWeek(endOfMonth(at)) : endOfWeek(at);
  const days = eachDayOfInterval({ start: first, end });
  const canBack = (month ? startOfMonth(at) : startOfWeek(at)) > today;
  const canOn = (month ? endOfMonth(at) : endOfWeek(at)) < last;
  const go = (n: number) => setAt((d) => (month ? addMonths(d, n) : addDays(d, 7 * n)));

  return (
    <div className="cal">
      <div className="cal-head">
        <button className="cal-month" type="button" aria-expanded={month} onClick={() => { setMonth(!month); setAt(picked); }}
          aria-label={`${monthYear(lang, at)}. ${say(lang, month ? "oneWeek" : "wholeMonth")}`}>
          <span>{monthYear(lang, at)}</span>
          <Ico name="chevron" size={16} sw={2.4} style={{ transform: `rotate(${month ? 180 : 0}deg)`, transition: "transform 200ms var(--ease-out)" }} />
        </button>
        <button className="cal-step" type="button" aria-label={say(lang, "calBack")} disabled={!canBack} onClick={() => go(-1)}>
          <Ico name="back" size={18} sw={2.4} />
        </button>
        <button className="cal-step" type="button" aria-label={say(lang, "calOn")} disabled={!canOn} onClick={() => go(1)}>
          <Ico name="back" size={18} sw={2.4} style={{ transform: "rotate(180deg)" }} />
        </button>
      </div>
      <div className="cal-grid" role="group" aria-label={say(lang, "day")}>
        {days.slice(0, 7).map((d) => <span key={`w${d.getDay()}`} className="cal-wd" aria-hidden>{weekdayShort(lang, d)}</span>)}
        {days.map((d) => {
          const iso = format(d, "yyyy-MM-dd");
          // A day of the month before or after, in the whole month's grid.
          if (month && !isSameMonth(d, at)) return <span key={iso} aria-hidden />;
          const shut = closed(d);
          const out = d < today || d > last;
          const on = isSameDay(d, picked);
          return (
            <button key={iso} type="button" disabled={out || shut} aria-pressed={on}
              className={["cal-d", on && "on", isSameDay(d, today) && "now", shut && !out && "shut", out && "out"].filter(Boolean).join(" ")}
              aria-label={`${dayLong(lang, d)}${shut ? `, ${say(lang, "closed")}` : ""}`}
              onClick={() => { onPick(iso); setMonth(false); setAt(d); }}>
              {d.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}
