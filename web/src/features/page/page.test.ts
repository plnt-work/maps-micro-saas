/// <reference types="node" />
/**
 * Run with `npm test` (Node's own runner; the files hold erasable types only).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { openLine, openParts, weekRows } from "./hours.ts";
import { actionBlocked, closedOn, partOf, phoneOk, reviewHref, sectionEmpty } from "./rules.ts";
import type { PageAction } from "./types.ts";

const day = (d: number, h: number, m = 0) => ({ day: d, hour: h, minute: m });
// 2026-12-07 is a Monday.
const at = (dayOfMonth: number, h: number, m = 0) => new Date(2026, 11, dayOfMonth, h, m);

// A clinic open Mon to Sat, 10 to 1 and 5 to 8; shut on Sunday.
const clinic = {
  periods: [1, 2, 3, 4, 5, 6].flatMap((d) => [
    { open: day(d, 10), close: day(d, 13) },
    { open: day(d, 17), close: day(d, 20) },
  ]),
};

test("open or closed comes from the periods and the clock", () => {
  assert.equal(openLine(clinic, at(7, 11, 30)), "Open now, closes 1 PM");
  assert.equal(openLine(clinic, at(7, 14)), "Closed now, opens 5 PM");
  assert.equal(openLine(clinic, at(7, 21)), "Closed now, opens Tue 10 AM");
  // Saturday night: Sunday is shut, so the next opening is Monday.
  assert.equal(openLine(clinic, at(12, 21)), "Closed now, opens Mon 10 AM");
  // Google's cached flag says open; the clock says it is 9 PM.
  assert.equal(openLine({ ...clinic, open_now: true }, at(7, 21)), "Closed now, opens Tue 10 AM");
});

test("a bar that closes after midnight is open at 1 AM the next day", () => {
  const bar = { periods: [{ open: day(6, 18), close: day(0, 2, 30) }] };
  assert.equal(openLine(bar, at(13, 1)), "Open now, closes 2:30 AM"); // Sunday 1 AM
  assert.equal(openLine(bar, at(13, 3)), "Closed now, opens Sat 6 PM");
});

test("no hours on file says nothing; no closing time is open all day", () => {
  assert.equal(openLine(null), null);
  assert.equal(openLine({ periods: [] }), null);
  assert.equal(openLine({ periods: [{ open: day(0, 0) }] }), "Open 24 hours");
});

test("days that keep the same hours fold into one row", () => {
  const rows = weekRows({
    weekday_descriptions: [
      ...["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map(
        (d) => `${d}: 10:00\u202fAM\u2009\u2013\u20091:00\u202fPM, 5:00\u2009\u2013\u20098:00\u202fPM`,
      ),
      "Sunday: Closed",
    ],
  });
  assert.deepEqual(rows, [
    { days: "Mon to Sat", hours: "10 AM to 1 PM, 5 to 8 PM", closed: false },
    { days: "Sunday", hours: "Closed", closed: true },
  ]);
  // A restaurant open all week, past midnight: one row, not "Mon to Sun".
  assert.deepEqual(
    weekRows({
      weekday_descriptions: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
        .map((d) => `${d}: 7:30\u202fAM\u2009\u2013\u200912:30\u202fAM`),
    }),
    [{ days: "Every day", hours: "7:30 AM to 12:30 AM", closed: false }],
  );
  assert.deepEqual(weekRows({ weekday_descriptions: ["Open by appointment"] }), [
    { days: "Open by appointment", hours: "", closed: false },
  ]);
});

test("a button with nothing behind it is blocked, with the reason", () => {
  const bare = { name: "Kirana", address: "" };
  const book: PageAction = { type: "book", label: "Book", questions: [] };
  assert.equal(actionBlocked(book, bare, []), "No booking agent is installed");
  assert.equal(actionBlocked(book, bare, [{ slug: "enquiry-generic", display_name: "Q", books: false }]),
    "No booking agent is installed");
  assert.equal(actionBlocked(book, bare, [{ slug: "booking-salon", display_name: "B", books: true }]), null);
  assert.equal(actionBlocked({ type: "ask", label: "Ask" }, bare, []), "No agent is installed");
  assert.equal(actionBlocked({ type: "call", label: "Call" }, bare, []), "No phone number on your profile");
  assert.equal(actionBlocked({ type: "call", label: "Call" }, { ...bare, phone: "+91 20 1234" }, []), null);
  // 0,0 is what an unset location looks like, not a place in the sea.
  assert.equal(actionBlocked({ type: "directions", label: "Go" }, { ...bare, lat: 0, lng: 0 }, []),
    "No map location on your profile");
  assert.equal(actionBlocked({ type: "whatsapp", label: "WhatsApp", number: "919876543210" }, bare, []), null);
});

test("a section with nothing in it is empty", () => {
  const bare = { name: "Kirana", address: "" };
  const s = { id: "s1", title: "T", on: true };
  assert.equal(sectionEmpty({ ...s, type: "services", data: { items: [] } }, bare), true);
  assert.equal(sectionEmpty({ ...s, type: "text", data: { body: "Hello" } }, bare), false);
  assert.equal(sectionEmpty({ ...s, type: "photos", data: {} }, bare), true);
  assert.equal(sectionEmpty({ ...s, type: "photos", data: {} }, { ...bare, photos: [{ url: "/p/0" }] }), false);
  assert.equal(sectionEmpty({ ...s, type: "hours", data: {} }, bare), true);
  assert.equal(sectionEmpty({ ...s, type: "hours", data: {} }, { ...bare, address: "Karve Road" }), false);
});


test("the card's open line: the word in its colour, then the rest", () => {
  assert.deepEqual(openParts(clinic, at(7, 11, 30)), { open: true, word: "Open", rest: "until 1 PM" });
  // Opening within the hour says how soon, as the design's page does.
  assert.deepEqual(openParts(clinic, at(7, 16, 50)), { open: false, word: "Closed.", rest: "Opens at 5 PM, in 10 minutes" });
  assert.deepEqual(openParts(clinic, at(7, 14)), { open: false, word: "Closed.", rest: "Opens at 5 PM" });
  assert.deepEqual(openParts(clinic, at(7, 21)), { open: false, word: "Closed.", rest: "Opens Tue at 10 AM" });
  assert.equal(openParts({ periods: [] }, at(7, 12)), null);
});

// ── booking ──

test("a closed day is one the weekly hours skip, or a day off", () => {
  const shop = { name: "Sanjeevani", hours: clinic, closed_dates: ["2026-12-09"] } as never;
  assert.equal(closedOn(shop, at(13, 12)), true);    // a Sunday, which Google numbers 0
  assert.equal(closedOn(shop, at(7, 12)), false);    // a Monday
  assert.equal(closedOn(shop, at(9, 12)), true);     // a Wednesday the owner took off
  assert.equal(closedOn({ name: "No hours" } as never, at(13, 12)), false);
  // Open all day every day: one period with no close.
  assert.equal(closedOn({ name: "24h", hours: { periods: [{ open: day(0, 0) }] } } as never, at(13, 12)), false);
});

test("times fall in morning, afternoon or evening at noon and five", () => {
  assert.equal(partOf("2026-12-07T11:59:00"), "morning");
  assert.equal(partOf("2026-12-07T12:00:00"), "afternoon");
  assert.equal(partOf("2026-12-07T16:59:00"), "afternoon");
  assert.equal(partOf("2026-12-07T17:00:00"), "evening");
});

test("the chat takes the phone numbers the server takes, and no others", () => {
  for (const ok of ["+91 98765-43210", "0091 98765 43210", "(020) 2543 1234", "2543 1234", "9876543210", "98220 12345", "+12025550123"]) assert.equal(phoneOk(ok), true, ok);
  for (const no of ["", "call me", "12345", "9".repeat(16), "98765x43210", "+91"]) assert.equal(phoneOk(no), false, no);
  // With India's code: one digit short, one too many, and the 0 of a city code kept.
  for (const no of ["+91896434554", "+91 98765 432101", "+91 020 2543 1234", "0091 98765 4321"]) assert.equal(phoneOk(no), false, no);
});

test("a visit that happened offers Google's review form for that place, and nothing else does", () => {
  const went = { upcoming: false, status: "confirmed", place_id: "ChIJ9a+b" };
  assert.equal(reviewHref(went), "https://search.google.com/local/writereview?placeid=ChIJ9a%2Bb");
  assert.equal(reviewHref({ ...went, upcoming: true }), "");
  assert.equal(reviewHref({ ...went, status: "cancelled" }), "");
  assert.equal(reviewHref({ ...went, status: "no_show" }), "");
  assert.equal(reviewHref({ ...went, status: "pending_payment" }), "");
  assert.equal(reviewHref({ ...went, place_id: "" }), "");
  assert.equal(reviewHref({ ...went, place_id: "manual:abc" }), "");
  // A sample made of a real place has that place's id; the visit never reached it.
  assert.equal(reviewHref({ ...went, sample: true }), "");
});
