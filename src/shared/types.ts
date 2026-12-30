export type Day = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export type Range = [number, number];

export interface Service {
  name: string;
  days: Day[];
  /** Fixed sittings: a list of start times. */
  starts?: string[];
  /** Flexible times: from, lastStart and everyMinutes. */
  from?: string;
  lastStart?: string;
  everyMinutes?: number;
}

/**
 * A prepaid amount per guest: taken off the bill if they come, kept if they do not.
 * Applies on the listed dates, or on the listed weekdays, or every day if neither is given.
 */
export interface DepositRule {
  name: string;
  dates?: string[];
  days?: Day[];
  /** Smallest group it applies to. Leave out for every booking. */
  minParty?: number;
  perPersonMinor: number;
}

/** due: waiting for payment. used: taken off the bill. kept: a no-show or a late cancellation. */
export type DepositStatus = "none" | "due" | "paid" | "used" | "kept" | "refunded";

export interface Settings {
  name: string;
  timezone: string;
  currency: string;
  phone?: string;
  phoneCountryCode?: string;
  services: Service[];
  stay: { maxParty: number; minutes: number }[];
  resetMinutes: number;
  closedDates: string[];
  booking: {
    daysAhead: number;
    closesMinutesBefore: number;
    maxPerPhone: number | null;
    maxArrivalsPer30Min: number | null;
  };
  website: { embedOn: string[]; colour: string; font: string };
  layouts: { from: string; use: string }[];
  keepDetailsDays?: number;
  /** Who guests contact about their details. Shown on /privacy. A real venue stays shut without it. */
  privacy?: { legalName: string; address: string; email: string };
  deposits?: DepositRule[];
  /** Guests who cancel at least this long before get their deposit back. */
  depositRefundHours?: number;
}

export interface Table {
  id: string;
  shape: "rect" | "round";
  seats: number;
  party: Range;
  quietParty?: Range;
  walkInOnly?: boolean;
  /** Which sides chairs are drawn on. Default: the two longer sides. */
  chairs?: "top-bottom" | "left-right";
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Join {
  tables: string[];
  seats: number;
  party: Range;
  quietParty?: Range;
}

export interface Feature {
  type: "window" | "door" | "bar" | "zone" | "wall" | "pillar";
  label?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Layout {
  room: { width: number; height: number };
  features?: Feature[];
  tables: Table[];
  joins: Join[];
}

export interface Venue {
  settings: Settings;
  layouts: Record<string, Layout>;
}

/** Something a guest can book: one table, or tables joined together. */
export interface Unit {
  id: string;
  tables: string[];
  seats: number;
  party: Range;
  quietParty?: Range;
  walkInOnly: boolean;
}

export type UnitState = "free" | "taken" | "small" | "large" | "walkin";

/** What the public may know about one day: which tables are busy, never by whom. */
export interface DayAvailability {
  date: string;
  starts: { start: number; service: string; open: boolean }[];
  taken: Record<string, Range[]>;
  closed: Range[];
  /** Guests arriving per half hour, sent only when the venue caps arrivals. */
  arrivals: Record<string, number>;
}

export interface DaySummary {
  date: string;
  starts: { start: number; service: string; open: boolean; seatsTaken: number; seats: number; fits: boolean }[];
}

export interface SiteStatus {
  demo: boolean;
  /** No database attached: a pull request preview showing made-up bookings. */
  preview: boolean;
  bookingsOpen: boolean;
  /** False when a deposit is needed but no payment provider is connected. */
  depositsWork: boolean;
  turnstileSiteKey: string | null;
  missing: ("database" | "turnstile" | "access" | "privacy")[];
}

export interface StubMessage {
  channel: "text" | "email" | "venue";
  to: string;
  body: string;
}

export interface GuestBooking {
  id: string;
  ref: string;
  date: string;
  start: number;
  end: number;
  unit: string;
  party: number;
  status: string;
  name: string | null;
  /** Whether we hold allergies, so the guest can remove them. Not what they are. */
  hasAllergies: boolean;
  depositMinor: number;
  depositStatus: DepositStatus;
}

export interface StaffBooking extends GuestBooking {
  phone: string | null;
  email: string | null;
  notes: string | null;
  allergies: string | null;
  erased: boolean;
  expiresAt: number | null;
  /** The booked table no longer exists in that day's layout. */
  needsTable: boolean;
}
