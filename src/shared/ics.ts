import { toUtc } from "./time.ts";

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");
const clean = (text: string) => text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Calendar lines are limited to 75 bytes; longer ones continue on the next line after a space. */
function fold(line: string): string {
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const char of line) {
    const size = new TextEncoder().encode(char).length;
    if (bytes + size > 73) {
      out.push(current);
      current = " ";
      bytes = 1;
    }
    current += char;
    bytes += size;
  }
  return [...out, current].join("\r\n");
}

export function calendarFile(o: { id: string; title: string; description: string; link: string; timezone: string; date: string; start: number; end: number; now: number }): string {
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//table-bookings//EN", "BEGIN:VEVENT",
    `UID:${o.id}@table-bookings`, `DTSTAMP:${stamp(o.now)}`,
    `DTSTART:${stamp(toUtc(o.timezone, o.date, o.start))}`, `DTEND:${stamp(toUtc(o.timezone, o.date, o.end))}`,
    `SUMMARY:${clean(o.title)}`, `DESCRIPTION:${clean(`${o.description}\nView or cancel: ${o.link}`)}`, `URL:${o.link}`,
    "END:VEVENT", "END:VCALENDAR", "",
  ].map(fold).join("\r\n");
}
