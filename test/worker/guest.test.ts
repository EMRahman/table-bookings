import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { venue } from "../../src/generated/venue.ts";
import { createBooking, hash } from "../../src/worker/store.ts";
import { book, call, claims, confirm, db, demo, emptyDiary, FRI, guest, hold, live, nightly, NOON, PRIVACY, SAT, setClock, statusOf } from "./helpers.ts";

beforeEach(async () => { setClock(); await emptyDiary(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("double booking", () => {
  it("lets exactly one of many simultaneous guests have a table", async () => {
    const replies = await Promise.all(Array.from({ length: 12 }, () => hold()));
    expect(replies.filter((r) => r.status === 201)).toHaveLength(1);
    expect(replies.filter((r) => r.status === 409 && r.body.error.code === "taken")).toHaveLength(11);
    expect(await claims()).toBe(16); // two tables for eight blocks: nobody has half a join
  });
  it("lets one win when joins overlap on a shared table", async () => {
    // 4 is in 3+4 and 4+5. 10 is in 9+10 and 10+11.
    const replies = await Promise.all([
      hold({ unit: "3+4", party: 4 }), hold({ unit: "4+5", party: 6 }), hold({ unit: "9+10", party: 6 }), hold({ unit: "10+11", party: 6 }), hold({ unit: "11+12", party: 8 }),
    ]);
    const { results } = await db.prepare("SELECT booking_id, COUNT(*) AS n FROM table_claims GROUP BY booking_id").all<{ n: number }>();
    expect(results.every((r) => r.n === 16)).toBe(true);
    expect(results).toHaveLength(replies.filter((r) => r.status === 201).length);
    const won = replies.map((r) => r.status === 201);
    expect(won[0] && won[1]).toBe(false);
    expect(won[0] || won[1]).toBe(true);
    expect((won[2] && won[3]) || (won[3] && won[4])).toBe(false);
  });
  it("is refused by the database key itself, with partly overlapping times", async () => {
    // Goes straight to the store, past every earlier check.
    const make = async (start: number, unit: string) => createBooking(db, {
      id: crypto.randomUUID(), tokenHash: await hash("x"), date: FRI, start, end: start + 120, unit, party: 2, status: "held", expiresAt: NOON + 600_000, demo: true,
    }, NOON);
    expect(await make(1140, "7+8")).toBe("ok");
    expect(await make(1245, "8")).toBe("taken"); // overlaps the last 15 minutes
    expect(await make(1035, "7")).toBe("taken");
    expect(await make(1260, "8")).toBe("ok"); // back to back
    expect(await make(1020, "7+8")).toBe("ok");
    const together = await Promise.all([make(1500, "7"), make(1515, "7+8"), make(1530, "8"), make(1500, "7")]);
    expect(together.filter((r) => r === "ok").length).toBeGreaterThanOrEqual(1);
    const { results } = await db.prepare("SELECT booking_id, COUNT(*) AS n FROM table_claims GROUP BY booking_id").all<{ n: number }>();
    expect(results.every((r) => r.n === 8 || r.n === 16)).toBe(true);
  });
});

describe("holding a table", () => {
  it("swaps in one step, and keeps the old table when the new one is gone", async () => {
    const mine = await hold({ unit: "9+10", party: 6 });
    await book({ unit: "4+5", party: 6 });
    const replaces = { id: mine.body.id, secret: mine.body.secret };
    expect((await hold({ unit: "4+5", party: 6, replaces })).status).toBe(409);
    expect((await statusOf(mine.body.id)).status).toBe("held");
    const swapped = await hold({ unit: "10+11", party: 6, replaces }); // shares table 10 with the old hold
    expect(swapped.status).toBe(201);
    expect((await statusOf(mine.body.id)).status).toBe("expired");
    expect(await claims()).toBe(32);
  });
  it("keeps the old table when the swap loses a race inside the database", async () => {
    const mine = await hold({ unit: "9+10", party: 6 });
    await book({ unit: "4+5", party: 6 });
    const result = await createBooking(db, {
      id: "late", tokenHash: "x", date: FRI, start: 1140, end: 1260, unit: "4+5", party: 6, status: "held", expiresAt: NOON + 1, demo: true,
      replaces: { id: mine.body.id, tokenHash: await hash(mine.body.secret) },
    }, NOON);
    expect(result).toBe("taken");
    expect((await statusOf(mine.body.id)).status).toBe("held");
    expect(await claims()).toBe(32);
  });
  it("cannot be used to drop someone else's hold", async () => {
    const theirs = await hold();
    expect((await hold({ replaces: { id: theirs.body.id, secret: "not-the-secret" } })).status).toBe(409);
    expect((await statusOf(theirs.body.id)).status).toBe("held");
  });
  it("frees the table after 10 minutes, and a late confirmation fails", async () => {
    const first = await hold();
    setClock(NOON + 10 * 60_000);
    const late = await confirm(first);
    expect([late.status, late.body.error.code]).toEqual([410, "expired"]);
    expect((await hold()).status).toBe(201);
    expect((await confirm(first)).status).toBe(410);
    expect((await statusOf(first.body.id)).status).toBe("expired");
  });
  it.each([
    ["a time we do not offer", { start: 1155 }, "no_such_time"], ["a closed day", { date: "2027-01-18" }, "no_such_time"],
    ["too far ahead", { date: "2027-02-14", start: 1080 }, "too-far"], ["the past", { date: "2027-01-13" }, "past"],
    ["an unknown table", { unit: "13" }, "no_such_table"], ["a join that is not listed", { unit: "1+2" }, "no_such_table"],
    ["a table too large", { party: 2 }, "wrong_size"], ["a group too large", { party: 9 }, "too_many"],
    ["nonsense", { party: "2" }, "bad_request"], ["a date that does not exist", { date: "2027-02-30" }, "bad_request"],
  ])("refuses %s", async (_, change, code) => {
    const reply = await hold(change);
    expect(reply.body.error.code).toBe(code);
    expect(await claims()).toBe(0);
  });
  it("caps arrivals inside the transaction", async () => {
    const make = (id: string, unit: string) => createBooking(db, { id, tokenHash: "x", date: FRI, start: 1140, end: 1260, unit, party: 4, status: "held", expiresAt: NOON + 600_000, demo: true, arrivalCap: 10 }, NOON);
    const results = await Promise.all([make("a", "1"), make("b", "2"), make("c", "5"), make("d", "6")]);
    expect(results.filter((r) => r === "ok")).toHaveLength(2);
    expect(results.filter((r) => r === "refused")).toHaveLength(2);
  });
});

describe("confirming and cancelling", () => {
  it("confirms once, even when pressed twice", async () => {
    const h = await hold();
    const [a, b] = await Promise.all([confirm(h), confirm(h)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.booking.ref).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
    expect(b.body.booking.ref).toBe(a.body.booking.ref);
    setClock(NOON + 3_600_000);
    expect((await hold()).status).toBe(409); // still booked long after the hold would have lapsed
  });
  it("limits upcoming bookings per phone, even at the same moment", async () => {
    const holds = await Promise.all([hold({ unit: "7+8", party: 6 }), hold({ unit: "4+5", party: 6 }), hold({ unit: "9+10", party: 6 }), hold()]);
    const replies = await Promise.all(holds.map((h) => confirm(h)));
    expect(replies.filter((r) => r.status === 200)).toHaveLength(2);
    expect(replies.filter((r) => r.body.error?.code === "phone_limit")).toHaveLength(2);
  });
  it("frees the table when cancelled", async () => {
    const b = await book();
    expect((await call(`/api/bookings/${b.id}/cancel`, { body: {}, secret: b.secret })).body.booking.status).toBe("cancelled");
    expect(await claims()).toBe(0);
    expect((await hold()).status).toBe(201);
  });
  it("needs the secret, not just the reference or ID", async () => {
    const b = await book();
    expect((await call(`/api/bookings/${b.id}`, { secret: b.secret })).status).toBe(200);
    for (const secret of [undefined, "wrong-secret-here", b.body.booking.ref + "aaaaaaaa"]) {
      expect((await call(`/api/bookings/${b.id}`, { secret })).status).toBe(404);
      expect((await call(`/api/bookings/${b.id}/cancel`, { body: {}, secret })).status).toBe(404);
    }
  });
  it("checks the guest's details", async () => {
    const h = await hold();
    expect((await confirm(h, { name: " ", phone: "07700 900123" })).body.error.code).toBe("name");
    expect((await confirm(h, { name: "A", phone: "123" })).body.error.code).toBe("phone");
    expect((await confirm(h, { ...guest(), email: "nope" })).body.error.code).toBe("email");
    expect((await confirm(h)).status).toBe(200);
  });
});

describe("allergies", () => {
  const saved = (id: string) => db.prepare("SELECT allergies, allergies_ok_at FROM bookings WHERE id = ?").bind(id).first();
  it("are saved only if the guest agrees, with the time they did", async () => {
    const h = await hold();
    for (const allergiesOk of [undefined, false, "on"]) {
      expect((await confirm(h, { ...guest(), allergies: "Nuts", allergiesOk })).body.error.code).toBe("allergies");
    }
    expect(await saved(h.body.id)).toEqual({ allergies: null, allergies_ok_at: null });
    const done = await confirm(h, { ...guest(), allergies: "Nuts", allergiesOk: true });
    expect(done.body.booking.hasAllergies).toBe(true);
    expect(JSON.stringify(done.body)).not.toContain("Nuts");
    expect(await saved(h.body.id)).toEqual({ allergies: "Nuts", allergies_ok_at: NOON });
  });
  it("are kept through a deposit payment too", async () => {
    const h = await hold({ date: SAT });
    const pay = (allergiesOk: boolean) => call(`/api/bookings/${h.body.id}/checkout`, { body: { ...guest(), allergies: "Nuts", allergiesOk }, secret: h.body.secret });
    expect((await pay(false)).body.error.code).toBe("allergies");
    expect((await pay(true)).status).toBe(200);
    expect(await saved(h.body.id)).toEqual({ allergies: "Nuts", allergies_ok_at: NOON });
  });
  it("records no agreement when there is nothing to agree to", async () => {
    const h = await hold();
    await confirm(h, { ...guest(), allergies: " ", allergiesOk: true });
    expect(await saved(h.body.id)).toEqual({ allergies: null, allergies_ok_at: null });
  });
  it("can be taken back by the guest, and by nobody else", async () => {
    const h = await hold();
    await confirm(h, { ...guest(), allergies: "Nuts", allergiesOk: true });
    const forget = (secret: string) => call(`/api/bookings/${h.body.id}/forget-allergies`, { body: {}, secret });
    expect((await forget("wrong-secret-here")).status).toBe(404);
    expect(await saved(h.body.id)).toMatchObject({ allergies: "Nuts" });
    expect((await forget(h.body.secret)).body.booking).toMatchObject({ hasAllergies: false, status: "confirmed" });
    expect(await saved(h.body.id)).toEqual({ allergies: null, allergies_ok_at: null });
  });
});

describe("race-day deposits", () => {
  const onSaturday = async () => {
    const h = await hold({ date: SAT });
    const pay = await call(`/api/bookings/${h.body.id}/checkout`, { body: guest(), secret: h.body.secret });
    return { h, pay, id: h.body.id as string, secret: h.body.secret as string };
  };
  it("does not confirm until the deposit is paid", async () => {
    const h = await hold({ date: SAT });
    expect((await confirm(h)).body.error.code).toBe("deposit_needed");
    const pay = await call(`/api/bookings/${h.body.id}/checkout`, { body: guest(), secret: h.body.secret });
    expect(pay.body.url).toContain("/pay#");
    expect(await statusOf(h.body.id)).toEqual({ status: "held", deposit_status: "due" });
    const paid = await call(`/api/bookings/${h.body.id}/simulate-payment`, { body: {}, secret: h.body.secret });
    expect(paid.body.booking).toMatchObject({ status: "confirmed", depositStatus: "paid", depositMinor: 4000 });
    const again = await call(`/api/bookings/${h.body.id}/simulate-payment`, { body: {}, secret: h.body.secret });
    expect(again.status).toBe(200); // a repeated message from the provider changes nothing
  });
  it("cannot skip straight to paid", async () => {
    const h = await hold({ date: SAT });
    expect((await call(`/api/bookings/${h.body.id}/simulate-payment`, { body: {}, secret: h.body.secret })).status).toBe(410);
    expect((await statusOf(h.body.id)).status).toBe("held");
  });
  it("keeps the table for 40 minutes while paying, then lets it go", async () => {
    const { id, secret } = await onSaturday();
    setClock(NOON + 39 * 60_000);
    expect((await hold({ date: SAT })).status).toBe(409);
    setClock(NOON + 41 * 60_000);
    expect((await call(`/api/bookings/${id}/simulate-payment`, { body: {}, secret })).status).toBe(410);
    expect((await hold({ date: SAT })).status).toBe(201);
  });
  it("refunds an early cancellation and keeps a late one", async () => {
    const early = await onSaturday();
    await call(`/api/bookings/${early.id}/simulate-payment`, { body: {}, secret: early.secret });
    expect((await call(`/api/bookings/${early.id}/cancel`, { body: {}, secret: early.secret })).body.booking.depositStatus).toBe("refunded");
    const late = await onSaturday();
    await call(`/api/bookings/${late.id}/simulate-payment`, { body: {}, secret: late.secret });
    setClock(Date.parse("2027-01-16T12:00:00Z"));
    expect((await call(`/api/bookings/${late.id}`, { secret: late.secret })).body.refundable).toBe(false);
    expect((await call(`/api/bookings/${late.id}/cancel`, { body: {}, secret: late.secret })).body.booking.depositStatus).toBe("kept");
  });
});

describe("what the public can see", () => {
  it("shows taken tables but never who took them", async () => {
    await book({}, 7);
    const day = await call(`/api/availability/${FRI}`);
    expect(day.body.taken).toEqual({ 11: [[1140, 1260]], 12: [[1140, 1260]] });
    expect(JSON.stringify(day.body)).not.toMatch(/Guest|7700|ref|party/);
    const list = await call(`/api/availability?from=${FRI}&days=2&party=8`);
    expect(list.body.days[0].starts[1]).toMatchObject({ start: 1140, seatsTaken: 8, seats: 44, fits: false });
    expect(list.body.days[0].starts[2].fits).toBe(true);
  });
  it("ignores lapsed holds without waiting for a clean-up", async () => {
    await hold();
    expect(Object.keys((await call(`/api/availability/${FRI}`)).body.taken)).toHaveLength(2);
    setClock(NOON + 10 * 60_000);
    expect((await call(`/api/availability/${FRI}`)).body.taken).toEqual({});
  });
});

describe("demo, preview and real venues", () => {
  it("fills an empty demo with made-up bookings, once", async () => {
    await Promise.all(Array.from({ length: 4 }, () => call("/api/availability?days=14")));
    const one = await db.prepare("SELECT COUNT(*) AS n, COUNT(DISTINCT id) AS d FROM bookings WHERE demo = 1").first<{ n: number; d: number }>();
    expect(one!.n).toBeGreaterThan(20);
    expect(one!.n).toBe(one!.d);
  });
  it("saves nothing in a preview with no database", async () => {
    const preview = { ...demo, DB: undefined };
    const list = await call("/api/availability?days=14&party=2", { env: preview });
    expect(list.body.days.some((d: any) => d.starts.some((s: any) => s.seatsTaken > 0))).toBe(true);
    const day = (await call(`/api/availability/${FRI}`, { env: preview })).body;
    const unit = ["3", "4", "8", "10", "14", "15"].find((t) => !(day.taken[t] ?? []).some(([a, b]: number[]) => a! < 1260 && b! > 1140));
    const h = await hold({ unit, party: 2 }, preview);
    expect(h.body.id).toBe("preview");
    const done = await call("/api/bookings/preview/confirm", { body: { ...guest(), date: FRI, start: 1140, party: 2, unit }, env: preview });
    expect(done.body.booking.ref).toBe("SAMPLE");
    expect((await call("/api/staff/day", { env: preview })).status).toBe(503);
  });
  it("keeps a real venue shut until the setup is finished", async () => {
    const half = { ...live, ACCESS_AUD: undefined };
    expect((await call("/api/status", { env: half })).body).toMatchObject({ bookingsOpen: false, missing: ["access"] });
    expect((await hold({}, half)).body.error.code).toBe("not_open");
    venue.settings.privacy = undefined;
    try {
      expect((await call("/api/status", { env: live })).body).toMatchObject({ bookingsOpen: false, missing: ["privacy"] });
      expect((await hold({}, live)).body.error.code).toBe("not_open");
      expect((await call("/api/status")).body.bookingsOpen).toBe(true); // the demo does not need them
    } finally {
      venue.settings.privacy = PRIVACY;
    }
    expect((await call("/api/status", { env: { ...demo, DEMO_MODE: "TRUE" } })).body.demo).toBe(false);
  });
  it("asks for the bot check on a real venue", async () => {
    const siteverify = vi.fn(async (_url: string, init: RequestInit) => Response.json({ success: JSON.parse(init.body as string).response === "good" }));
    vi.stubGlobal("fetch", siteverify);
    expect((await hold({}, live)).body.error.code).toBe("bot_check");
    expect((await hold({ turnstile: "bad" }, live)).body.error.code).toBe("bot_check");
    expect((await hold({ turnstile: "good" }, live)).status).toBe(201);
    expect(siteverify).toHaveBeenCalledTimes(2);
  });
  it("never takes a race-day booking unpaid on a real venue", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ success: true }));
    expect((await hold({ date: SAT, turnstile: "good" }, live)).body.error.code).toBe("phone_us");
    const h = await hold({ turnstile: "good" }, live);
    expect((await call(`/api/bookings/${h.body.id}/simulate-payment`, { body: {}, secret: h.body.secret, env: live })).status).toBe(404);
  });
  it("clears demo bookings on going live, and never a real one", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ success: true }));
    const fake = await book();
    const real = await hold({ unit: "4+5", party: 6, turnstile: "good" }, live);
    await confirm(real, guest(2), live);
    await nightly(demo); // someone switched demo mode back on by mistake
    expect(await db.prepare("SELECT id FROM bookings WHERE id = ?").bind(fake.id).first()).toBeNull();
    expect((await statusOf(real.body.id)).status).toBe("confirmed");
  });
});

describe("the nightly job", () => {
  it("finishes erasing rows that an earlier version only half erased", async () => {
    const b = await book();
    await db.prepare("UPDATE bookings SET name = NULL, phone = NULL, demo = 0, service_date = '2026-11-01' WHERE id = ?").bind(b.id).run();
    await nightly(live);
    expect(await db.prepare("SELECT id FROM bookings WHERE id = ? OR ref = ?").bind(b.id, b.body.booking.ref).first()).toBeNull();
  });
  it("erases guest details after 30 days but keeps the counts", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ success: true }));
    const h = await hold({ turnstile: "good" }, live);
    const { body } = await confirm(h, { ...guest(), email: "a@example.com", notes: "Window", allergies: "Nuts", allergiesOk: true }, live);
    const row = () => db.prepare("SELECT * FROM bookings").first<Record<string, unknown>>();
    setClock(Date.parse("2027-02-14T04:00:00Z")); // 30 days later
    await nightly(live);
    expect(await row()).toMatchObject({ name: "Guest 1", notes: "Window", allergies: "Nuts" });
    expect(await claims()).toBe(0);
    setClock(Date.parse("2027-02-15T04:00:00Z"));
    await nightly(live);
    const left = (await row())!;
    expect(left).toMatchObject({ name: null, phone: null, email: null, notes: null, allergies: null, allergies_ok_at: null, payment_id: null, token_hash: "", party_size: 8, unit_id: "11+12", status: "confirmed" });
    // The guest's link and calendar hold these, so nothing may still match them.
    expect(left.id).not.toBe(h.body.id);
    expect(left.ref).not.toBe(body.booking.ref);
    expect((await call(`/api/bookings/${h.body.id}`, { secret: h.body.secret, env: live })).status).toBe(404);
    await nightly(live);
    expect(await row()).toEqual(left); // erased once, then left alone
  });
});
