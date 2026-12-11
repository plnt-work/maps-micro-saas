/**
 * The dashboard's words: how it names a customer, a day, a time and a booking's
 * state. Kept in one place so every page says "Asha Kulkarni, Today, 5:30 PM"
 * the same way, and none of them falls back to an id.
 *
 * Dates are written the way the business page writes them ("Wednesday 9
 * December", "5:30 PM").
 */
import { differenceInCalendarDays, format, isValid } from "date-fns";

/** The name a business knows a customer by: the name they gave, else their
 *  email. Someone who gave neither is a visitor; the id their browser was
 *  handed is never shown. */
export function who(name?: string | null, email?: string | null): string {
  return name?.trim() || email?.trim() || "Visitor";
}

/** "Today", "Tomorrow", "Yesterday", else "Wednesday 9 December". */
export function dayName(d: Date, now = new Date()): string {
  const days = differenceInCalendarDays(d, now);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  return format(d, d.getFullYear() === now.getFullYear() ? "EEEE d MMMM" : "EEEE d MMMM yyyy");
}

/** "5:30 PM" */
export function clock(d: Date): string {
  return format(d, "h:mm a");
}

/** A booking's time, from its slot: "Today, 5:30 PM". */
export function when(slot: string, now = new Date()): string {
  const d = new Date(slot);
  return isValid(d) ? `${dayName(d, now)}, ${clock(d)}` : slot;
}

/** When something happened, from unix seconds: "Today, 5:18 PM", else
 *  "8 December". */
export function happened(ts: number, now = new Date()): string {
  const d = new Date(ts * 1000);
  if (!isValid(d)) return "";
  const days = differenceInCalendarDays(d, now);
  if (days === 0 || days === -1) return `${dayName(d, now)}, ${clock(d)}`;
  return format(d, d.getFullYear() === now.getFullYear() ? "d MMMM" : "d MMMM yyyy");
}

/** A booking's state as the owner would say it. */
export function statusWord(status: string): string {
  switch (status) {
    case "confirmed": return "Confirmed";
    case "pending":
    case "pending_payment": return "Waiting for deposit";
    case "cancelled": return "Cancelled";
    case "no_show": return "Did not come";
    case "failed": return "Did not go through";
    default: return status ? status.charAt(0).toUpperCase() + status.slice(1).replaceAll("_", " ") : "";
  }
}

/** Whether a booking still holds its time (it was not cancelled and did not fail). */
export function standing(status: string): boolean {
  return status !== "cancelled" && status !== "failed";
}

export interface Answer {
  label: string;
  value: string;
}

/** What a customer told the business with a booking. The server keeps it as
 *  "Question: answer" lines; the "For" line is the service they picked. */
export function answers(notes?: string | null): Answer[] {
  return (notes ?? "")
    .split("\n")
    .map((line) => {
      const cut = line.indexOf(": ");
      return cut < 0
        ? { label: "", value: line.trim() }
        : { label: line.slice(0, cut).trim(), value: line.slice(cut + 2).trim() };
    })
    .filter((a) => a.value);
}

/** What a booking is for, when the customer picked a service. */
export function serviceOf(notes?: string | null): string {
  return answers(notes).find((a) => a.label === "For")?.value ?? "";
}

/** "₹200" from an amount in minor units. */
export function money(cents: number, currency?: string | null): string {
  const code = (currency || "inr").toUpperCase();
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: code, maximumFractionDigits: 0 }).format(cents / 100);
  } catch {
    return `${Math.round(cents / 100)} ${code}`;
  }
}

/** How a deposit stands, in words: "₹200, paid". Empty when none was asked. */
export function depositLine(cents?: number | null, state?: string | null, currency?: string | null): string {
  if (!cents) return "";
  const word = state === "paid" ? "paid" : state === "refunded" ? "returned" : "not paid yet";
  return `${money(cents, currency)}, ${word}`;
}

const STAMP = /\b(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2})?\b/g;

/** A chat line as a person would read it. Tapping a time in the chat sends
 *  "yes book 2026-12-09T10:00:00"; the owner reads "Picked Wednesday 9
 *  December, 10:00 AM". */
export function plain(text: string, now = new Date()): string {
  return text
    .replace(/^yes book (?=\d{4}-\d{2}-\d{2}T)/i, "Picked ")
    .replace(STAMP, (_all, day: string, time: string, at: number) => {
      const said = when(`${day}T${time}:00`, now);
      return at > 0 ? said.replace(/^(Today|Tomorrow|Yesterday)/, (w) => w.toLowerCase()) : said;
    });
}

/** A phone number as a person reads it: "98765 43210", "+91 98765 43210". */
export function phoneWords(phone?: string | null): string {
  const p = (phone ?? "").trim();
  const digits = p.replace(/\D/g, "");
  const local = digits.slice(-10);
  if (digits.length < 10) return p;
  const lead = digits.slice(0, -10);
  return `${lead ? `+${lead} ` : ""}${local.slice(0, 5)} ${local.slice(5)}`;
}

/** The number WhatsApp wants: digits with the country code. A customer types
 *  their number the way they say it, so ten digits are taken to be Indian. */
export function whatsappHref(phone: string, text = ""): string {
  const digits = phone.replace(/\D/g, "").replace(/^0+/, "");
  const number = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${number}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

/** "1 booking", "3 bookings". */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
