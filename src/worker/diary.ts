// Reads the diary and turns it into what guests may see: which tables are busy, never by whom.
import type { DayAvailability, DaySummary, Layout } from "../shared/types.ts";
import { addDays, type VenueNow } from "../shared/time.ts";
import { arrivalSlot, bookingWindow, layoutOn, maxParty, seatsTaken, startsOn, stayFor, totalSeats, unitStates, arrivalsFull } from "../shared/rules.ts";
import { depositFor } from "../shared/rules.ts";
import { madeUpBookings } from "../shared/demo.ts";
import { venue } from "../generated/venue.ts";
import { isDemo, type Env } from "./env.ts";
import { activeBetween, addMadeUp, WHOLE_VENUE } from "./store.ts";

const { settings } = venue;
export const DEMO_DAYS = 14;

interface Entry {
  id: string;
  service_date: string;
  start_min: number;
  end_min: number;
  unit_id: string;
  party_size: number;
}

const madeUpEntries = (from: string, days: number): Entry[] =>
  Array.from({ length: days }, (_, i) => madeUpBookings(venue, addDays(from, i))).flat()
    .map((b) => ({ id: b.id, service_date: b.date, start_min: b.start, end_min: b.end, unit_id: b.unit, party_size: b.party }));

export async function fillDemo(db: D1Database, from: string, now: number): Promise<void> {
  // Never mix made-up bookings into a real venue's diary, even if demo mode is left on.
  if (await db.prepare("SELECT 1 FROM bookings WHERE demo = 0 LIMIT 1").first()) return;
  const bookings = Array.from({ length: DEMO_DAYS }, (_, i) => madeUpBookings(venue, addDays(from, i))).flat();
  await addMadeUp(db, bookings, (b) => depositFor(settings, b.date, b.party)?.totalMinor ?? 0, now);
}

/** A brand-new demo is filled by its first visitor, whichever page they open. */
export async function fillEmptyDemo(env: Env, today: string, now: number): Promise<void> {
  if (!env.DB || !isDemo(env)) return;
  if ((await activeBetween(env.DB, today, addDays(today, DEMO_DAYS - 1), now)).length) return;
  try {
    await fillDemo(env.DB, today, now);
  } catch (error) {
    console.log("Made-up bookings were already there", String(error)); // two visitors at once
  }
}

/** With no database (pull request previews) this is made up, so nothing real is ever read. */
async function entries(env: Env, from: string, days: number, now: number): Promise<Entry[]> {
  if (!env.DB) return madeUpEntries(from, days);
  return activeBetween(env.DB, from, addDays(from, days - 1), now);
}

function toDay(date: string, rows: Entry[], local: VenueNow, ignore: string | null): DayAvailability {
  const day: DayAvailability = {
    date,
    starts: startsOn(settings, date).map((s) => ({ ...s, open: bookingWindow(settings, local, date, s.start) === null })),
    taken: {}, closed: [], arrivals: {},
  };
  const capped = settings.booking.maxArrivalsPer30Min !== null;
  for (const r of rows) {
    if (r.service_date !== date || r.id === ignore) continue;
    if (r.unit_id === WHOLE_VENUE) day.closed.push([r.start_min, r.end_min]);
    else for (const t of r.unit_id.split("+")) (day.taken[t] ??= []).push([r.start_min, r.end_min]);
    if (capped && r.party_size) day.arrivals[arrivalSlot(r.start_min)] = (day.arrivals[arrivalSlot(r.start_min)] ?? 0) + r.party_size;
  }
  return day;
}

/** `ignore` leaves out a guest's own hold, so they can swap to a table that overlaps it. */
export async function dayAvailability(env: Env, date: string, now: number, local: VenueNow, ignore: string | null = null): Promise<DayAvailability> {
  return toDay(date, await entries(env, date, 1, now), local, ignore);
}

const fits = (layout: Layout, day: DayAvailability, start: number, party: number) =>
  !arrivalsFull(settings, day, start, party) && [...unitStates(settings, layout, day, start, party).values()].includes("free");

export async function daySummaries(env: Env, from: string, days: number, party: number, now: number, local: VenueNow): Promise<DaySummary[]> {
  let rows = await entries(env, from, days, now);
  if (!rows.length && env.DB && isDemo(env) && from <= local.date) {
    await fillEmptyDemo(env, from, now);
    rows = await entries(env, from, days, now);
  }
  const byDate = Map.groupBy(rows, (r) => r.service_date);
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(from, i);
    const layout = layoutOn(venue, date);
    if (!layout) return { date, starts: [] };
    const day = toDay(date, byDate.get(date) ?? [], local, null);
    const seats = totalSeats(layout);
    const stay = stayFor(settings, Math.min(party, maxParty(layout)));
    return {
      date,
      starts: day.starts.map((s) => ({
        ...s, seats, seatsTaken: seatsTaken(layout, day, s.start, stay),
        fits: s.open && fits(layout, day, s.start, party),
      })),
    };
  });
}
