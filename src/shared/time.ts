// Dates are 'YYYY-MM-DD' and times are minutes after midnight, both in the venue's own
// timezone. Minutes run past 1440 for late bars: 00:30 on Friday night is Friday, 1470.
import type { Day } from "./types.ts";

export const DAYS: Day[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
export const BLOCK = 15;
export const MIDNIGHT = 1440;

export interface VenueNow {
  date: string;
  min: number;
}

export function parseTime(text: string): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
  if (!m) throw new Error(`"${text}" is not a time like 19:00`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export function formatTime(min: number): string {
  const m = ((min % MIDNIGHT) + MIDNIGHT) % MIDNIGHT;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export function isDate(text: unknown): text is string {
  if (typeof text !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const ms = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(text);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function dayOf(date: string): Day {
  return DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]!;
}

const formats = new Map<string, Intl.DateTimeFormat>();

/** Workers run in UTC, so "now" always has to be worked out in the venue's timezone. */
export function venueNow(timezone: string, ms: number): VenueNow {
  let format = formats.get(timezone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    });
    formats.set(timezone, format);
  }
  const p = Object.fromEntries(format.formatToParts(ms).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}

/** Minutes from now until a time on a trading day; negative once it has passed. */
export function minutesUntil(now: VenueNow, date: string, min: number): number {
  return daysBetween(now.date, date) * MIDNIGHT + min - now.min;
}

/** A venue-local date and minute as a UTC timestamp, for calendar files. */
export function toUtc(timezone: string, date: string, min: number): number {
  const wanted = Date.parse(`${date}T00:00:00Z`) + min * 60_000;
  let guess = wanted;
  // Twice, because the first correction can cross a clock change.
  for (let i = 0; i < 2; i++) {
    const local = venueNow(timezone, guess);
    guess += wanted - (Date.parse(`${local.date}T00:00:00Z`) + local.min * 60_000);
  }
  return guess;
}

export function formatDate(date: string, style: "long" | "short" = "long"): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: style,
    day: "numeric",
    month: style,
  }).format(new Date(`${date}T00:00:00Z`));
}
