import type { Venue } from "../../src/shared/types.ts";
import { hasTable } from "../../src/shared/rules.ts";
import { formatTime } from "../../src/shared/time.ts";

export interface BookedTable {
  ref: string;
  date: string;
  start: number;
  unit: string;
}

export const findOrphans = (venue: Venue, bookings: BookedTable[]) =>
  bookings.filter((b) => !hasTable(venue, b.date, b.unit)).map((b) => ({ ...b, time: formatTime(b.start) }));
