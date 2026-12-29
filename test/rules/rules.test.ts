import { describe, expect, it } from "vitest";
import type { DayAvailability } from "../../src/shared/types.ts";
import { arrivalsFull, bookingWindow, depositFor, hasTable, layoutNameOn, refundable, startsOn, stayFor, tableStates, tradingToday, unitsOf, unitStates } from "../../src/shared/rules.ts";
import { addDays, formatTime, toUtc, venueNow } from "../../src/shared/time.ts";
import { normalisePhone } from "../../src/shared/phone.ts";
import { calendarFile } from "../../src/shared/ics.ts";
import { madeUpBookings } from "../../src/shared/demo.ts";
import { findOrphans } from "../../scripts/lib/orphans.ts";
import { readVenue, root } from "../../scripts/lib/venue.ts";

const restaurant = readVenue(`${root}examples/restaurant`);
const bar = readVenue(`${root}examples/bar`);
const cafe = readVenue(`${root}examples/cafe`);
const main = restaurant.layouts.main!;
const empty: DayAvailability = { date: "2027-01-15", starts: [], taken: {}, closed: [], arrivals: {} };

describe("start times", () => {
  it("handles fixed sittings, flexible times and closed days", () => {
    const at = (date: string) => startsOn(restaurant.settings, date).map((s) => formatTime(s.start));
    expect(at("2027-01-15")).toEqual(["17:00", "19:00", "21:00"]);
    expect(at("2027-01-17")).toHaveLength(13);
    expect(at("2027-01-18")).toEqual([]); // Monday
    expect(at("2027-12-25")).toEqual([]); // closed date, a Saturday
    expect(startsOn(cafe.settings, "2027-01-15")).toHaveLength(29);
  });
  it("keeps times after midnight on the earlier day", () => {
    const late = { ...bar.settings, services: [{ name: "Late", days: ["fri" as const], starts: ["22:00", "00:30"] }] };
    expect(startsOn(late, "2027-01-15").map((s) => s.start)).toEqual([1320, 1470]);
    expect(tradingToday(late, { date: "2027-01-16", min: 30 })).toBe("2027-01-15");
    expect(tradingToday(late, { date: "2027-01-16", min: 600 })).toBe("2027-01-16");
    expect(bookingWindow(late, { date: "2027-01-16", min: 5 }, "2027-01-15", 1470)).toBe("closed");
    expect(bookingWindow(late, { date: "2027-01-15", min: 1300 }, "2027-01-15", 1470)).toBeNull();
  });
  it("applies the booking window", () => {
    const now = { date: "2027-01-15", min: 18 * 60 };
    expect(bookingWindow(restaurant.settings, now, "2027-01-15", 1020)).toBe("past");
    expect(bookingWindow(restaurant.settings, now, "2027-01-15", 1140)).toBeNull(); // exactly 1 hour before
    expect(bookingWindow(restaurant.settings, { ...now, min: 1081 }, "2027-01-15", 1140)).toBe("closed");
    expect(bookingWindow(restaurant.settings, now, addDays(now.date, 30), 1140)).toBeNull();
    expect(bookingWindow(restaurant.settings, now, addDays(now.date, 31), 1140)).toBe("too-far");
  });
  it("uses longer stays for bigger groups", () => {
    expect([stayFor(bar.settings, 6), stayFor(bar.settings, 7), stayFor(cafe.settings, 5)]).toEqual([120, 180, 90]);
  });
});

describe("which tables a group can take", () => {
  const states = (party: number, day = empty) => unitStates(restaurant.settings, main, day, 1140, party);
  it("offers small groups the small tables first", () => {
    expect(states(2).get("W1")).toBe("free");
    expect(states(2).get("A1")).toBe("large");
    expect(states(5).get("W1")).toBe("small");
  });
  it("relaxes to tables for 4 only once no table for 2 is free", () => {
    const busy = (ids: string[]) => ({ ...empty, taken: Object.fromEntries(ids.map((id) => [id, [[1140, 1260] as [number, number]]])) });
    expect(states(2, busy(["W1", "W2", "W3", "W4"])).get("A1")).toBe("large");
    expect(states(2, busy(["W1", "W2", "W3", "W4", "W5"])).get("A1")).toBe("free");
    expect(states(2, busy(["W1", "W2", "W3", "W4", "W5"])).get("R1")).toBe("large");
  });
  it("needs the whole stay free, and every table of a join", () => {
    const later = { ...empty, taken: { A2: [[1245, 1365] as [number, number]] } };
    expect(states(6, later).get("A1+A2")).toBe("taken");
    expect(states(6, later).get("B1+B2")).toBe("free");
    expect(tableStates(main, states(6, later)).A1).toBe("small");
    expect(states(4, { ...empty, taken: { A1: [[1020, 1140]] } }).get("A1")).toBe("free"); // back to back
  });
  it("takes everything when the venue is closed", () => {
    expect(new Set(states(2, { ...empty, closed: [[1200, 1300]] }).values())).toEqual(new Set(["taken"]));
  });
  it("keeps walk-in tables off the website and caps arrivals", () => {
    expect(unitStates(bar.settings, bar.layouts.main!, empty, 1140, 2).get("S3")).toBe("walkin");
    const day = { ...empty, arrivals: { 1140: 28 } };
    expect(arrivalsFull(bar.settings, day, 1155, 2)).toBe(false);
    expect(arrivalsFull(bar.settings, day, 1155, 3)).toBe(true);
    expect(arrivalsFull(bar.settings, day, 1170, 3)).toBe(false);
  });
});

describe("deposits", () => {
  const settings = { ...restaurant.settings, depositRefundHours: 24, deposits: [
    { name: "Royal Ascot", dates: ["2027-06-17"], perPersonMinor: 500 },
    { name: "Large group", minParty: 5, perPersonMinor: 1000 },
  ] };
  it("charges every booking on a race day, and nothing on other days", () => {
    expect(depositFor(settings, "2027-06-17", 2)).toEqual({ rule: "Royal Ascot", perPersonMinor: 500, totalMinor: 1000 });
    expect(depositFor(settings, "2027-06-24", 2)).toBeNull();
  });
  it("uses the larger amount when two rules match", () => {
    expect(depositFor(settings, "2027-06-17", 6)?.totalMinor).toBe(6000);
  });
  it("refunds only when cancelled in time", () => {
    expect(refundable(settings, { date: "2027-06-16", min: 1140 }, "2027-06-17", 1140)).toBe(true);
    expect(refundable(settings, { date: "2027-06-16", min: 1141 }, "2027-06-17", 1140)).toBe(false);
  });
});

describe("times, phones and calendar files", () => {
  it("follows the clocks changing in London", () => {
    expect(venueNow("Europe/London", Date.parse("2027-07-01T18:00:00Z"))).toEqual({ date: "2027-07-01", min: 1140 });
    expect(new Date(toUtc("Europe/London", "2027-01-15", 1140)).toISOString()).toBe("2027-01-15T19:00:00.000Z");
    expect(new Date(toUtc("Europe/London", "2027-07-15", 1140)).toISOString()).toBe("2027-07-15T18:00:00.000Z");
    expect(new Date(toUtc("Europe/London", "2027-01-15", 1470)).toISOString()).toBe("2027-01-16T00:30:00.000Z");
    expect(new Date(toUtc("Europe/London", "2027-03-28", 720)).toISOString()).toBe("2027-03-28T11:00:00.000Z");
  });
  it("stores UK numbers in one form", () => {
    for (const n of ["07700 900123", "+44 7700 900123", "0044 7700 900123", "+44 (0)7700 900123"]) expect(normalisePhone(n)).toBe("+447700900123");
    for (const n of ["", "12345", "hello", "07700 9001", "+44 7700 900123 99"]) expect(normalisePhone(n)).toBeNull();
    expect(normalisePhone("+33 6 12 34 56 78")).toBe("+33612345678");
  });
  it("writes a calendar file with the private link", () => {
    const link = `https://example.com/booking#${"a".repeat(36)}.${"b".repeat(32)}`;
    const file = calendarFile({ id: "x", title: "Dinner; for 2, please", description: "Ref ABC", link, timezone: "Europe/London", date: "2027-07-15", start: 1140, end: 1245, now: 0 });
    expect(file).toContain("DTSTART:20270715T180000Z");
    expect(file).toContain("SUMMARY:Dinner\\; for 2\\, please");
    expect(file.replace(/\r\n /g, "")).toContain(link);
    expect(Math.max(...file.split("\r\n").map((l) => l.length))).toBeLessThanOrEqual(75);
  });
});

describe("made-up bookings", () => {
  it.each([["restaurant", restaurant], ["bar", bar], ["cafe", cafe]])("never clash and follow the rules: %s", (_, venue) => {
    let total = 0;
    for (let i = 0; i < 28; i++) {
      const date = addDays("2027-01-04", i);
      const list = madeUpBookings(venue, date);
      total += list.length;
      expect(madeUpBookings(venue, date)).toEqual(list);
      const seen = new Set<string>();
      for (const b of list) {
        const unit = unitsOf(venue.layouts.main!).find((u) => u.id === b.unit)!;
        expect(b.party).toBeLessThanOrEqual(unit.seats);
        for (const t of unit.tables) for (let m = b.start; m < b.end; m += 15) {
          expect(seen.has(`${t} ${m}`)).toBe(false);
          seen.add(`${t} ${m}`);
        }
      }
    }
    expect(total).toBeGreaterThan(100);
  });
});

describe("changing layouts", () => {
  it("picks the layout for the date and spots bookings that would lose a table", () => {
    expect(layoutNameOn(restaurant.settings, "2027-04-30")).toBe("main");
    expect(layoutNameOn(restaurant.settings, "2027-05-01")).toBe("summer");
    expect(hasTable(restaurant, "2027-05-01", "T1")).toBe(true);
    const booked = [{ ref: "AAAAAA", date: "2027-04-30", start: 1140, unit: "T1" }, { ref: "BBBBBB", date: "2027-04-30", start: 1140, unit: "A1+A2" }];
    expect(findOrphans(restaurant, booked).map((o) => o.ref)).toEqual(["AAAAAA"]);
  });
});
