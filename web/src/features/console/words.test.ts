/// <reference types="node" />
/**
 * Run with `npm test` (Node's own runner; the files hold erasable types only).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  answers, count, dayName, depositLine, happened, phoneWords, plain, serviceOf, standing, statusWord, when,
  whatsappHref, who,
} from "./words.ts";

// Thursday 10 December 2026, a little after noon.
const now = new Date(2026, 11, 10, 12, 5);
const secs = (d: Date) => d.getTime() / 1000;

test("a customer is called by their name, then their email, and never by nothing", () => {
  assert.equal(who("Asha Kulkarni", "asha@example.com"), "Asha Kulkarni");
  assert.equal(who("", "asha@example.com"), "asha@example.com");
  assert.equal(who(null, null), "Visitor");
  // Spaces typed into the name box are not a name.
  assert.equal(who("   ", "asha@example.com"), "asha@example.com");
  assert.equal(who("  ", " "), "Visitor");
});

test("a day is named by the calendar, not by how many hours away it is", () => {
  // Half past midnight is tomorrow even when it is 25 minutes from now.
  assert.equal(dayName(new Date(2026, 11, 11, 0, 30), new Date(2026, 11, 10, 23, 55)), "Tomorrow");
  // And 23 hours ago was still yesterday.
  assert.equal(dayName(new Date(2026, 11, 9, 13, 0), now), "Yesterday");
  assert.equal(dayName(new Date(2026, 11, 10, 23, 59), now), "Today");
  assert.equal(dayName(new Date(2026, 11, 14, 9, 0), now), "Monday 14 December");
  // A day in another year says which year.
  assert.equal(dayName(new Date(2027, 0, 4, 9, 0), now), "Monday 4 January 2027");
});

test("a booking's time and a past moment read as a person would say them", () => {
  assert.equal(when("2026-12-10T17:30:00", now), "Today, 5:30 PM");
  assert.equal(when("2026-12-12T10:00:00", now), "Saturday 12 December, 10:00 AM");
  assert.equal(when("not a time", now), "not a time");
  assert.equal(happened(secs(new Date(2026, 11, 10, 8, 44)), now), "Today, 8:44 AM");
  // Further back the hour stops mattering.
  assert.equal(happened(secs(new Date(2026, 11, 8, 16, 53)), now), "8 December");
  assert.equal(happened(secs(new Date(2025, 11, 8, 16, 53)), now), "8 December 2025");
});

test("a chat line has its machine time turned into words", () => {
  // What tapping a time in the chat sends.
  assert.equal(plain("yes book 2026-12-09T10:00:00", now), "Picked yesterday, 10:00 AM");
  assert.equal(plain("Booked for 2026-12-12T18:00 at the clinic.", now), "Booked for Saturday 12 December, 6:00 PM at the clinic.");
  assert.equal(plain("2026-12-10T17:30:00 works", now), "Today, 5:30 PM works");
  // Ordinary words and a bare date are left as they were typed.
  assert.equal(plain("yes book me a table on 2026-12-12", now), "yes book me a table on 2026-12-12");
  assert.equal(plain("Do you take walk-ins?", now), "Do you take walk-ins?");
});

test("what a customer told the business is read back as question and answer", () => {
  const notes = "For: Knee pain therapy\nAge: 42\nWhat is the problem?: Knee pain: worse on stairs\n\nPlease call first";
  assert.deepEqual(answers(notes), [
    { label: "For", value: "Knee pain therapy" },
    { label: "Age", value: "42" },
    // An answer with a colon in it is kept whole.
    { label: "What is the problem?", value: "Knee pain: worse on stairs" },
    // A line that is not question and answer is still shown.
    { label: "", value: "Please call first" },
  ]);
  assert.equal(serviceOf(notes), "Knee pain therapy");
  assert.equal(serviceOf("Age: 42"), "");
  assert.deepEqual(answers(null), []);
});

test("a booking's state is said in the owner's words", () => {
  assert.equal(statusWord("confirmed"), "Confirmed");
  // The ledger's own word for an unpaid deposit is not one an owner uses.
  assert.equal(statusWord("pending_payment"), "Waiting for deposit");
  assert.equal(statusWord("failed"), "Did not go through");
  assert.equal(statusWord("no_show"), "Did not come");
  // A word the ledger may grow later still reads as words.
  assert.equal(statusWord("on_hold"), "On hold");
  // A cancelled or failed booking no longer holds its time.
  assert.deepEqual(["confirmed", "pending_payment", "cancelled", "failed"].map(standing), [true, true, false, false]);
});

test("a deposit is shown in rupees with how it stands", () => {
  assert.equal(depositLine(20000, "paid", "inr"), "₹200, paid");
  assert.equal(depositLine(20000, "refunded", "inr"), "₹200, returned");
  assert.equal(depositLine(50000, "requires_payment", null), "₹500, not paid yet");
  // No deposit was asked: nothing is said about one.
  assert.equal(depositLine(0, "paid", "inr"), "");
  assert.equal(depositLine(null, null, null), "");
});

test("one of a thing is not called many", () => {
  assert.equal(count(1, "booking"), "1 booking");
  assert.equal(count(0, "booking"), "0 bookings");
  assert.equal(count(1, "person", "people"), "1 person");
  assert.equal(count(4, "person", "people"), "4 people");
});

test("a phone number reads as a person says it, and opens WhatsApp with its country code", () => {
  assert.equal(phoneWords("9876543210"), "98765 43210");
  assert.equal(phoneWords("+919876543210"), "+91 98765 43210");
  // Too short to group: left as typed.
  assert.equal(phoneWords("25431234"), "25431234");
  assert.equal(phoneWords(null), "");
  // Ten digits are an Indian number said without its code.
  assert.equal(whatsappHref("9876543210"), "https://wa.me/919876543210");
  assert.equal(whatsappHref("09876543210"), "https://wa.me/919876543210");
  assert.equal(whatsappHref("+971 50 123 4567"), "https://wa.me/971501234567");
  assert.equal(
    whatsappHref("9876543210", "See you at 5:30 PM"),
    "https://wa.me/919876543210?text=See%20you%20at%205%3A30%20PM",
  );
});
