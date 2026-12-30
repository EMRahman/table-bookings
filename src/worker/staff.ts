import type { StaffBooking } from "../shared/types.ts";
import { BLOCK, isDate, venueNow } from "../shared/time.ts";
import { hasTable, layoutOn, stayFor, tradingToday, unitsOf } from "../shared/rules.ts";
import { normalisePhone } from "../shared/phone.ts";
import { venue } from "../generated/venue.ts";
import { isDemo, type Env } from "./env.ts";
import { json, Problem, readBody, text, whole } from "./http.ts";
import { requireStaff, type Staff } from "./access.ts";
import { fillEmptyDemo } from "./diary.ts";
import { allergiesFrom, emailFrom, siteStatus } from "./guest.ts";
import { notify } from "./notify.ts";
import { refund } from "./payments.ts";
import { ACTIVE, closeBooking, createBooking, eraseBooking, getBooking, hash, isErased, newSecret, placeBooking, saveDetails, setSeated, WHOLE_VENUE, type Row } from "./store.ts";

const { settings } = venue;
const madeUp = (b: Row) => b.id.startsWith("demo-");
const ASK_FIRST = "Allergies are health details. Tick to say the guest agreed to you noting them, or leave them out.";

function staffView(b: Row, staff: Staff): StaffBooking {
  const hide = staff.hideDetails && !madeUp(b) && b.status !== "blocked";
  const mask = (value: string | null) => (value && hide ? "Hidden in the demo" : value);
  return {
    id: b.id, ref: b.ref, date: b.service_date, start: b.start_min, end: b.end_min, unit: b.unit_id, party: b.party_size,
    status: b.status, expiresAt: b.expires_at, depositMinor: b.deposit_minor, depositStatus: b.deposit_status,
    name: hide && b.name ? `${b.name.slice(0, 1)}…` : b.name, phone: mask(b.phone), email: mask(b.email), notes: mask(b.notes), allergies: mask(b.allergies),
    hasAllergies: !!b.allergies, erased: isErased(b),
    needsTable: b.unit_id !== WHOLE_VENUE && ["confirmed", "seated"].includes(b.status) && !hasTable(venue, b.service_date, b.unit_id),
  };
}

function phoneFrom(body: Record<string, unknown>): string | null {
  const typed = text(body, "phone", 40);
  const phone = typed && normalisePhone(typed, settings.phoneCountryCode);
  if (typed && !phone) throw new Problem(400, "phone", "Check the phone number, or leave it empty.");
  return phone;
}

function time(body: Record<string, unknown>, field: string): number {
  const value = whole(body, field, 0, 2880);
  if (value % BLOCK) throw new Problem(400, "bad_request", "Times go in 15-minute steps.");
  return value;
}

function date(body: Record<string, unknown>): string {
  if (!isDate(body.date)) throw new Problem(400, "bad_request", "Please choose a date.");
  return body.date;
}

function unitOn(day: string, id: unknown, party: number): string {
  const layout = layoutOn(venue, day);
  const unit = layout && unitsOf(layout).find((u) => u.id === id);
  if (!unit) throw new Problem(422, "no_such_table", "That table is not in the floor plan for this date.");
  if (party > unit.seats) throw new Problem(422, "wrong_size", `Table ${unit.id} has ${unit.seats} seats, not enough for ${party}.`);
  return unit.id;
}

const TAKEN = new Problem(409, "taken", "That table is already taken for part of that time. Choose another, or a shorter stay.");
const CLOSED = new Problem(409, "closed", "The venue is marked closed then. Remove the closure first.");

function outcome(result: "ok" | "taken" | "refused"): void {
  if (result === "taken") throw TAKEN;
  if (result === "refused") throw CLOSED;
}

async function add(env: Env, db: D1Database, body: Record<string, unknown>, now: number): Promise<string> {
  const day = date(body);
  const start = time(body, "start");
  const party = whole(body, "party", 1, 200);
  const minutes = body.minutes === undefined || body.minutes === null ? stayFor(settings, party) : time(body, "minutes");
  if (minutes < BLOCK) throw new Problem(400, "bad_request", "The stay is too short.");
  const id = crypto.randomUUID();
  outcome(await createBooking(db, {
    id, tokenHash: await hash(newSecret()), date: day, start, end: start + minutes, unit: unitOn(day, body.unit, party), party,
    status: body.seated === true ? "seated" : "confirmed", expiresAt: null,
    name: text(body, "name", 80) ?? "Walk-in", phone: phoneFrom(body), notes: text(body, "notes", 500), allergies: allergiesFrom(body, ASK_FIRST), demo: isDemo(env),
  }, now));
  return id;
}

/** Blocks one table, or closes the whole venue when the table is '*'. */
async function block(env: Env, db: D1Database, body: Record<string, unknown>, now: number): Promise<{ id: string; standing: { ref: string; start: number }[] }> {
  const day = date(body);
  const start = time(body, "start");
  const end = time(body, "end");
  if (end <= start) throw new Problem(400, "bad_request", "The end must be after the start.");
  const whole = body.unit === WHOLE_VENUE;
  const id = crypto.randomUUID();
  outcome(await createBooking(db, {
    id, tokenHash: await hash(newSecret()), date: day, start, end, unit: whole ? WHOLE_VENUE : unitOn(day, body.unit, 0), party: 0,
    status: "blocked", expiresAt: null, name: text(body, "reason", 80), demo: isDemo(env),
  }, now));
  if (!whole) return { id, standing: [] };
  // Closing does not cancel anyone. Tell staff who still needs a phone call.
  const { results } = await db.prepare(`SELECT ref, start_min AS start FROM bookings WHERE service_date = ? AND start_min < ? AND end_min > ?
    AND unit_id <> '*' AND status <> 'blocked' AND ${ACTIVE} ORDER BY start_min`).bind(day, end, start, now).all<{ ref: string; start: number }>();
  return { id, standing: results };
}

async function setStatus(env: Env, db: D1Database, row: Row, to: unknown, now: number): Promise<void> {
  const changed = new Problem(409, "changed", "This booking has changed since you opened it. The list has been refreshed.");
  if (to === row.status) return;
  if (row.status === "blocked") {
    if (to !== "cancelled" || !(await closeBooking(db, row.id, ["blocked"], "cancelled", null))) throw changed;
    return;
  }
  if (row.status === "held" || row.status === "expired") throw new Problem(409, "held", "A guest is still filling in this booking.");
  if (to === "confirmed" || to === "seated") {
    if (row.status === "confirmed" || row.status === "seated") {
      if (!(await setSeated(db, row.id, row.status, to))) throw changed;
    } else {
      if (row.deposit_status === "refunded") throw new Problem(409, "refunded", "This deposit was refunded, so the booking cannot be brought back. Add a new one.");
      outcome(await placeBooking(db, row, { date: row.service_date, start: row.start_min, end: row.end_min, unit: row.unit_id, status: to }, now));
    }
    return;
  }
  // Came: the deposit comes off the bill. No-show: it is kept. Cancelled by the venue: refunded.
  const deposit = { completed: "used", no_show: "kept", cancelled: "refunded" } as const;
  if (to !== "completed" && to !== "no_show" && to !== "cancelled") throw new Problem(400, "bad_request", "That is not a booking status.");
  if (!(await closeBooking(db, row.id, ["confirmed", "seated"], to, deposit[to]))) throw changed;
  if (to === "cancelled") {
    const saved = (await getBooking(db, row.id))!;
    if (row.deposit_status === "paid") await refund(env, saved);
    await notify(env, "cancelled", saved, "");
  }
}

async function move(db: D1Database, row: Row, body: Record<string, unknown>, now: number): Promise<void> {
  if (row.status !== "confirmed" && row.status !== "seated") throw new Problem(409, "changed", "Only an upcoming or seated booking can be moved.");
  const day = date(body);
  const start = time(body, "start");
  outcome(await placeBooking(db, row, {
    date: day, start, end: start + (row.end_min - row.start_min), unit: unitOn(day, body.unit, row.party_size), status: row.status,
  }, now));
}

async function correct(db: D1Database, row: Row, body: Record<string, unknown>, now: number): Promise<void> {
  const name = text(body, "name", 80);
  if (!name) throw new Problem(400, "name", "Please enter a name.");
  const guest = { name, phone: phoneFrom(body), email: emailFrom(body), notes: text(body, "notes", 500), allergies: allergiesFrom(body, ASK_FIRST, row.allergies) };
  if (!(await saveDetails(db, row.id, guest, now))) throw new Problem(409, "changed", "There are no guest details here to change.");
}

export async function staffApi(request: Request, env: Env, path: string, now: number): Promise<Response | null> {
  const staff = await requireStaff(request, env);
  if (!env.DB) throw new Problem(503, "preview", "This preview has no bookings database, so the staff page is empty.");
  const db = env.DB;
  const today = tradingToday(settings, venueNow(settings.timezone, now));

  if (request.method === "GET") {
    const day = /^\/api\/staff\/day(?:\/([\d-]+))?$/.exec(path);
    if (day) {
      const shown = day[1] ?? today;
      await fillEmptyDemo(env, today, now);
      if (!isDate(shown)) throw new Problem(400, "bad_request", "Please check the date.");
      const { results } = await db.prepare(`SELECT * FROM bookings WHERE service_date = ? AND (status IN ('completed','no_show','cancelled') OR ${ACTIVE}) ORDER BY start_min, unit_id`)
        .bind(shown, now).all<Row>();
      return json({ today, date: shown, status: siteStatus(env), bookings: results.filter((b) => b.status !== "cancelled" || b.phone || b.name).map((b) => staffView(b, staff)) });
    }
    return null;
  }
  if (request.method !== "POST") return null;
  // The login is a cookie, so make sure the request came from the staff page itself.
  if (request.headers.get("Origin") !== new URL(request.url).origin) throw new Problem(403, "origin", "Please use the staff page.");
  const body = await readBody(request);
  if (path === "/api/staff/bookings") return json({ id: await add(env, db, body, now) }, 201);
  if (path === "/api/staff/blocks") return json(await block(env, db, body, now), 201);
  // Sent in the body, not the address, because addresses end up in logs.
  if (path === "/api/staff/search") {
    const q = text(body, "q", 80) ?? "";
    if (q.length < 2) return json({ bookings: [] });
    const like = (v: string) => `%${v.replace(/[\\%_]/g, "\\$&")}%`;
    const digits = normalisePhone(q, settings.phoneCountryCode) ?? q.replace(/[\s+]/g, "").replace(/^0/, "");
    const phone = /^\+?\d{3,}$/.test(digits) ? like(digits) : null;
    // In the public demo, search only the made-up bookings: a match would give someone away.
    const { results } = await db.prepare(`SELECT * FROM bookings WHERE (name LIKE ?1 ESCAPE '\\' OR email LIKE ?1 ESCAPE '\\' OR ref = ?2 OR (?3 IS NOT NULL AND phone LIKE ?3 ESCAPE '\\'))
      AND status NOT IN ('blocked','expired','held') ${staff.hideDetails ? "AND id LIKE 'demo-%'" : ""} ORDER BY service_date DESC, start_min LIMIT 30`)
      .bind(like(q), q.toUpperCase(), phone).all<Row>();
    return json({ bookings: results.map((b) => staffView(b, staff)) });
  }
  const action = /^\/api\/staff\/bookings\/([\w+*-]+)\/(status|move|details|erase)$/.exec(decodeURIComponent(path));
  if (!action) return null;
  const row = await getBooking(db, action[1]!);
  if (!row) throw new Problem(404, "not_found", "That booking no longer exists.");
  if (isErased(row)) throw new Problem(409, "erased", "This guest's details were erased, so the booking cannot be changed. Add a new one.");
  if (action[2] === "erase") {
    if (!(await eraseBooking(db, row.id, today))) throw new Problem(409, "not_finished", "This booking is not finished. Cancel it first, then erase the details.");
    return json({ erased: true }); // the row has a new ID now, so there is nothing to send back
  }
  if (action[2] === "details") {
    // Otherwise any visitor could write something for everyone else to read.
    if (staff.hideDetails) throw new Problem(403, "demo", "Anyone can open this demo, so names and notes cannot be changed here.");
    await correct(db, row, body, now);
  } else if (action[2] === "move") await move(db, row, body, now);
  else await setStatus(env, db, row, body.status, now);
  return json({ booking: staffView((await getBooking(db, row.id))!, staff) });
}
