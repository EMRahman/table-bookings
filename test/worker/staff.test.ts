import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { book, call, claims, db, demo, emptyDiary, FRI, guest, hold, live, NOON, ORIGIN, SAT, setClock, statusOf } from "./helpers.ts";

beforeEach(async () => { setClock(); await emptyDiary(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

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
    expect((await call("/api/staff/search?q=900007")).body.bookings).toEqual([]);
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
      const found = await call(`/api/staff/search?q=${encodeURIComponent(q)}`);
      expect(found.body.bookings.some((b: { ref: string }) => b.ref === one.ref), q).toBe(true);
    }
    expect((await call("/api/staff/search?q=%25%25")).body.bookings).toEqual([]);
  });
});
