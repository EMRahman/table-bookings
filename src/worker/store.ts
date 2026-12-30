// Every database write. The primary key on table_claims is what makes double booking
// impossible; each function here is one D1 batch, which either happens completely or not
// at all.
import type { DepositStatus } from "../shared/types.ts";
import type { VenueNow } from "../shared/time.ts";
import { BLOCK } from "../shared/time.ts";
import { arrivalSlot } from "../shared/rules.ts";
import type { MadeUpBooking } from "../shared/demo.ts";
import { madeUpNote } from "../shared/demo.ts";

export interface Row {
  id: string;
  ref: string;
  token_hash: string;
  service_date: string;
  start_min: number;
  end_min: number;
  unit_id: string;
  party_size: number;
  status: string;
  expires_at: number | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
  /** Health data: kept only with the guest's agreement, given at allergies_ok_at. */
  allergies: string | null;
  allergies_ok_at: number | null;
  deposit_minor: number;
  deposit_status: DepositStatus;
  payment_id: string | null;
  demo: number;
  created_at: number;
}

/** A closure of the whole venue: one 'blocked' booking for every table at once. */
export const WHOLE_VENUE = "*";
export const HOLD_MS = 10 * 60_000;
/** Longer, because Stripe's payment pages last at least 30 minutes. */
export const PAYMENT_HOLD_MS = 40 * 60_000;

// Without 0, 1, I, L and O, which are easy to mix up when read aloud.
const REF_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function newRef(): string {
  let ref = "";
  while (ref.length < 6) {
    for (const n of crypto.getRandomValues(new Uint8Array(12))) if (n < 248 && ref.length < 6) ref += REF_LETTERS[n % 31];
  }
  return ref;
}

export function newSecret(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, "-").replace(/\//g, "_");
}

export async function hash(secret: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const claimList = (unit: string, start: number, end: number) => {
  const out: [string, number][] = [];
  if (unit === WHOLE_VENUE) return "[]";
  for (const table of unit.split("+")) for (let b = start / BLOCK; b < end / BLOCK; b++) out.push([table, b]);
  return JSON.stringify(out);
};

const NOT_CLOSED = `NOT EXISTS (SELECT 1 FROM bookings c WHERE c.service_date = ? AND c.unit_id = '*'
  AND c.status = 'blocked' AND c.start_min < ? AND c.end_min > ?)`;

/** Held bookings count only until they lapse. Takes one parameter: now. */
export const ACTIVE = "(status IN ('confirmed','seated','blocked') OR (status = 'held' AND expires_at > ?))";

const message = (error: unknown) => (error instanceof Error ? `${error.message} ${error.cause ?? ""}` : String(error));
const isClash = (error: unknown) => /UNIQUE constraint failed: table_claims/i.test(message(error));
const isRefused = (error: unknown) => /FOREIGN KEY constraint failed/i.test(message(error));
const isRefClash = (error: unknown) => /UNIQUE constraint failed: bookings\.ref/i.test(message(error));

export interface NewBooking {
  id: string;
  tokenHash: string;
  date: string;
  start: number;
  end: number;
  unit: string;
  party: number;
  status: "held" | "confirmed" | "seated" | "blocked";
  expiresAt: number | null;
  name?: string | null;
  phone?: string | null;
  notes?: string | null;
  allergies?: string | null;
  demo: boolean;
  /** Checked inside the transaction, so simultaneous bookings cannot slip past it. */
  arrivalCap?: number | null;
  replaces?: { id: string; tokenHash: string } | null;
}

/**
 * Saves a booking and claims its tables.
 * 'taken': someone else has one of the tables. 'refused': closed, or too many arrivals.
 * Nothing changes in either case, so a guest swapping tables keeps the one they had.
 */
export async function createBooking(db: D1Database, b: NewBooking, now: number): Promise<"ok" | "taken" | "refused"> {
  const slot = arrivalSlot(b.start);
  const cap = b.arrivalCap ?? null;
  for (let attempt = 0; ; attempt++) {
    const batch = [
      db.prepare("UPDATE bookings SET status = 'expired' WHERE status = 'held' AND id IN (SELECT booking_id FROM table_claims WHERE expires_at <= ?)").bind(now),
      db.prepare("DELETE FROM table_claims WHERE expires_at <= ?").bind(now),
    ];
    if (b.replaces) {
      const old = [b.replaces.id, b.replaces.tokenHash];
      batch.push(
        db.prepare("DELETE FROM table_claims WHERE booking_id IN (SELECT id FROM bookings WHERE id = ? AND token_hash = ? AND status = 'held')").bind(...old),
        db.prepare("UPDATE bookings SET status = 'expired' WHERE id = ? AND token_hash = ? AND status = 'held'").bind(...old),
      );
    }
    batch.push(
      // Inserts nothing when closed or full. The claims below then point at a booking that
      // does not exist, which breaks the foreign key and undoes the whole batch.
      db.prepare(`INSERT INTO bookings (id, ref, token_hash, service_date, start_min, end_min, unit_id, party_size, status, expires_at, name, phone, notes, allergies, allergies_ok_at, demo, created_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE ${NOT_CLOSED}
        AND (? IS NULL OR ? + (SELECT COALESCE(SUM(party_size), 0) FROM bookings
             WHERE service_date = ? AND start_min >= ? AND start_min < ? AND ${ACTIVE}) <= ?) RETURNING id`)
        .bind(b.id, newRef(), b.tokenHash, b.date, b.start, b.end, b.unit, b.party, b.status, b.expiresAt,
          b.name ?? null, b.phone ?? null, b.notes ?? null, b.allergies ?? null, b.allergies ? now : null, b.demo ? 1 : 0, now,
          b.date, b.end, b.start,
          cap, b.party, b.date, slot, slot + 30, now, cap),
      db.prepare(`INSERT INTO table_claims (service_date, table_id, block, booking_id, expires_at)
        SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), ?, ? FROM json_each(?)`)
        .bind(b.date, b.id, b.expiresAt, claimList(b.unit, b.start, b.end)),
    );
    try {
      const results = await db.batch(batch);
      // A whole-venue closure has no claims to fail, so look at the insert as well.
      return results.at(-2)!.results.length ? "ok" : "refused";
    } catch (error) {
      if (isClash(error)) return "taken";
      if (isRefused(error)) return "refused";
      if (isRefClash(error) && attempt < 3) continue;
      throw error;
    }
  }
}

export const getBooking = (db: D1Database, id: string) =>
  db.prepare("SELECT * FROM bookings WHERE id = ?").bind(id).first<Row>();

export const activeBetween = async (db: D1Database, from: string, to: string, now: number) =>
  (await db.prepare(`SELECT id, service_date, start_min, end_min, unit_id, party_size, status FROM bookings
    WHERE service_date BETWEEN ? AND ? AND ${ACTIVE}`).bind(from, to, now)
    .all<Pick<Row, "id" | "service_date" | "start_min" | "end_min" | "unit_id" | "party_size" | "status">>()).results;

export interface GuestDetails {
  name: string;
  phone: string;
  email: string | null;
  notes: string | null;
  /** Set only when the guest has agreed to us using it. */
  allergies: string | null;
}

const UNDER_LIMIT = `(? IS NULL OR (SELECT COUNT(*) FROM bookings o WHERE o.phone = ? AND o.id <> bookings.id
  AND (o.status = 'confirmed' OR (o.status = 'held' AND o.deposit_status = 'due' AND o.expires_at > ?))
  AND (o.service_date > ? OR (o.service_date = ? AND o.end_min > ?))) < ?)`;

const underLimit = (phone: string, max: number | null, now: number, local: VenueNow) =>
  [max, phone, now, local.date, local.date, local.min, max];

/**
 * Turns a live hold into a booking. D1 does not complain when an update matches nothing,
 * so the caller must look at the answer: false means the hold had gone or the limit was hit.
 */
export async function confirmHold(db: D1Database, id: string, tokenHash: string, g: GuestDetails, maxPerPhone: number | null, now: number, local: VenueNow): Promise<boolean> {
  const [updated] = await db.batch([
    db.prepare(`UPDATE bookings SET status = 'confirmed', expires_at = NULL, name = ?, phone = ?, email = ?, notes = ?, allergies = ?, allergies_ok_at = ?
      WHERE id = ? AND token_hash = ? AND status = 'held' AND expires_at > ? AND ${UNDER_LIMIT} RETURNING id`)
      .bind(g.name, g.phone, g.email, g.notes, g.allergies, g.allergies ? now : null, id, tokenHash, now, ...underLimit(g.phone, maxPerPhone, now, local)),
    releaseExpiry(db, id),
  ]);
  return updated!.results.length === 1;
}

const releaseExpiry = (db: D1Database, id: string) =>
  db.prepare("UPDATE table_claims SET expires_at = NULL WHERE booking_id = ? AND EXISTS (SELECT 1 FROM bookings WHERE id = ? AND status = 'confirmed')").bind(id, id);

/** Saves the details and keeps the table long enough to pay. The booking stays 'held'. */
export async function awaitPayment(db: D1Database, id: string, tokenHash: string, g: GuestDetails, depositMinor: number, maxPerPhone: number | null, now: number, local: VenueNow): Promise<boolean> {
  const until = now + PAYMENT_HOLD_MS;
  const [updated] = await db.batch([
    db.prepare(`UPDATE bookings SET expires_at = ?, name = ?, phone = ?, email = ?, notes = ?, allergies = ?, allergies_ok_at = ?, deposit_minor = ?, deposit_status = 'due'
      WHERE id = ? AND token_hash = ? AND status = 'held' AND expires_at > ? AND ${UNDER_LIMIT} RETURNING id`)
      .bind(until, g.name, g.phone, g.email, g.notes, g.allergies, g.allergies ? now : null, depositMinor, id, tokenHash, now, ...underLimit(g.phone, maxPerPhone, now, local)),
    db.prepare("UPDATE table_claims SET expires_at = ? WHERE booking_id = ? AND EXISTS (SELECT 1 FROM bookings WHERE id = ? AND status = 'held' AND expires_at = ?)").bind(until, id, id, until),
  ]);
  return updated!.results.length === 1;
}

/** The payment provider says the deposit is paid. Safe to call twice for one payment. */
export async function depositPaid(db: D1Database, id: string, paymentId: string, now: number): Promise<boolean> {
  const [updated] = await db.batch([
    db.prepare(`UPDATE bookings SET status = 'confirmed', expires_at = NULL, deposit_status = 'paid', payment_id = ?
      WHERE id = ? AND status = 'held' AND deposit_status = 'due' AND expires_at > ? RETURNING id`).bind(paymentId, id, now),
    releaseExpiry(db, id),
  ]);
  if (updated!.results.length === 1) return true;
  const row = await getBooking(db, id);
  return row?.payment_id === paymentId && row.deposit_status === "paid";
}

export type Closing = "completed" | "no_show" | "cancelled";

/** Ends a booking and frees its tables. */
export async function closeBooking(db: D1Database, id: string, from: string[], to: Closing, deposit: DepositStatus | null): Promise<boolean> {
  const [updated] = await db.batch([
    db.prepare(`UPDATE bookings SET status = ?, expires_at = NULL,
        deposit_status = CASE WHEN ? IS NOT NULL AND deposit_status = 'paid' THEN ? WHEN deposit_status = 'due' THEN 'none' ELSE deposit_status END
      WHERE id = ? AND status IN (SELECT value FROM json_each(?)) RETURNING id`)
      .bind(to, deposit, deposit, id, JSON.stringify(from)),
    db.prepare("DELETE FROM table_claims WHERE booking_id = ? AND EXISTS (SELECT 1 FROM bookings WHERE id = ? AND status = ?)").bind(id, id, to),
  ]);
  return updated!.results.length === 1;
}

/**
 * Moves a booking, or brings one back after a mis-tap, claiming the tables again.
 * A deposit already used or kept counts as paid once more. A refund cannot be undone.
 */
export async function placeBooking(db: D1Database, row: Row, to: { date: string; start: number; end: number; unit: string; status: "confirmed" | "seated" }, now: number): Promise<"ok" | "taken" | "refused"> {
  const here = [row.id, to.date, to.start, to.end, to.unit, to.status];
  const isHere = "EXISTS (SELECT 1 FROM bookings WHERE id = ? AND service_date = ? AND start_min = ? AND end_min = ? AND unit_id = ? AND status = ?)";
  try {
    const results = await db.batch([
      db.prepare("UPDATE bookings SET status = 'expired' WHERE status = 'held' AND id IN (SELECT booking_id FROM table_claims WHERE expires_at <= ?)").bind(now),
      db.prepare("DELETE FROM table_claims WHERE expires_at <= ?").bind(now),
      db.prepare(`UPDATE bookings SET service_date = ?, start_min = ?, end_min = ?, unit_id = ?, status = ?,
          deposit_status = CASE WHEN deposit_status IN ('used','kept') THEN 'paid' ELSE deposit_status END
        WHERE id = ? AND status = ? AND ${NOT_CLOSED} RETURNING id`)
        .bind(to.date, to.start, to.end, to.unit, to.status, row.id, row.status, to.date, to.end, to.start),
      db.prepare(`DELETE FROM table_claims WHERE booking_id = ? AND ${isHere}`).bind(row.id, ...here),
      db.prepare(`INSERT INTO table_claims (service_date, table_id, block, booking_id, expires_at)
        SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), ?, NULL FROM json_each(?) WHERE ${isHere}`)
        .bind(to.date, row.id, claimList(to.unit, to.start, to.end), ...here),
    ]);
    return results[2]!.results.length === 1 ? "ok" : "refused";
  } catch (error) {
    if (isClash(error)) return "taken";
    throw error;
  }
}

/** Confirmed to seated and back, which keeps the same claims. */
export async function setSeated(db: D1Database, id: string, from: "confirmed" | "seated", to: "confirmed" | "seated"): Promise<boolean> {
  const done = await db.prepare("UPDATE bookings SET status = ? WHERE id = ? AND status = ? RETURNING id").bind(to, id, from).all();
  return done.results.length === 1;
}

/** Corrects what we hold about a guest. The time they agreed stays the same if the allergies did. */
export async function saveDetails(db: D1Database, id: string, g: Omit<GuestDetails, "phone"> & { phone: string | null }, now: number): Promise<boolean> {
  const done = await db.prepare(`UPDATE bookings SET name = ?1, phone = ?2, email = ?3, notes = ?4, allergies = ?5,
      allergies_ok_at = CASE WHEN ?5 IS NULL THEN NULL WHEN allergies = ?5 THEN allergies_ok_at ELSE ?6 END
    WHERE id = ?7 AND status NOT IN ('blocked','held','expired') AND token_hash <> '' RETURNING id`)
    .bind(g.name, g.phone, g.email, g.notes, g.allergies, now, id).all();
  return done.results.length === 1;
}

/** The guest takes back their agreement. */
export async function forgetAllergies(db: D1Database, id: string, tokenHash: string): Promise<void> {
  await db.prepare("UPDATE bookings SET allergies = NULL, allergies_ok_at = NULL WHERE id = ? AND token_hash = ?").bind(id, tokenHash).run();
}

const NO_DETAILS = "name = NULL, phone = NULL, email = NULL, notes = NULL, allergies = NULL, allergies_ok_at = NULL";

/**
 * Leaves only counts. The ID is in the guest's private link and calendar, they were told the
 * reference, and the payment ID leads to their card, so all of them go as well. An empty
 * token_hash marks a row as erased. Its table claims must be gone first.
 */
const ERASE = `${NO_DETAILS}, payment_id = NULL, token_hash = '', id = lower(hex(randomblob(16))), ref = lower(hex(randomblob(16)))`;

export const isErased = (row: Row) => row.token_hash === "";

/** Erases one finished booking now, because the guest asked. */
export async function eraseBooking(db: D1Database, id: string, today: string): Promise<boolean> {
  const finished = "status <> 'blocked' AND token_hash <> '' AND (status IN ('completed','no_show','cancelled') OR service_date < ?)";
  const [, erased] = await db.batch([
    db.prepare(`DELETE FROM table_claims WHERE booking_id IN (SELECT id FROM bookings WHERE id = ? AND ${finished})`).bind(id, today),
    db.prepare(`UPDATE bookings SET ${ERASE} WHERE id = ? AND ${finished} RETURNING status`).bind(id, today),
  ]);
  return erased!.results.length === 1;
}

export async function purgeDemo(db: D1Database): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM table_claims WHERE booking_id IN (SELECT id FROM bookings WHERE demo = 1)"),
    db.prepare("DELETE FROM bookings WHERE demo = 1"),
  ]);
}

export async function addMadeUp(db: D1Database, bookings: MadeUpBooking[], deposit: (b: MadeUpBooking) => number, now: number): Promise<void> {
  if (!bookings.length) return;
  const rows = bookings.map((b) => {
    const minor = deposit(b);
    return [b.id, newRef(), b.date, b.start, b.end, b.unit, b.party, b.name, b.phone, madeUpNote(b), minor, minor ? "paid" : "none"];
  });
  const claims = bookings.flatMap((b) => (JSON.parse(claimList(b.unit, b.start, b.end)) as [string, number][]).map(([t, n]) => [b.date, t, n, b.id]));
  const at = (n: number) => `json_extract(value, '$[${n}]')`;
  // The IDs are the same every time, so two visitors arriving together cannot add them twice.
  await db.batch([
    db.prepare(`INSERT INTO bookings (id, ref, token_hash, service_date, start_min, end_min, unit_id, party_size, status, name, phone, notes, deposit_minor, deposit_status, demo, created_at)
      SELECT ${at(0)}, ${at(1)}, 'none', ${at(2)}, ${at(3)}, ${at(4)}, ${at(5)}, ${at(6)}, 'confirmed', ${at(7)}, ${at(8)}, ${at(9)}, ${at(10)}, ${at(11)}, 1, ? FROM json_each(?)`)
      .bind(now, JSON.stringify(rows)),
    db.prepare(`INSERT INTO table_claims (service_date, table_id, block, booking_id) SELECT ${at(0)}, ${at(1)}, ${at(2)}, ${at(3)} FROM json_each(?)`)
      .bind(JSON.stringify(claims)),
  ]);
}

/** Nightly: lapsed holds, old locks, and guest details past their keep-by date. */
export async function cleanUp(db: D1Database, today: string, eraseBefore: string, now: number): Promise<void> {
  await db.batch([
    db.prepare(`UPDATE bookings SET status = 'expired', ${NO_DETAILS} WHERE (status = 'held' AND expires_at <= ?) OR (status = 'expired' AND phone IS NOT NULL)`).bind(now),
    db.prepare("DELETE FROM table_claims WHERE service_date < ? OR expires_at <= ?").bind(today, now),
    // Normally none are left by now, but a single one would stop the erasing.
    db.prepare("DELETE FROM table_claims WHERE booking_id IN (SELECT id FROM bookings WHERE service_date < ? AND token_hash <> '')").bind(eraseBefore),
    db.prepare(`UPDATE bookings SET ${ERASE} WHERE service_date < ? AND token_hash <> ''`).bind(eraseBefore),
  ]);
}
