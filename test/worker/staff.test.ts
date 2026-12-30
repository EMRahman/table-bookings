import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { book, call, claims, confirm, db, demo, emptyDiary, FRI, guest, hold, live, NOON, ORIGIN, SAT, setClock, statusOf } from "./helpers.ts";

beforeEach(async () => { setClock(); await emptyDiary(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const search = (q: string) => call("/api/staff/search", { body: { q } });
const status = (id: string, to: string) => call(`/api/staff/bookings/${id}/status`, { body: { status: to } });
const paidSaturday = async () => {
  const h = await hold({ date: SAT });
  await call(`/api/bookings/${h.body.id}/checkout`, { body: guest(), secret: h.body.secret });
  await call(`/api/bookings/${h.body.id}/simulate-payment`, { body: {}, secret: h.body.secret });
  return h.body.id as string;
};

describe("who can open the staff page", () => {
  it("lets in only a sign-in that Cloudflare Access signed for this site", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const other = await generateKeyPair("RS256");
    vi.stubGlobal("fetch", async () => Response.json({ keys: [{ ...(await exportJWK(publicKey)), kid: "k", alg: "RS256" }] }));
    const token = (key: CryptoKey, aud = "aud", iss = "https://team.cloudflareaccess.com", exp = NOON / 1000 + 600) =>
      new SignJWT({ email: "a@example.com" }).setProtectedHeader({ alg: "RS256", kid: "k" }).setAudience(aud).setIssuer(iss).setExpirationTime(exp).sign(key);
    const open = async (jwt?: string) => (await call("/api/staff/day", { env: live, headers: jwt ? { "Cf-Access-Jwt-Assertion": jwt } : {} })).status;
    expect(await open()).toBe(403);
    expect(await open("rubbish")).toBe(403);
    expect(await open(await token(other.privateKey))).toBe(403);
    expect(await open(await token(privateKey, "another-app"))).toBe(403);
    expect(await open(await token(privateKey, "aud", "https://evil.cloudflareaccess.com"))).toBe(403);
    expect(await open(await token(privateKey, "aud", undefined, NOON / 1000 - 60))).toBe(403);
    expect(await open(await token(privateKey))).toBe(200);
  });
  it("stays locked on a real venue with no login, and in a demo half set up", async () => {
    expect((await call("/api/staff/day", { env: { ...live, ACCESS_AUD: undefined } })).body.error.code).toBe("staff_locked");
    expect((await call("/api/staff/day", { env: { ...demo, ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com" } })).status).toBe(403);
    // Once a login exists it is always needed, even if demo mode is switched back on.
    expect((await call("/api/staff/day", { env: { ...live, DEMO_MODE: "true" } })).status).toBe(403);
  });
  it("hides what visitors typed in the open demo", async () => {
    await book({}, 7);
    const text = JSON.stringify((await call(`/api/staff/day/${FRI}`)).body);
    expect(text).not.toMatch(/Guest 7|900007/);
    expect((await search("900007")).body.bookings).toEqual([]);
  });
  it("refuses requests sent from another website", async () => {
    const b = await book();
    expect((await call(`/api/staff/bookings/${b.id}/status`, { body: { status: "cancelled" }, headers: { Origin: "https://evil.example" } })).status).toBe(403);
    expect((await statusOf(b.id)).status).toBe("confirmed");
    expect(ORIGIN).not.toContain("evil");
  });
});

describe("running the day", () => {
  it("seats, finishes and undoes a mis-tap", async () => {
    const b = await book();
    await status(b.id, "seated");
    expect(await claims()).toBe(16);
    await status(b.id, "completed");
    expect(await claims()).toBe(0); // the table is free as soon as they leave
    await status(b.id, "seated");
    expect(await claims()).toBe(16);
  });
  it("will not bring back a booking whose table has gone", async () => {
    const b = await book();
    await status(b.id, "no_show");
    await book({}, 2);
    expect((await status(b.id, "confirmed")).status).toBe(409);
    expect((await statusOf(b.id)).status).toBe("no_show");
    expect(await claims()).toBe(16);
  });
  it("keeps a no-show's deposit, takes it off the bill if they came, and refunds the venue's own cancellation", async () => {
    const id = await paidSaturday();
    await status(id, "no_show");
    expect((await statusOf(id)).deposit_status).toBe("kept");
    await status(id, "seated"); // they were only late
    expect((await statusOf(id)).deposit_status).toBe("paid");
    await status(id, "completed");
    expect((await statusOf(id)).deposit_status).toBe("used");
    const other = await paidSaturday();
    await status(other, "cancelled");
    expect((await statusOf(other)).deposit_status).toBe("refunded");
    expect((await status(other, "confirmed")).body.error.code).toBe("refunded");
  });
  it("moves a booking, or leaves it exactly as it was", async () => {
    const a = await book({ unit: "7+8", party: 6 });
    await book({ unit: "4+5", party: 6 }, 2);
    const move = (unit: string, start = 1140) => call(`/api/staff/bookings/${a.id}/move`, { body: { date: FRI, start, unit } });
    expect((await move("4+5")).status).toBe(409);
    expect((await call(`/api/availability/${FRI}`)).body.taken).toHaveProperty("7");
    expect((await move("9+10")).body.booking.unit).toBe("9+10");
    expect((await move("9+10", 1155)).status).toBe(200); // overlaps its own old time
    expect((await move("3")).body.error.code).toBe("wrong_size");
    expect(await claims()).toBe(32);
  });
  it("adds walk-ins at any quarter hour, shorter if needed", async () => {
    await book({ start: 1140 });
    const add = (over = {}) => call("/api/staff/bookings", { body: { date: FRI, start: 1065, unit: "12", party: 2, seated: true, ...over } });
    expect((await add()).status).toBe(409);
    expect((await add({ minutes: 75 })).status).toBe(201);
    expect((await add({ unit: "1", start: 1067 })).status).toBe(400);
    expect((await add({ unit: "1", party: 5 })).body.error.code).toBe("wrong_size");
  });
  it("blocks one table and unblocks it", async () => {
    const { body } = await call("/api/staff/blocks", { body: { date: FRI, start: 1020, end: 1380, unit: "12", reason: "Broken" } });
    expect((await hold()).status).toBe(409);
    await status(body.id, "cancelled");
    expect((await hold()).status).toBe(201);
  });
  it("closes the venue, keeps existing bookings and says who to call", async () => {
    const b = await book();
    const pending = await hold({ unit: "4+5", party: 6 });
    const closed = await call("/api/staff/blocks", { body: { date: FRI, start: 1080, end: 1320, unit: "*", reason: "Private party" } });
    expect(closed.body.standing.map((s: { ref: string }) => s.ref)).toContain(b.body.booking.ref);
    expect((await call("/api/staff/blocks", { body: { date: FRI, start: 1080, end: 1320, unit: "*" } })).status).toBe(409);
    expect((await hold({ unit: "9+10", party: 6 })).status).toBe(409);
    await call(`/api/bookings/${b.id}/cancel`, { body: {}, secret: b.secret });
    expect((await hold()).status).toBe(409); // a cancelled table does not reopen
    expect((await call("/api/staff/bookings", { body: { date: FRI, start: 1140, unit: "12", party: 2 } })).status).toBe(409);
    expect((await hold({ start: 1020, replaces: { id: pending.body.id, secret: pending.body.secret } })).status).toBe(409); // 17:00 runs into it
    await status(closed.body.id, "cancelled");
    expect((await hold()).status).toBe(201);
  });
  it("flags a booking whose table was removed from the floor plan", async () => {
    const b = await book();
    await db.prepare("UPDATE bookings SET unit_id = '13' WHERE id = ?").bind(b.id).run();
    const day = await call(`/api/staff/day/${FRI}`);
    expect(day.body.bookings[0].needsTable).toBe(true);
    expect((await call(`/api/staff/bookings/${b.id}/move`, { body: { date: FRI, start: 1140, unit: "11+12" } })).body.booking.needsTable).toBe(false);
  });
  it("shows made-up bookings in a brand-new demo, even if staff open it first, but never on a real venue", async () => {
    await db.prepare("DELETE FROM bookings").run();
    expect((await call(`/api/staff/day/${FRI}`)).body.bookings.length).toBeGreaterThan(0);
    await db.prepare("DELETE FROM table_claims").run();
    await db.prepare("DELETE FROM bookings").run();
    await call(`/api/staff/day/${FRI}`, { env: live });
    expect((await db.prepare("SELECT count(*) AS n FROM bookings").first<{ n: number }>())!.n).toBe(0);
  });
  it("finds a booking by name, phone or reference", async () => {
    await call("/api/availability?days=14"); // adds the made-up bookings
    const { results } = await db.prepare("SELECT name, phone, ref FROM bookings WHERE demo = 1 LIMIT 1").all<{ name: string; phone: string; ref: string }>();
    const one = results[0]!;
    for (const q of [one.name.toLowerCase(), one.phone, `0${one.phone.slice(3)}`, one.phone.slice(-6), one.ref.toLowerCase()]) {
      const found = await search(q);
      expect(found.body.bookings.some((b: { ref: string }) => b.ref === one.ref), q).toBe(true);
    }
    expect((await search("%%")).body.bookings).toEqual([]);
  });
});

describe("guests' rights over their details", () => {
  /** A real venue with someone signed in. */
  const signedIn = async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    vi.stubGlobal("fetch", async () => Response.json({ keys: [{ ...(await exportJWK(publicKey)), kid: "k", alg: "RS256" }] }));
    // A new team name each time, because the Worker remembers each team's keys.
    const team = `https://${crypto.randomUUID()}.cloudflareaccess.com`;
    const jwt = await new SignJWT({}).setProtectedHeader({ alg: "RS256", kid: "k" }).setAudience("aud").setIssuer(team).setExpirationTime(NOON / 1000 + 600).sign(privateKey);
    return (path: string, body: unknown) => call(path, { body, env: { ...live, ACCESS_TEAM_DOMAIN: team }, headers: { "Cf-Access-Jwt-Assertion": jwt } });
  };
  /** Marked as real, so going live does not clear it away. */
  const realBooking = async (who: Record<string, unknown> = guest()) => {
    const h = await hold();
    const { body } = await confirm(h, who);
    await db.prepare("UPDATE bookings SET demo = 0 WHERE id = ?").bind(h.body.id).run();
    return { id: h.body.id as string, secret: h.body.secret as string, ref: body.booking.ref as string };
  };
  const row = (id: string) => db.prepare("SELECT * FROM bookings WHERE id = ?").bind(id).first<Record<string, unknown>>();

  it("corrects details, and asks again only when the allergies change", async () => {
    const b = await realBooking({ ...guest(), allergies: "Nuts", allergiesOk: true });
    const staff = await signedIn();
    const save = (over: Record<string, unknown>) => staff(`/api/staff/bookings/${b.id}/details`, { name: "Ana", phone: "07700 900555", email: "ana@example.com", notes: "", allergies: "Nuts", ...over });
    setClock(NOON + 60_000);
    expect((await save({})).body.booking).toMatchObject({ name: "Ana", phone: "+447700900555", email: "ana@example.com", notes: null, allergies: "Nuts" });
    expect((await row(b.id))!.allergies_ok_at).toBe(NOON);
    expect((await save({ allergies: "Nuts, milk" })).body.error.code).toBe("allergies");
    expect((await save({ allergies: "Nuts, milk", allergiesOk: true })).status).toBe(200);
    expect((await row(b.id))!.allergies_ok_at).toBe(NOON + 60_000);
    expect((await save({ allergies: "" })).status).toBe(200);
    expect(await row(b.id)).toMatchObject({ allergies: null, allergies_ok_at: null });
    expect((await save({ name: "" })).body.error.code).toBe("name");
    expect((await save({ email: "nope" })).body.error.code).toBe("email");
    expect((await staff("/api/staff/search", { q: "ANA@example" })).body.bookings).toHaveLength(1);
  });
  it("erases a finished booking for good, but not one still to come", async () => {
    const b = await realBooking({ ...guest(), email: "a@example.com", allergies: "Nuts", allergiesOk: true });
    const staff = await signedIn();
    const erase = () => staff(`/api/staff/bookings/${b.id}/erase`, {});
    expect((await erase()).body.error.code).toBe("not_finished");
    expect((await row(b.id))!.name).toBe("Guest 1");
    expect(await claims()).toBe(16);
    await staff(`/api/staff/bookings/${b.id}/status`, { status: "completed" });
    expect((await erase()).body).toEqual({ erased: true });
    const { results } = await db.prepare("SELECT * FROM bookings").all();
    expect(results).toHaveLength(1);
    expect(JSON.stringify(results)).not.toMatch(/Guest 1|7700|example\.com|Nuts/);
    expect(JSON.stringify(results)).not.toContain(b.id);
    expect(JSON.stringify(results)).not.toContain(b.ref);
    expect((await call(`/api/bookings/${b.id}`, { secret: b.secret })).status).toBe(404);
    // Nothing can be written back onto it.
    const id = (results[0] as { id: string }).id;
    for (const [action, body] of [["details", { name: "X" }], ["status", { status: "seated" }], ["erase", {}]] as const) {
      expect((await staff(`/api/staff/bookings/${id}/${action}`, body)).body.error.code).toBe("erased");
    }
  });
  it("erases a past booking that nobody marked as finished", async () => {
    const b = await realBooking();
    setClock(NOON + 2 * 86_400_000);
    const done = await call(`/api/staff/bookings/${b.id}/erase`, { body: {} });
    expect(done.body).toEqual({ erased: true });
    expect(await claims()).toBe(0);
    expect(await row(b.id)).toBeNull();
  });
  it("notes allergies for a phone booking only if the guest agreed", async () => {
    const add = (allergiesOk?: boolean) => call("/api/staff/bookings", { body: { date: FRI, start: 1140, unit: "1", party: 2, name: "Bo", allergies: "Milk", allergiesOk } });
    expect((await add()).body.error.code).toBe("allergies");
    const { body } = await add(true);
    expect(await row(body.id)).toMatchObject({ allergies: "Milk", allergies_ok_at: NOON });
  });
  it("does not let visitors to the open demo write details for others to read", async () => {
    const b = await book();
    expect((await call(`/api/staff/bookings/${b.id}/details`, { body: { name: "Rude" } })).body.error.code).toBe("demo");
    expect((await row(b.id))!.name).toBe("Guest 1");
  });
  it("no longer takes a search in the address, where it could be logged", async () => {
    expect((await call("/api/staff/search?q=Guest")).status).toBe(404);
  });
});
