import { test } from "node:test";
import assert from "node:assert/strict";

import { dayPeriods } from "../page/hours.ts";
import { weekFromGoogle } from "./week.ts";

// Google counts the week from Sunday (0); the owner's week is keyed "mon".
const SPLIT = {
  periods: [
    { open: { day: 1, hour: 10 }, close: { day: 1, hour: 13 } },
    { open: { day: 1, hour: 17, minute: 30 }, close: { day: 1, hour: 20 } },
    { open: { day: 0, hour: 9 }, close: { day: 0, hour: 12 } },
    { open: { day: 5, hour: 18 }, close: { day: 6, hour: 1 } },
  ],
};

test("Google's hours become the week the owner edits, day by day", () => {
  assert.deepEqual(weekFromGoogle(SPLIT), {
    mon: [["10:00", "13:00"], ["17:30", "20:00"]],
    sun: [["09:00", "12:00"]],
    fri: [["18:00", "01:00"]],
  });
  assert.deepEqual(weekFromGoogle(null), {});
});

test("a day's openings come in order, as minutes after its midnight", () => {
  const monday = new Date(2099, 0, 5);
  assert.deepEqual(dayPeriods(SPLIT, monday), [[600, 780], [1050, 1200]]);
  // Open past midnight: it closes the next day, after 24 hours of minutes.
  assert.deepEqual(dayPeriods(SPLIT, new Date(2099, 0, 9)), [[1080, 1500]]);
  assert.deepEqual(dayPeriods(SPLIT, new Date(2099, 0, 6)), []);
});
