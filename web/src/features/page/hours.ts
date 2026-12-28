/**
 * Opening hours for the business page: the open-now line on the sign and the
 * week table in "Hours and location".
 *
 * Open or closed is worked out here from the periods and the clock, not read
 * from Google's `open_now`: that flag is true for the moment Google answered,
 * and the answer is cached for days.
 */
import type { HoursPoint, StorefrontHours } from "../../lib/api/storefront";
import { say, weekday, weekdayShort, type Lang } from "./lang.ts";

const DAY = 24 * 60;
const WEEK = 7 * DAY;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** A date that falls on day `i` of the week (0 is Sunday), to ask the
 *  device's calendar for that day's name. 1 January 2023 was a Sunday. */
const aDay = (i: number) => new Date(2023, 0, 1 + i);

/** "Mon" in the customer's language. English keeps its own three letters,
 *  which are what the tests and the owner's editor read. */
const shortDay = (lang: Lang, i: number) => (lang === "en" ? DAYS[i] : weekdayShort(lang, aDay(i)));

const minuteOfWeek = (p: HoursPoint) => p.day * DAY + p.hour * 60 + (p.minute ?? 0);

/** Minute of the week (or of a day) → "8 PM", "8:30 PM". */
export function clock(m: number): string {
  const h = Math.floor((m % DAY) / 60);
  const min = m % 60;
  return `${h % 12 || 12}${min ? `:${String(min).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}

/** Where the business stands against the clock: open until `at`, or closed
 *  until `at` (minutes into the week). */
interface Standing { open: boolean; always: boolean; at: number; today: boolean }

function standing(hours: StorefrontHours | null | undefined, now: Date): Standing | null {
  const periods = (hours?.periods ?? []).filter((p) => p?.open);
  if (periods.length === 0) return null;
  if (periods.some((p) => !p.close)) return { open: true, always: true, at: 0, today: true };

  const t = now.getDay() * DAY + now.getHours() * 60 + now.getMinutes();
  let opensIn = WEEK;
  let opensAt = 0;
  for (const p of periods) {
    const open = minuteOfWeek(p.open);
    // A close at or before its open belongs to the next day (or next week).
    const length = (minuteOfWeek(p.close!) - open + WEEK) % WEEK || WEEK;
    const since = (t - open + WEEK) % WEEK;
    if (since < length) return { open: true, always: false, at: open + length, today: true };
    const until = (open - t + WEEK) % WEEK;
    if (until < opensIn) {
      opensIn = until;
      opensAt = open;
    }
  }
  return { open: false, always: false, at: opensAt, today: Math.floor(opensAt / DAY) === now.getDay() && opensIn < DAY };
}

/** Whether the business is open at this moment; null when it has no hours on
 *  file. */
export function isOpenNow(hours: StorefrontHours | null | undefined, now: Date = new Date()): boolean | null {
  return standing(hours, now)?.open ?? null;
}

/** "Open now, closes 8 PM" / "Closed now, opens Mon 10 AM"; null when the
 *  business has no hours on file. The viewer's own clock is used, so this is
 *  right for someone in the business's time zone. */
export function openLine(
  hours: StorefrontHours | null | undefined, now: Date = new Date(), lang: Lang = "en",
): string | null {
  const s = standing(hours, now);
  if (!s) return null;
  if (s.always) return say(lang, "open24");
  if (s.open) return say(lang, "openNow", { time: clock(s.at) });
  return say(lang, "closedNow", { when: `${s.today ? "" : `${shortDay(lang, Math.floor(s.at / DAY) % 7)} `}${clock(s.at)}` });
}

/** The open or closed line the way the map's card and the page's head show
 *  it: the word in its colour, then the rest. "Open" "until 9 PM"; "Closed."
 *  "Opens at 5 PM, in 10 minutes"; null when there are no hours on file. */
export function openParts(
  hours: StorefrontHours | null | undefined, now: Date = new Date(), lang: Lang = "en",
): { open: boolean; word: string; rest: string } | null {
  const s = standing(hours, now);
  if (!s) return null;
  if (s.always) return { open: true, word: say(lang, "open24"), rest: "" };
  if (s.open) return { open: true, word: say(lang, "openWord"), rest: say(lang, "untilTime", { time: clock(s.at) }) };
  const t = now.getDay() * DAY + now.getHours() * 60 + now.getMinutes();
  const wait = (s.at - t + WEEK) % WEEK;
  const rest = s.today
    ? say(lang, "opensAt", { time: clock(s.at) }) + (wait <= 60 ? `, ${say(lang, "inMinutes", { n: wait })}` : "")
    : say(lang, "opensDayAt", { day: shortDay(lang, Math.floor(s.at / DAY) % 7), time: clock(s.at) });
  return { open: false, word: say(lang, "closedWord"), rest };
}

export interface HoursRow {
  days: string;
  hours: string;
  closed: boolean;
}

/** Google writes a range with a dash and thin spaces ("10:00 AM", dash,
 *  "1:00 PM"); the page says "10 AM to 1 PM". */
function plain(text: string): string {
  return text
    .replace(/[\u2009\u202f\u00a0]/g, " ")
    .replace(/\s*[\u2013\u2014-]\s*/g, " to ")
    .replace(/:00/g, "")
    .trim();
}

/** The week as rows, days that keep the same hours folded into one
 *  ("Mon to Sat"). The lines read "Monday: " and then the hours, as Google
 *  writes them and as the server writes an owner's own hours; a line in any
 *  other form is shown as it came. */
export function weekRows(hours: StorefrontHours | null | undefined, lang: Lang = "en"): HoursRow[] {
  /** A day's name in the customer's language, long or short. */
  const named = (day: string, short: boolean) => {
    const i = DAY_NAMES.indexOf(day);
    if (i < 0 || lang === "en") return short ? day.slice(0, 3) : day;
    return short ? weekdayShort(lang, aDay(i)) : weekday(lang, aDay(i));
  };
  /** The hours of a day. English is the form they are kept in. */
  const told = (text: string, closed: boolean) =>
    lang === "en" ? text
      : closed ? say(lang, "closed")
      : text.replace(/(\S+(?: [AP]M)?) to (\S+(?: [AP]M)?)/g, (_all, a: string, b: string) => say(lang, "range", { a, b }));

  const rows: { first: string; last: string; text: string; closed: boolean; raw: boolean }[] = [];
  for (const line of hours?.weekday_descriptions ?? []) {
    const cut = line.indexOf(": ");
    if (cut < 0) {
      rows.push({ first: line, last: line, text: "", closed: false, raw: true });
      continue;
    }
    const day = line.slice(0, cut);
    const text = plain(line.slice(cut + 2));
    const prev = rows[rows.length - 1];
    if (prev && !prev.raw && prev.text === text && prev.text !== "") prev.last = day;
    else rows.push({ first: day, last: day, text, closed: /^closed$/i.test(text), raw: false });
  }
  const week = hours?.weekday_descriptions?.length === 7 && rows.length === 1 && rows[0].text !== "";
  return rows.map((r) => ({
    days: week ? say(lang, "everyDay")
      : r.raw ? r.first
      : r.first === r.last ? named(r.first, false)
      : say(lang, "range", { a: named(r.first, true), b: named(r.last, true) }),
    hours: told(r.text, r.closed),
    closed: r.closed,
  }));
}

/** A day's opening times as minutes after its midnight, in order: "10 AM
 *  to 1 PM, 5 to 8 PM" is [[600, 780], [1020, 1200]]. */
export function dayPeriods(hours: StorefrontHours | null | undefined, d: Date): [number, number][] {
  return (hours?.periods ?? [])
    .filter((p) => p?.open && p.open.day === d.getDay())
    .map((p): [number, number] => {
      const from = p.open.hour * 60 + (p.open.minute ?? 0);
      if (!p.close) return [from, DAY];
      const to = p.close.hour * 60 + (p.close.minute ?? 0);
      return [from, p.close.day === p.open.day ? to : to + DAY];
    })
    .sort((a, b) => a[0] - b[0]);
}
