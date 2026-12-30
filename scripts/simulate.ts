// npm run simulate: many guests and staff at once, against the real Worker and a local
// database. Works on throwaway copies, so it never touches your own data. When everyone has
// finished it reads the database directly and checks that nobody was double booked.
//
//   npm run simulate                    your venue, and the bar and café examples
//   npm run simulate -- --guests 500    more guests per venue
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { DayAvailability, DaySummary, Venue } from "../src/shared/types.ts";
import { arrivalSlot, depositFor, layoutOn, maxParty, stayFor, unitsOf, unitStates } from "../src/shared/rules.ts";
import { readVenue, root } from "./lib/venue.ts";

const flag = (name: string, fallback: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : fallback;
};
const GUESTS = flag("guests", 250);
const AT_ONCE = flag("at-once", 25);

interface Reply { status: number; body: any }
interface Saved { id: string; service_date: string; start_min: number; end_min: number; unit_id: string; party_size: number; status: string; phone: string | null; deposit_status: string; deposit_minor: number }
interface Claim { service_date: string; table_id: string; block: number; booking_id: string }

const pick = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)]!;
const chance = (p: number) => Math.random() < p;
const freePort = () => new Promise<number>((resolve) => {
  const server = createServer().listen(0, "127.0.0.1", () => {
    const { port } = server.address() as { port: number };
    server.close(() => resolve(port));
  });
});

async function simulate(dir: string): Promise<{ lines: string[]; failures: string[] }> {
  const venue: Venue = readVenue(join(root, dir));
  const { settings } = venue;
  const copy = mkdtempSync(join(tmpdir(), "table-bookings-"));
  let server: ChildProcess | null = null;
  const failures: string[] = [];
  const lines: string[] = [];
  const tally = new Map<string, number>();
  const count = (what: string): void => { tally.set(what, (tally.get(what) ?? 0) + 1); };
  const n = (what: string) => tally.get(what) ?? 0;
  const times: number[] = [];
  const slow: string[] = [];

  try {
    for (const item of ["package.json", "tsconfig.json", "wrangler.jsonc", "src", "scripts", "schema", "migrations"]) cpSync(join(root, item), join(copy, item), { recursive: true });
    cpSync(join(root, dir), join(copy, "venue"), { recursive: true });
    symlinkSync(join(root, "node_modules"), join(copy, "node_modules"));
    mkdirSync(join(copy, "dist"));
    const port = await freePort();
    const base = `http://localhost:${port}`;
    const wrangler = join(root, "node_modules/.bin/wrangler");
    const env = { ...process.env, VENUE_DIR: "", WRANGLER_SEND_METRICS: "false" };
    let log = "";
    server = spawn(wrangler, ["dev", "--port", String(port), "--inspector-port", "0", "--show-interactive-dev-session=false"], { cwd: copy, env, detached: true });
    server.stdout!.on("data", (d) => { log += d; });
    server.stderr!.on("data", (d) => { log += d; });

    /** One request. `ip` stands for one visitor, because the site limits each address. */
    const call = async (ip: string, path: string, body?: unknown, secret?: string): Promise<Reply> => {
      const began = performance.now();
      const response = await fetch(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { "CF-Connecting-IP": ip, Origin: base, ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(secret ? { Authorization: `Bearer ${secret}` } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const reply = { status: response.status, body: await response.json() };
      const took = performance.now() - began;
      times.push(took);
      if (took > 1500) slow.push(`${path.split("?")[0]} ${Math.round(took)} ms`);
      count("requests");
      if (response.status >= 500) failures.push(`${path} answered ${response.status}: ${JSON.stringify(reply.body)}`);
      if (response.status === 429) count("rate limited");
      return reply;
    };

    for (let i = 0; ; i++) {
      try {
        await fetch(`${base}/api/status`);
        break;
      } catch {
        if (i > 150 || server.exitCode !== null) throw new Error(`The local server did not start:\n${log.slice(-1500)}`);
        await sleep(200);
      }
    }
    await call("10.0.0.1", "/api/availability"); // creates the tables and the made-up bookings
    const madeUp = async () => (await call("10.0.0.1", "/api/availability")).body.days as DaySummary[];

    /* 1. A rush: everyone wants the same table at the same moment. */
    const rushDay = (await madeUp()).flatMap((d) => d.starts.filter((s) => s.fits).map((s) => ({ date: d.date, start: s.start }))).at(-1)!;
    const seen = (await call("10.0.0.1", `/api/availability/${rushDay.date}`)).body as DayAvailability;
    const rushUnit = [...unitStates(settings, layoutOn(venue, rushDay.date)!, seen, rushDay.start, 2)].find(([, s]) => s === "free")![0];
    const rush = await Promise.all(Array.from({ length: 50 }, (_, i) => call(`10.1.0.${i}`, "/api/holds", { ...rushDay, unit: rushUnit, party: 2 })));
    const winners = rush.filter((r) => r.status === 201);
    lines.push(`Rush: 50 guests tapped table ${rushUnit} together, ${winners.length} got it`);
    if (winners.length !== 1) failures.push(`${winners.length} guests got the same table in the rush`);
    await call("10.1.0.99", `/api/bookings/${winners[0]?.body.id}/cancel`, {}, winners[0]?.body.secret);

    /* 2. Ordinary guests, with staff working at the same time. */
    const told = new Map<string, { state: "confirmed" | "cancelled"; phone: string }>();
    const touched = new Set<string>(); // staff changed it, so the guest's last answer may be old
    const phones = Array.from({ length: Math.ceil(GUESTS * 0.8) }, (_, i) => `07700 9${String(i).padStart(5, "0")}`);

    async function guest(i: number): Promise<void> {
      const ip = `10.2.${i >> 8}.${i & 255}`;
      const biggest = Math.max(...Object.values(venue.layouts).map(maxParty));
      const party = chance(0.6) ? 1 + Math.floor(Math.random() * 2) : 1 + Math.floor(Math.random() * biggest);
      const { days } = (await call(ip, `/api/availability?party=${party}`)).body as { days: DaySummary[] };
      // Most people want the same few busy days.
      const wanted = days.filter((d) => d.starts.some((s) => s.fits));
      const date = chance(0.7) ? wanted.slice(0, 3) : wanted;
      if (!date.length) return count("found nothing free");
      const day = pick(date);
      let hold: { id: string; secret: string; unit: string; start: number } | null = null;

      const tryHold = async (replaces: typeof hold): Promise<typeof hold> => {
        for (let attempt = 0; attempt < 4; attempt++) {
          const start = pick(day.starts.filter((s) => s.fits)).start;
          const now = (await call(ip, `/api/availability/${day.date}${replaces ? `?mine=${replaces.id}` : ""}`)).body as DayAvailability;
          const free = [...unitStates(settings, layoutOn(venue, day.date)!, now, start, party)].filter(([, s]) => s === "free").map(([id]) => id);
          if (!free.length) continue;
          await sleep(Math.random() * 60); // looking at the plan while others book
          const unit = pick(free);
          const r = await call(ip, "/api/holds", { date: day.date, start, unit, party, ...(replaces ? { replaces: { id: replaces.id, secret: replaces.secret } } : {}) });
          if (r.status === 201) return { id: r.body.id, secret: r.body.secret, unit, start };
          count(`refused: ${r.body.error.code}`);
          if (r.status !== 409 && r.status !== 422 && r.status !== 429) failures.push(`hold answered ${r.status}`);
        }
        return null;
      };
      hold = await tryHold(null);
      if (!hold) return count("gave up");
      if (chance(0.15)) {
        const swapped = await tryHold(hold);
        if (swapped) { count("swapped tables"); hold = swapped; }
      }
      if (chance(0.08)) return count("walked away");
      const phone = pick(phones);
      const who = { name: `Guest ${i}`, phone, ...(chance(0.1) ? { allergies: "Nuts", allergiesOk: true } : {}) };
      const deposit = depositFor(settings, day.date, party);
      let done: Reply;
      if (deposit) {
        const unpaid = await call(ip, `/api/bookings/${hold.id}/confirm`, who, hold.secret);
        if (unpaid.status === 200) failures.push(`${hold.id} was confirmed without its deposit`);
        const pay = await call(ip, `/api/bookings/${hold.id}/checkout`, who, hold.secret);
        if (pay.status !== 200) return count(`refused: ${pay.body.error.code}`);
        if (chance(0.12)) {
          await call(ip, `/api/bookings/${hold.id}/cancel`, {}, hold.secret);
          return count("backed out of paying");
        }
        // The payment message can arrive more than once.
        [done] = await Promise.all([1, 2].map(() => call(ip, `/api/bookings/${hold!.id}/simulate-payment`, {}, hold!.secret))) as [Reply, Reply];
        if (done.status === 200) count("paid a deposit");
      } else {
        [done] = await Promise.all((chance(0.2) ? [1, 2] : [1]).map(() => call(ip, `/api/bookings/${hold!.id}/confirm`, who, hold!.secret))) as [Reply];
      }
      if (done.status !== 200) return count(`refused: ${done.body.error.code}`);
      count("booked");
      told.set(hold.id, { state: "confirmed", phone });
      if (chance(0.12)) {
        const c = await call(ip, `/api/bookings/${hold.id}/cancel`, {}, hold.secret);
        if (c.status === 200) { count("cancelled"); told.set(hold.id, { state: "cancelled", phone }); }
      }
    }

    let working = true;
    async function staff(i: number): Promise<void> {
      const ip = `10.3.0.${i}`;
      const days = (await madeUp()).filter((d) => d.starts.length).slice(0, 5);
      while (working) {
        const date = pick(days).date;
        const { bookings } = (await call(ip, `/api/staff/day/${date}`)).body as { bookings: { id: string; status: string; party: number; start: number }[] };
        const units = unitsOf(layoutOn(venue, date)!);
        const b = pick(bookings.filter((x) => x.status !== "held" && x.status !== "blocked"));
        const act = Math.random();
        let r: Reply | null = null;
        if (b && act < 0.45) {
          touched.add(b.id);
          r = await call(ip, `/api/staff/bookings/${b.id}/status`, { status: pick(["seated", "completed", "no_show", "confirmed", "cancelled"]) });
        } else if (b && act < 0.7) {
          touched.add(b.id);
          r = await call(ip, `/api/staff/bookings/${b.id}/move`, { date, start: b.start + pick([-15, 0, 15, 30]), unit: pick(units.filter((u) => u.seats >= b.party)).id });
        } else if (act < 0.92) {
          const unit = pick(units);
          r = await call(ip, "/api/staff/bookings", { date, start: pick(days.find((d) => d.date === date)!.starts).start + pick([0, 15, 45]), unit: unit.id, party: 1, minutes: pick([30, 60, 90]) });
        } else {
          const start = pick(days.find((d) => d.date === date)!.starts).start;
          r = await call(ip, "/api/staff/blocks", { date, start, end: start + 60, unit: chance(0.3) ? "*" : pick(units).id });
          if (r.status === 201) { await sleep(150); await call(ip, `/api/staff/bookings/${r.body.id}/status`, { status: "cancelled" }); }
        }
        if (r) count(r.status < 300 ? "staff changes" : "staff refused");
        await sleep(20);
      }
    }
    const began = performance.now();
    const team = [0, 1, 2].map(staff);
    let next = 0;
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < GUESTS) await guest(next++); }));
    working = false;
    await Promise.all(team);
    const seconds = (performance.now() - began) / 1000;

    /* 3. One visitor pressing far too fast. */
    const flood = await Promise.all(Array.from({ length: 60 }, () => call("10.9.9.9", "/api/holds", { date: "2020-01-01", start: 0, unit: "x", party: 1 })));
    const limited = flood.filter((r) => r.status === 429).length;
    if (!limited) failures.push("the per-visitor limit never stepped in");

    /* 4. Read the database itself, and check it without using the claims it relies on. */
    process.kill(-server.pid!, "SIGTERM");
    await sleep(500);
    server = null;
    // Not the blocking kind: other venues are still being timed.
    const query = async <T>(sql: string): Promise<T[]> => {
      const { stdout } = await promisify(execFile)(wrangler, ["d1", "execute", "DB", "--local", "--json", "--command", sql], { cwd: copy, env, maxBuffer: 1e8 });
      return JSON.parse(stdout)[0].results;
    };
    const saved = await query<Saved>("SELECT id, service_date, start_min, end_min, unit_id, party_size, status, phone, deposit_status, deposit_minor FROM bookings");
    const claims = await query<Claim>("SELECT service_date, table_id, block, booking_id FROM table_claims");
    const held = saved.filter((b) => ["held", "confirmed", "seated", "blocked"].includes(b.status) && b.unit_id !== "*");
    const slots = new Map<string, string>();
    for (const b of held) {
      for (const t of b.unit_id.split("+")) for (let m = b.start_min; m < b.end_min; m += 15) {
        const key = `${b.service_date} table ${t} at ${m}`;
        if (slots.has(key)) failures.push(`DOUBLE BOOKING: ${key}, ${slots.get(key)} and ${b.id}`);
        slots.set(key, b.id);
      }
    }
    if (claims.length !== slots.size || claims.some((c) => slots.get(`${c.service_date} table ${c.table_id} at ${c.block * 15}`) !== c.booking_id)) failures.push(`the locks do not match the bookings: ${claims.length} locks, ${slots.size} expected`);
    const byId = new Map(saved.map((b) => [b.id, b]));
    for (const [id, t] of told) {
      const b = byId.get(id);
      if (!b) failures.push(`${id} was confirmed to a guest but is not saved`);
      else if (!touched.has(id) && b.status !== t.state) failures.push(`${id}: the guest was told ${t.state}, but it is ${b.status}`);
    }
    for (const b of saved.filter((x) => !x.id.startsWith("demo-") && x.phone && x.status === "confirmed")) {
      if (!told.has(b.id)) failures.push(`${b.id} is confirmed, but no guest was told so`);
      if (!touched.has(b.id) && b.end_min - b.start_min !== stayFor(settings, b.party_size)) failures.push(`${b.id} has the wrong length`);
      const unit = unitsOf(layoutOn(venue, b.service_date)!).find((u) => u.id === b.unit_id);
      if (!unit || b.party_size > unit.seats) failures.push(`${b.id}: ${b.party_size} guests do not fit ${b.unit_id}`);
      if (!touched.has(b.id) && unit?.walkInOnly) failures.push(`${b.id}: walk-in table ${b.unit_id} was booked online`);
      const owed = depositFor(settings, b.service_date, b.party_size)?.totalMinor ?? 0;
      if (!touched.has(b.id) && (b.deposit_minor !== owed || (owed > 0) !== (b.deposit_status === "paid"))) failures.push(`${b.id}: the deposit is ${b.deposit_status} ${b.deposit_minor}, expected ${owed}`);
    }
    const max = settings.booking.maxPerPhone;
    // Staff can bring a cancelled booking back, so count only bookings they left alone.
    const perPhone = Map.groupBy(saved.filter((b) => b.phone && b.status === "confirmed" && !b.id.startsWith("demo-") && !touched.has(b.id)), (b) => b.phone);
    if (max) for (const [, list] of perPhone) if (list.length > max) failures.push(`one phone number has ${list.length} bookings`);
    const cap = settings.booking.maxArrivalsPer30Min;
    if (cap) {
      // Every online booking had to fit under the cap when it was made; staff may exceed it.
      const online = saved.filter((b) => ["held", "confirmed", "seated"].includes(b.status) && !touched.has(b.id) && (b.phone || b.status === "held"));
      for (const [slot, list] of Map.groupBy(online, (b) => `${b.service_date} ${arrivalSlot(b.start_min)}`)) {
        const guests = list.reduce((sum, b) => sum + b.party_size, 0);
        if (guests > cap) failures.push(`${guests} arrivals at ${slot}, over the cap of ${cap}`);
      }
    }

    times.sort((a, b) => a - b);
    const at = (p: number) => `${Math.round(times[Math.floor(times.length * p)]!)} ms`;
    const refused = [...tally].filter(([k]) => k.startsWith("refused: ")).map(([k, v]) => `${v} ${k.slice(9)}`).join(", ");
    lines.push(
      `Guests: ${GUESTS}, ${AT_ONCE} at a time. ${n("booked")} booked (${n("paid a deposit")} paid a deposit), ${n("swapped tables")} swapped, ${n("cancelled")} cancelled, ${n("backed out of paying")} backed out of paying, ${n("walked away")} walked away, ${n("gave up") + n("found nothing free")} found nothing`,
      `Refused, as they should be: ${refused || "none"}`,
      `Staff: ${n("staff changes")} changes at the same time, ${n("staff refused")} refused`,
      `Limit: ${limited} of 60 rapid requests from one visitor were turned away`,
      `Speed: ${n("requests")} requests, ${Math.round(n("requests") / seconds)} a second. Half within ${at(0.5)}, 95% within ${at(0.95)}${slow.length ? `. ${slow.length} took over 1.5 s, such as ${slow[0]}` : ""}`,
      `Checked: ${held.length} bookings on ${slots.size} table slots`,
    );
  } catch (error) {
    failures.push((error as Error).message);
  } finally {
    if (server?.pid) try { process.kill(-server.pid, "SIGTERM"); } catch { /* already stopped */ }
    await sleep(200);
    if (existsSync(copy)) rmSync(copy, { recursive: true, force: true, maxRetries: 5 });
  }
  return { lines, failures };
}

const venues = [["Your venue", "venue"], ["Bar example", "examples/bar"], ["Café example", "examples/cafe"]] as const;
const results = await Promise.all(venues.map(async ([name, dir]) => ({ name, ...(await simulate(dir)) })));
let bad = 0;
for (const { name, lines, failures } of results) {
  console.log(`\n${failures.length ? "✗" : "✓"} ${name}`);
  for (const line of lines) console.log(`  ${line}`);
  for (const f of [...new Set(failures)].slice(0, 12)) console.log(`  ✗ ${f}`);
  bad += failures.length;
}
console.log(bad ? `\n${bad} problems.` : "\nNo double bookings, and every guest's answer matches the database.");
process.exit(bad ? 1 : 0);
