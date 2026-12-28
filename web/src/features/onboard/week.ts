/** A business's week as the owner edits it: day ("mon") to the times it is
 *  open, each "HH:MM" to "HH:MM". The server keeps it as `open_hours`. */
import type { WeekHours } from "../agents/AgentConfigForm";

export type { WeekHours };

export const DAYS: { key: string; name: string }[] = [
  { key: "mon", name: "Monday" }, { key: "tue", name: "Tuesday" }, { key: "wed", name: "Wednesday" },
  { key: "thu", name: "Thursday" }, { key: "fri", name: "Friday" }, { key: "sat", name: "Saturday" },
  { key: "sun", name: "Sunday" },
];

/** A starting week for a business nobody has told us about: Monday to
 *  Saturday, 10 to 7. The owner changes it before saving. */
export const USUAL_WEEK: WeekHours = Object.fromEntries(DAYS.slice(0, 6).map((d) => [d.key, [["10:00", "19:00"]]]));

const SUN_FIRST = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const hm = (h: number, m = 0) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;

/** Google's opening periods as the week the owner edits. */
export function weekFromGoogle(hours: unknown): WeekHours {
  const periods = (hours as { periods?: { open?: { day: number; hour: number; minute?: number }; close?: { hour: number; minute?: number } }[] } | null)?.periods ?? [];
  const week: WeekHours = {};
  for (const p of periods) {
    if (!p.open || !p.close) continue;
    const day = SUN_FIRST[p.open.day];
    if (!day) continue;
    (week[day] ??= []).push([hm(p.open.hour, p.open.minute), hm(p.close.hour, p.close.minute)]);
  }
  return week;
}
