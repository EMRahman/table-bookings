// The booking rules. The browser uses these to draw the floor plan and the Worker uses the
// same code to check every request, so the two can never disagree.
import type { DayAvailability, DepositRule, Layout, Range, Settings, Unit, UnitState, Venue } from "./types.ts";
import { addDays, dayOf, daysBetween, MIDNIGHT, minutesUntil, parseTime, type VenueNow } from "./time.ts";

export interface Start {
  start: number;
  service: string;
}

/** Every start time on a date, earliest first. Empty when closed. */
export function startsOn(settings: Settings, date: string): Start[] {
  if (settings.closedDates.includes(date)) return [];
  const day = dayOf(date);
  const found = new Map<number, string>();
  for (const service of settings.services) {
    if (!service.days.includes(day)) continue;
    for (const start of serviceStarts(service)) if (!found.has(start)) found.set(start, service.name);
  }
  return [...found].map(([start, service]) => ({ start, service })).sort((a, b) => a.start - b.start);
}

export function serviceStarts(service: Settings["services"][number]): number[] {
  if (service.starts) {
    let last = -1;
    return service.starts.map((text) => {
      let min = parseTime(text);
      if (min < last) min += MIDNIGHT; // '23:30', '00:30' runs past midnight
      last = min;
      return min;
    });
  }
  const from = parseTime(service.from!);
  let to = parseTime(service.lastStart!);
  if (to < from) to += MIDNIGHT;
  const starts: number[] = [];
  for (let min = from; min <= to; min += service.everyMinutes!) starts.push(min);
  return starts;
}

export function layoutNameOn(settings: Settings, date: string): string | null {
  let name: string | null = null;
  let best = "";
  for (const entry of settings.layouts) {
    if (entry.from <= date && entry.from >= best) {
      best = entry.from;
      name = entry.use;
    }
  }
  return name;
}

export function layoutOn(venue: Venue, date: string): Layout | null {
  const name = layoutNameOn(venue.settings, date);
  return name ? (venue.layouts[name] ?? null) : null;
}

const unitCache = new WeakMap<Layout, Unit[]>();

export function unitsOf(layout: Layout): Unit[] {
  let units = unitCache.get(layout);
  if (!units) {
    const walkIn = new Set(layout.tables.filter((t) => t.walkInOnly).map((t) => t.id));
    units = [
      ...layout.tables.map((t) => ({
        id: t.id, tables: [t.id], seats: t.seats, party: t.party, quietParty: t.quietParty,
        walkInOnly: walkIn.has(t.id),
      })),
      ...layout.joins.map((j) => ({
        id: j.tables.join("+"), tables: j.tables, seats: j.seats, party: j.party, quietParty: j.quietParty,
        walkInOnly: j.tables.some((id) => walkIn.has(id)),
      })),
    ];
    unitCache.set(layout, units);
  }
  return units;
}

export function totalSeats(layout: Layout): number {
  return layout.tables.reduce((sum, t) => sum + t.seats, 0);
}

/** The largest group that can book online; bigger ones are asked to phone. */
export function maxParty(layout: Layout): number {
  return Math.max(0, ...unitsOf(layout).filter((u) => !u.walkInOnly).map((u) => Math.max(u.party[1], u.quietParty?.[1] ?? 0)));
}

/** How long the table is kept, including the time staff need to reset it. */
export function stayFor(settings: Settings, party: number): number {
  const stays = [...settings.stay].sort((a, b) => a.maxParty - b.maxParty);
  return (stays.find((s) => party <= s.maxParty) ?? stays[stays.length - 1]!).minutes;
}

export const overlaps = (range: Range, from: number, to: number) => range[0] < to && range[1] > from;
const within = (range: Range | undefined, n: number) => !!range && n >= range[0] && n <= range[1];

export function isTableFree(day: DayAvailability, table: string, from: number, to: number): boolean {
  return !day.closed.some((r) => overlaps(r, from, to)) && !(day.taken[table] ?? []).some((r) => overlaps(r, from, to));
}

/** The half hour an arrival counts towards: 19:00 and 19:15 share one, 19:30 starts the next. */
export const arrivalSlot = (start: number) => Math.floor(start / 30) * 30;

export function arrivalsFull(settings: Settings, day: DayAvailability, start: number, party: number): boolean {
  const cap = settings.booking.maxArrivalsPer30Min;
  return cap !== null && (day.arrivals[arrivalSlot(start)] ?? 0) + party > cap;
}

/**
 * What each unit looks like to a party wanting to start at `start`.
 * A unit is free only for the whole stay. `quietParty`, the relaxed size range, applies
 * only once no table meant for this party size is free.
 */
export function unitStates(settings: Settings, layout: Layout, day: DayAvailability, start: number, party: number): Map<string, UnitState> {
  const end = start + stayFor(settings, party);
  const units = unitsOf(layout);
  const tables = new Map(layout.tables.map((t) => [t.id, isTableFree(day, t.id, start, end)]));
  const isFree = (u: Unit) => u.tables.every((t) => tables.get(t));
  const relaxed = !units.some((u) => !u.walkInOnly && within(u.party, party) && isFree(u));
  return new Map(units.map((u): [string, UnitState] => {
    if (!isFree(u)) return [u.id, "taken"];
    if (u.walkInOnly) return [u.id, "walkin"];
    if (within(u.party, party) || (relaxed && within(u.quietParty, party))) return [u.id, "free"];
    return [u.id, party > u.party[1] ? "small" : "large"];
  }));
}

/** One state per physical table, for drawing: free if it is part of anything this party can book. */
export function tableStates(layout: Layout, states: Map<string, UnitState>): Record<string, UnitState> {
  const out: Record<string, UnitState> = {};
  for (const table of layout.tables) out[table.id] = states.get(table.id)!;
  for (const unit of unitsOf(layout)) {
    if (states.get(unit.id) === "free") for (const id of unit.tables) out[id] = "free";
  }
  return out;
}

export type WindowProblem = "past" | "closed" | "too-far" | null;

export function bookingWindow(settings: Settings, now: VenueNow, date: string, start: number): WindowProblem {
  const until = minutesUntil(now, date, start);
  if (until <= 0) return "past";
  if (until < settings.booking.closesMinutesBefore) return "closed";
  if (daysBetween(tradingToday(settings, now), date) > settings.booking.daysAhead) return "too-far";
  return null;
}

/** At 00:30 a late bar is still working through last night's bookings. */
export function tradingToday(settings: Settings, now: VenueNow): string {
  const yesterday = addDays(now.date, -1);
  const last = startsOn(settings, yesterday).at(-1);
  const longest = Math.max(...settings.stay.map((s) => s.minutes));
  return last && last.start + longest > MIDNIGHT + now.min ? yesterday : now.date;
}

export function seatsTaken(layout: Layout, day: DayAvailability, start: number, minutes: number): number {
  return layout.tables.reduce((sum, t) => sum + (isTableFree(day, t.id, start, start + minutes) ? 0 : t.seats), 0);
}

export interface Deposit {
  rule: string;
  perPersonMinor: number;
  totalMinor: number;
}

/** The deposit a booking needs, or null. When several rules match, the largest applies. */
export function depositFor(settings: Settings, date: string, party: number): Deposit | null {
  let best: DepositRule | null = null;
  for (const rule of settings.deposits ?? []) {
    const anyDay = !rule.dates && !rule.days;
    const matches = anyDay || rule.dates?.includes(date) || rule.days?.includes(dayOf(date));
    if (matches && party >= (rule.minParty ?? 1) && rule.perPersonMinor > (best?.perPersonMinor ?? 0)) best = rule;
  }
  return best && { rule: best.name, perPersonMinor: best.perPersonMinor, totalMinor: best.perPersonMinor * party };
}

export const refundHours = (settings: Settings) => settings.depositRefundHours ?? 24;

/** Whether a guest cancelling now gets their deposit back. */
export function refundable(settings: Settings, now: VenueNow, date: string, start: number): boolean {
  return minutesUntil(now, date, start) >= refundHours(settings) * 60;
}

export function formatMoney(minor: number, currency: string): string {
  const whole = minor % 100 === 0;
  return new Intl.NumberFormat("en-GB", { style: "currency", currency, minimumFractionDigits: whole ? 0 : 2 }).format(minor / 100);
}

/** Whether a booked table, or every table in a booked join, still exists on that date. */
export function hasTable(venue: Venue, date: string, unit: string): boolean {
  const layout = layoutOn(venue, date);
  return !!layout && unit.split("+").every((id) => layout.tables.some((t) => t.id === id));
}
