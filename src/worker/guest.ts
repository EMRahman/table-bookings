import type { GuestBooking, SiteStatus } from "../shared/types.ts";
import { isDate, minutesUntil, venueNow } from "../shared/time.ts";
import { arrivalsFull, bookingWindow, depositFor, layoutOn, maxParty, refundable, startsOn, stayFor, tradingToday, unitsOf, unitStates } from "../shared/rules.ts";
import { normalisePhone } from "../shared/phone.ts";
import { venue } from "../generated/venue.ts";
import { hasAccess, hasTurnstile, isDemo, type Env } from "./env.ts";
import { json, Problem, readBody, text, whole } from "./http.ts";
import { dayAvailability, daySummaries } from "./diary.ts";
import { notify } from "./notify.ts";
import { paymentsWork, refund, startPayment } from "./payments.ts";
import { requireHuman } from "./turnstile.ts";
import { awaitPayment, closeBooking, confirmHold, createBooking, depositPaid, forgetAllergies, getBooking, hash, HOLD_MS, newSecret, type GuestDetails, type Row } from "./store.ts";

const { settings } = venue;
const PREVIEW_ID = "preview";

export function siteStatus(env: Env): SiteStatus {
  const missing: SiteStatus["missing"] = [];
  if (!env.DB) missing.push("database");
  if (!hasTurnstile(env)) missing.push("turnstile");
  if (!hasAccess(env)) missing.push("access");
  if (!settings.privacy) missing.push("privacy");
  return {
    demo: isDemo(env),
    preview: !env.DB && isDemo(env),
    // A real venue stays shut until every step of the setup is done.
    bookingsOpen: isDemo(env) || missing.length === 0,
    depositsWork: paymentsWork(env),
    turnstileSiteKey: env.DB && hasTurnstile(env) ? env.TURNSTILE_SITE_KEY! : null,
    missing,
  };
}

export const guestView = (b: Row): GuestBooking => ({
  id: b.id, ref: b.ref, date: b.service_date, start: b.start_min, end: b.end_min, unit: b.unit_id,
  party: b.party_size, status: b.status, name: b.name, hasAllergies: !!b.allergies, depositMinor: b.deposit_minor, depositStatus: b.deposit_status,
});

const clientIp = (request: Request) => request.headers.get("CF-Connecting-IP") ?? "unknown";

async function limit(env: Env, request: Request): Promise<void> {
  const result = await env.GUEST_LIMITER?.limit({ key: clientIp(request) });
  if (result && !result.success) throw new Problem(429, "slow_down", "Too many tries in a short time. Please wait a minute.");
}

function requireOpen(env: Env): void {
  if (!siteStatus(env).bookingsOpen) throw new Problem(503, "not_open", "Online booking is not open yet.");
}

/** The guest's booking, only if they hold the secret from its private link. */
async function ownBooking(env: Env, request: Request, id: string): Promise<{ row: Row; tokenHash: string; secret: string; db: D1Database }> {
  const notFound = new Problem(404, "not_found", "We could not find that booking. Check that you copied the whole link.");
  const secret = /^Bearer (\S{10,100})$/.exec(request.headers.get("Authorization") ?? "")?.[1];
  if (!env.DB || !secret) throw notFound;
  const row = await getBooking(env.DB, id);
  const tokenHash = await hash(secret);
  if (!row || row.token_hash !== tokenHash) throw notFound;
  return { row, tokenHash, secret, db: env.DB };
}

const privateLink = (request: Request, id: string, secret: string) => `${new URL(request.url).origin}/booking#${id}.${secret}`;

async function hold(request: Request, env: Env, now: number): Promise<Response> {
  requireOpen(env);
  await limit(env, request);
  const body = await readBody(request);
  const local = venueNow(settings.timezone, now);
  const date = body.date;
  if (!isDate(date)) throw new Problem(400, "bad_request", "Please choose a date.");
  const start = whole(body, "start", 0, 2880);
  const party = whole(body, "party", 1, 1000);
  const layout = layoutOn(venue, date);
  if (!layout || !startsOn(settings, date).some((s) => s.start === start)) throw new Problem(422, "no_such_time", "We do not take bookings at that time.");
  const shut = bookingWindow(settings, local, date, start);
  if (shut) throw new Problem(422, shut, shut === "too-far" ? `You can book up to ${settings.booking.daysAhead} days ahead.` : "Online booking for that time has closed.");
  if (party > maxParty(layout)) throw new Problem(422, "too_many", `For more than ${maxParty(layout)} guests, please phone us${settings.phone ? ` on ${settings.phone}` : ""}.`);
  if (depositFor(settings, date, party) && !paymentsWork(env)) throw new Problem(422, "phone_us", `This date needs a deposit, which we cannot take online yet. Please phone us${settings.phone ? ` on ${settings.phone}` : ""}.`);
  const unit = unitsOf(layout).find((u) => u.id === body.unit);
  if (!unit) throw new Problem(422, "no_such_table", "We could not find that table. Please choose another.");

  let replaces: { id: string; tokenHash: string } | null = null;
  if (body.replaces && typeof body.replaces === "object") {
    const old = body.replaces as Record<string, unknown>;
    if (typeof old.id === "string" && typeof old.secret === "string") replaces = { id: old.id, tokenHash: await hash(old.secret) };
  }
  const day = await dayAvailability(env, date, now, local, replaces?.id ?? null);
  if (arrivalsFull(settings, day, start, party)) throw new Problem(409, "busy", "Too many guests are arriving around then. Please choose another time.");
  const state = unitStates(settings, layout, day, start, party).get(unit.id);
  if (state === "taken") throw new Problem(409, "taken", "That table has just been taken. Please choose another.");
  if (state === "walkin") throw new Problem(422, "walk_in", "That table is kept for walk-ins.");
  if (state !== "free") throw new Problem(422, "wrong_size", `That table is not for a group of ${party}.`);

  const end = start + stayFor(settings, party);
  const expiresAt = now + HOLD_MS;
  const secret = newSecret();
  if (!env.DB) return json({ id: PREVIEW_ID, secret, start, end, expiresAt }, 201);
  await requireHuman(env, body.turnstile, clientIp(request));
  const id = crypto.randomUUID();
  const result = await createBooking(env.DB, {
    id, tokenHash: await hash(secret), date, start, end, unit: unit.id, party, status: "held", expiresAt,
    demo: isDemo(env), arrivalCap: settings.booking.maxArrivalsPer30Min, replaces,
  }, now);
  if (result === "taken") throw new Problem(409, "taken", "That table has just been taken. Please choose another.");
  if (result === "refused") throw new Problem(409, "busy", "That time has just filled up. Please choose another.");
  return json({ id, secret, start, end, expiresAt }, 201);
}

export function emailFrom(body: Record<string, unknown>): string | null {
  const email = text(body, "email", 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Problem(400, "email", "Please check the email address, or leave it empty.");
  return email;
}

/** Allergies are health data, so nothing is saved unless the guest agreed. `agreed` is what they already agreed to. */
export function allergiesFrom(body: Record<string, unknown>, refusal: string, agreed: string | null = null): string | null {
  const allergies = text(body, "allergies", 300);
  if (allergies && allergies !== agreed && body.allergiesOk !== true) throw new Problem(400, "allergies", refusal);
  return allergies;
}

function details(body: Record<string, unknown>): GuestDetails {
  const name = text(body, "name", 80);
  if (!name) throw new Problem(400, "name", "Please enter your name.");
  const phone = normalisePhone(text(body, "phone", 40) ?? "", settings.phoneCountryCode);
  if (!phone) throw new Problem(400, "phone", "Please enter a full phone number, such as 07700 900123.");
  const email = emailFrom(body);
  const allergies = allergiesFrom(body, "Please tick the box so we may use your allergy details, or leave them out and tell us by phone.");
  return { name, phone, email, notes: text(body, "notes", 500), allergies };
}

/** Explains why a hold could not be confirmed. */
function whyNot(row: Row | null, now: number): Problem {
  if (row?.status === "held" && row.expires_at! > now) {
    return new Problem(409, "phone_limit", `This phone number already has ${settings.booking.maxPerPhone} upcoming bookings, which is the most we allow.`);
  }
  return new Problem(410, "expired", "Your 10 minutes ran out, so the table was released. Please choose again.");
}

async function confirm(request: Request, env: Env, id: string, now: number): Promise<Response> {
  requireOpen(env);
  await limit(env, request);
  const guest = details(await readBody(request.clone() as Request));
  if (!env.DB) return previewBooking(request, guest);
  const { row, tokenHash, secret, db } = await ownBooking(env, request, id);
  const link = privateLink(request, id, secret);
  if (row.status === "confirmed") return json({ booking: guestView(row), messages: [] }); // pressed twice
  if (depositFor(settings, row.service_date, row.party_size)) throw new Problem(422, "deposit_needed", "This booking needs a deposit first.");
  const local = venueNow(settings.timezone, now);
  if (!(await confirmHold(db, id, tokenHash, guest, settings.booking.maxPerPhone, now, local))) {
    const latest = await getBooking(db, id);
    if (latest?.status === "confirmed") return json({ booking: guestView(latest), messages: [] });
    throw whyNot(latest, now);
  }
  const saved = (await getBooking(db, id))!;
  return json({ booking: guestView(saved), messages: await notify(env, "confirmed", saved, link) });
}

/** A preview has no database, so it can only show what the last page would look like. */
async function previewBooking(request: Request, guest: GuestDetails): Promise<Response> {
  const b = await readBody(request);
  const [date, start, party] = [b.date, whole(b, "start", 0, 2880), whole(b, "party", 1, 100)];
  if (!isDate(date)) throw new Problem(400, "bad_request", "Please choose a date.");
  const booking: GuestBooking = {
    id: PREVIEW_ID, ref: "SAMPLE", date, start, end: start + stayFor(settings, party), unit: text(b, "unit", 60) ?? "", party,
    status: "confirmed", name: guest.name, hasAllergies: false, depositMinor: 0, depositStatus: "none",
  };
  return json({ booking, messages: [] });
}

async function checkout(request: Request, env: Env, id: string, now: number): Promise<Response> {
  requireOpen(env);
  await limit(env, request);
  const guest = details(await readBody(request));
  const { row, tokenHash, secret, db } = await ownBooking(env, request, id);
  const deposit = depositFor(settings, row.service_date, row.party_size);
  if (!deposit) throw new Problem(422, "no_deposit", "This booking does not need a deposit.");
  if (!paymentsWork(env)) throw new Problem(503, "phone_us", "We cannot take deposits online yet. Please phone us.");
  const local = venueNow(settings.timezone, now);
  if (!(await awaitPayment(db, id, tokenHash, guest, deposit.totalMinor, settings.booking.maxPerPhone, now, local))) throw whyNot(await getBooking(db, id), now);
  return json({ url: await startPayment(env, new URL(request.url).origin, (await getBooking(db, id))!, secret) });
}

/** Demo only: stands in for the payment provider telling us the money has arrived. */
async function simulatePayment(request: Request, env: Env, id: string, now: number): Promise<Response> {
  if (!isDemo(env)) throw new Problem(404, "not_found", "Not found.");
  await limit(env, request);
  const { secret, db } = await ownBooking(env, request, id);
  if (!(await depositPaid(db, id, `simulated-${id}`, now))) throw whyNot(null, now);
  const saved = (await getBooking(db, id))!;
  return json({ booking: guestView(saved), messages: await notify(env, "confirmed", saved, privateLink(request, id, secret)) });
}

async function cancel(request: Request, env: Env, id: string, now: number): Promise<Response> {
  await limit(env, request);
  const { row, secret, db } = await ownBooking(env, request, id);
  const local = venueNow(settings.timezone, now);
  if (row.status !== "cancelled") {
    if (row.status === "confirmed" && minutesUntil(local, row.service_date, row.start_min) <= 0) throw new Problem(409, "too_late", "This booking has already started. Please phone us instead.");
    const back = refundable(settings, local, row.service_date, row.start_min);
    if (!(await closeBooking(db, id, ["held", "confirmed"], "cancelled", back ? "refunded" : "kept"))) throw new Problem(409, "closed", "This booking can no longer be cancelled online.");
  }
  const saved = (await getBooking(db, id))!;
  if (row.deposit_status === "paid" && saved.deposit_status === "refunded") await refund(env, saved);
  const messages = row.status === "confirmed" ? await notify(env, "cancelled", saved, privateLink(request, id, secret)) : [];
  return json({ booking: guestView(saved), messages });
}

/** Taking agreement back has to be as easy as giving it, so it needs no phone call. */
async function dropAllergies(request: Request, env: Env, id: string): Promise<Response> {
  await limit(env, request);
  const { tokenHash, db } = await ownBooking(env, request, id);
  await forgetAllergies(db, id, tokenHash);
  return json({ booking: guestView((await getBooking(db, id))!) });
}

export async function guestApi(request: Request, env: Env, path: string, now: number): Promise<Response | null> {
  const url = new URL(request.url);
  const local = venueNow(settings.timezone, now);
  const today = tradingToday(settings, local);

  if (request.method === "GET") {
    if (path === "/api/status") return json(siteStatus(env));
    if (!env.DB && !isDemo(env)) throw new Problem(503, "not_open", "Online booking is not open yet.");
    if (path === "/api/availability") {
      const from = url.searchParams.get("from") ?? today;
      const days = Number(url.searchParams.get("days") ?? 14);
      const party = Number(url.searchParams.get("party") ?? 2);
      if (!isDate(from) || from < today || !Number.isInteger(days) || days < 1 || days > 31 || !Number.isInteger(party) || party < 1) throw new Problem(400, "bad_request", "Please check the dates.");
      return json({ today, days: await daySummaries(env, from, days, party, now, local) });
    }
    const date = /^\/api\/availability\/([\d-]+)$/.exec(path)?.[1];
    if (date !== undefined) {
      if (!isDate(date)) throw new Problem(400, "bad_request", "Please check the date.");
      return json(await dayAvailability(env, date, now, local, url.searchParams.get("mine")));
    }
    const id = /^\/api\/bookings\/([\w-]+)$/.exec(path)?.[1];
    if (id) {
      const { row } = await ownBooking(env, request, id);
      return json({ booking: guestView(row), refundable: refundable(settings, local, row.service_date, row.start_min) });
    }
    return null;
  }
  if (request.method !== "POST") return null;
  if (path === "/api/holds") return hold(request, env, now);
  const action = /^\/api\/bookings\/([\w-]+)\/(confirm|checkout|simulate-payment|cancel|forget-allergies)$/.exec(path);
  if (!action) return null;
  const run = { confirm, checkout, "simulate-payment": simulatePayment, cancel, "forget-allergies": dropAllergies }[action[2] as "confirm" | "checkout" | "simulate-payment" | "cancel" | "forget-allergies"];
  return run(request, env, action[1]!, now);
}
