// Made-up bookings, for the public demo and for pull request previews. The same date always
// gives the same bookings. Phone numbers come from the range Ofcom reserves for drama.
import type { DayAvailability, Range, Venue } from "./types.ts";
import { dayOf } from "./time.ts";
import { arrivalSlot, isTableFree, layoutOn, startsOn, stayFor, unitsOf } from "./rules.ts";

export interface MadeUpBooking {
  id: string;
  date: string;
  start: number;
  end: number;
  unit: string;
  party: number;
  name: string;
  phone: string;
}

const NAMES = ["Priya Nair", "Tom Hughes", "Aisha Khan", "Ben Carter", "Chloe Martin", "Dev Patel", "Ella Wright", "Femi Ade", "Grace Liu", "Harry Moss", "Isla Reid", "Jonas Berg", "Kemi Bello", "Leo Rossi", "Maya Singh", "Noah Evans", "Olga Novak", "Sam Taylor", "Rosa Diaz", "Yusuf Demir"];
const NOTES = [null, null, null, null, "Birthday, bringing a cake", "High chair please", "Would love a quiet corner"];

function random(seed: string): () => number {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) + 0x9e3779b9;
    h ^= h >>> 13;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
}

export const madeUpNote = (b: MadeUpBooking) => NOTES[Math.floor(random(b.id)() * NOTES.length)] ?? null;

export function madeUpBookings(venue: Venue, date: string): MadeUpBooking[] {
  const layout = layoutOn(venue, date);
  if (!layout) return [];
  const { settings } = venue;
  const next = random(`${settings.name} ${date}`);
  const starts = startsOn(settings, date);
  const busy = dayOf(date) === "fri" || dayOf(date) === "sat" ? 0.7 : 0.3 + next() * 0.3;
  // With many start times, tables are still busy from earlier ones, so each time adds fewer.
  const chance = starts.length > 6 ? busy / 4 : busy;
  const day: DayAvailability = { date, starts: [], taken: {}, closed: [], arrivals: {} };
  const out: MadeUpBooking[] = [];
  for (const { start } of starts) {
    for (const unit of unitsOf(layout)) {
      if (unit.walkInOnly || next() > chance * (unit.tables.length > 1 ? 0.3 : 1)) continue;
      const party = unit.party[0] + Math.floor(next() * (unit.party[1] - unit.party[0] + 1));
      const end = start + stayFor(settings, party);
      if (!unit.tables.every((t) => isTableFree(day, t, start, end))) continue;
      const slot = arrivalSlot(start);
      const cap = settings.booking.maxArrivalsPer30Min;
      if (cap !== null && (day.arrivals[slot] ?? 0) + party > cap) continue;
      day.arrivals[slot] = (day.arrivals[slot] ?? 0) + party;
      for (const t of unit.tables) (day.taken[t] ??= []).push([start, end] satisfies Range);
      out.push({
        id: `demo-${date}-${start}-${unit.id}`, date, start, end, unit: unit.id, party,
        name: NAMES[Math.floor(next() * NAMES.length)]!,
        phone: `+447700900${String(Math.floor(next() * 1000)).padStart(3, "0")}`,
      });
    }
  }
  return out;
}
