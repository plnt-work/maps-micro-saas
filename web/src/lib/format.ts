/**
 * Small format helpers shared across the app.
 */

/** A Google Calendar "add event" URL for a confirmed booking (default 90-min). */
export function calendarUrl(title: string, iso: string, address: string, durMin = 90): string {
  const start = new Date(iso);
  if (Number.isNaN(start.getTime())) return "";
  const end = new Date(start.getTime() + durMin * 60_000);
  const z = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const p = new URLSearchParams({
    action: "TEMPLATE",
    text: title,
    dates: `${z(start)}/${z(end)}`,
    details: "Booked via plnt",
    location: address || "",
  });
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}
