/// <reference types="node" />
/**
 * Run with `npm test` (Node's own runner; the files hold erasable types only).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { isOpenNow, openLine, weekRows } from "./hours.ts";
import { WORDS, clockOf, dayLong, dayMonth, given, refusal, say, startLang, weekdayShort, type Lang } from "./lang.ts";

const LANGS: Lang[] = ["en", "hi", "mr"];
const blanks = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

test("every sentence is there in each language, with the same blanks to fill", () => {
  for (const [key, each] of Object.entries(WORDS)) {
    for (const lang of LANGS) {
      assert.ok(each[lang].trim(), `${key} is empty in ${lang}`);
      // A translation that drops a blank loses the business's name, or the time.
      assert.equal(blanks(each[lang]), blanks(each.en), `${key} in ${lang}`);
    }
    // Hindi and Marathi are written in their own script, not left in English.
    if (/[a-z]{4}/.test(each.en.replace(/\{\w+\}|Google|Your bookings/g, ""))) {
      assert.match(each.hi, /[\u0900-\u097F]/, `${key} in hi`);
      assert.match(each.mr, /[\u0900-\u097F]/, `${key} in mr`);
    }
  }
});

test("a sentence has its blanks filled in", () => {
  assert.equal(say("en", "backTo", { name: "Sanjeevani" }), "Back to Sanjeevani");
  assert.equal(say("mr", "backTo", { name: "Sanjeevani" }), "Sanjeevani कडे परत");
  assert.equal(say("hi", "bookAt", { day: "शुक्रवार", time: "5:30 PM" }), "शुक्रवार, 5:30 PM बुक करें");
  // A blank nobody filled is left out, not shown as {name}.
  assert.equal(say("en", "asks"), " asks");
});

test("a name the owner gave a button or section is never rewritten", () => {
  assert.equal(given("mr", "Book an appointment"), "अपॉइंटमेंट बुक करा");
  assert.equal(given("hi", "Hours and location"), "समय और पता");
  assert.equal(given("en", "Book an appointment"), "Book an appointment");
  // The owner renamed it: that is what every customer reads.
  assert.equal(given("mr", "Book a consultation"), "Book a consultation");
  assert.equal(given("hi", "आज की थाली"), "आज की थाली");
});

test("a refusal from the server is said in the customer's language when it is one we know", () => {
  const taken = "that time has just been taken, please pick another";
  assert.equal(refusal("en", taken), taken);
  assert.match(refusal("hi", taken), /कृपया दूसरा चुनें/);
  assert.match(refusal("mr", taken), /कृपया दुसरी निवडा/);
  // One of the owner's own questions comes back as it was written.
  assert.equal(refusal("mr", "Please answer: Age"), "Please answer: Age");
});

test("the page starts in the customer's choice, else the device's Hindi or Marathi, else English", () => {
  assert.equal(startLang("mr", ["en-IN"]), "mr");
  assert.equal(startLang(null, ["mr-IN", "en"]), "mr");
  assert.equal(startLang(null, ["en-IN", "hi-IN"]), "hi");
  assert.equal(startLang(null, ["ta-IN", "en"]), "en");
  assert.equal(startLang(null, []), "en");
  // Something else in the store is not a language.
  assert.equal(startLang("klingon", ["hi"]), "hi");
});

test("a date is named in the language and written with the digits people type", () => {
  const d = new Date(2026, 11, 11, 17, 30);     // Friday 11 December 2026, 5:30 PM
  assert.equal(dayLong("en", d), "Friday 11 December");
  assert.equal(dayLong("hi", d), "शुक्रवार 11 दिसंबर");
  assert.equal(dayLong("mr", d), "शुक्रवार 11 डिसेंबर");
  assert.equal(weekdayShort("en", d), "Fri");
  assert.equal(dayMonth("en", d), "11 Dec");
  for (const lang of LANGS) {
    assert.doesNotMatch(dayLong(lang, d) + dayMonth(lang, d), /[\u0966-\u096F]/, `${lang} uses Devanagari digits`);
  }
  assert.equal(clockOf(d), "5:30 PM");
  assert.equal(clockOf(new Date(2026, 11, 11, 0, 5)), "12:05 AM");
});

// Monday 10 to 1 and 5 to 8, Tuesday and Wednesday 10 to 8, shut the rest of the week.
const p = (day: number, from: number, to: number) => ({ open: { day, hour: from, minute: 0 }, close: { day, hour: to, minute: 0 } });
const HOURS = {
  periods: [p(1, 10, 13), p(1, 17, 20), p(2, 10, 20), p(3, 10, 20)],
  weekday_descriptions: [
    "Monday: 10:00 AM to 1:00 PM, 5:00 PM to 8:00 PM", "Tuesday: 10:00 AM to 8:00 PM", "Wednesday: 10:00 AM to 8:00 PM",
    "Thursday: Closed", "Friday: Closed", "Saturday: Closed", "Sunday: Closed",
  ],
};

test("the week table and the open line are in the customer's language", () => {
  assert.deepEqual(weekRows(HOURS, "mr"), [
    { days: "सोमवार", hours: "10 AM ते 1 PM, 5 PM ते 8 PM", closed: false },
    { days: "मंगळ ते बुध", hours: "10 AM ते 8 PM", closed: false },
    { days: "गुरु ते रवि", hours: "बंद", closed: true },
  ]);
  assert.deepEqual(weekRows(HOURS, "hi")[2], { days: "गुरु से रवि", hours: "बंद", closed: true });
  // English is as it was.
  assert.deepEqual(weekRows(HOURS)[1], { days: "Tue to Wed", hours: "10 AM to 8 PM", closed: false });

  const mondayNoon = new Date(2026, 11, 7, 12, 0);
  const mondayAfternoon = new Date(2026, 11, 7, 14, 0);
  const wednesdayNight = new Date(2026, 11, 9, 21, 0);
  assert.equal(openLine(HOURS, mondayNoon, "hi"), "अभी खुला है, 1 PM तक");
  assert.equal(openLine(HOURS, mondayAfternoon, "mr"), "आता बंद आहे, 5 PM ला उघडेल");
  assert.equal(openLine(HOURS, wednesdayNight, "mr"), "आता बंद आहे, सोम 10 AM ला उघडेल");
  assert.equal(openLine(HOURS, wednesdayNight), "Closed now, opens Mon 10 AM");
  // Open or closed does not hang on the words of any language.
  assert.deepEqual([isOpenNow(HOURS, mondayNoon), isOpenNow(HOURS, mondayAfternoon), isOpenNow(null)], [true, false, null]);
});
