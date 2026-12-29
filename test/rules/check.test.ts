import { describe, expect, it } from "vitest";
import type { Venue } from "../../src/shared/types.ts";
import { checkVenue, describeChanges } from "../../scripts/lib/check-venue.ts";
import { readVenue, root } from "../../scripts/lib/venue.ts";
import { floorPlanSvg } from "../../src/shared/floorplan.ts";

const today = "2027-01-10";
const good = readVenue(`${root}examples/restaurant`);
/** Breaks one thing in a copy of the example and returns what check says. */
function broken(change: (v: Venue) => void): string {
  const copy = structuredClone(good);
  change(copy);
  return checkVenue(copy, today).errors.join("\n");
}
const table = (v: Venue, id: string) => v.layouts.main!.tables.find((t) => t.id === id)!;

describe("npm run check", () => {
  it.each(["venue", "examples/restaurant", "examples/bar", "examples/cafe"])("passes %s", (dir) => {
    expect(checkVenue(readVenue(`${root}${dir}`), today).errors).toEqual([]);
  });
  it.each<[string, (v: Venue) => void, RegExp]>([
    ["overlapping tables", (v) => { table(v, "A2").x = 100; }, /A1 and A2 overlap/],
    ["a table outside the room", (v) => { table(v, "W5").x = 990; }, /W5 sits partly outside/],
    ["a shared ID", (v) => { table(v, "W5").id = "w1"; }, /two tables are called/],
    ["a join across the room", (v) => { v.layouts.main!.joins.push({ tables: ["W1", "W5"], seats: 4, party: [3, 4] }); }, /W1\+W5 are not side by side/],
    ["a join of three where one is far away", (v) => { v.layouts.main!.joins[6]!.tables = ["A1", "A2", "B3"]; }, /not side by side/],
    ["a join with a missing table", (v) => { v.layouts.main!.joins.push({ tables: ["W1", "Z9"], seats: 4, party: [3, 4] }); }, /names Z9, but there is no such table/],
    ["a round table in a join", (v) => { v.layouts.main!.joins.push({ tables: ["R1", "A1"], seats: 8, party: [5, 8] }); }, /Round tables cannot be joined/],
    ["more guests than seats", (v) => { table(v, "A1").party = [3, 6]; }, /table A1 takes groups of up to 6 but has only 4 seats/],
    ["a size nobody can seat", (v) => { v.layouts.main!.joins.forEach((j) => { if (j.party[0] === 9) j.party = [10, 12]; }); }, /takes a group of 9/],
    ["odd times", (v) => { v.settings.services[0]!.starts = ["17:10"]; }, /17:10 in "Dinner" is not in 15-minute steps/],
    ["a stay that runs into the next sitting", (v) => { v.settings.stay[0]!.minutes = 135; }, /135-minute stay from 17:00 runs into the 19:00 sitting/],
    ["a date with no layout file", (v) => { v.settings.layouts.push({ from: "2027-09-01", use: "autumn" }); }, /no layouts\/autumn\.json/],
    ["no layout for today", (v) => { v.settings.layouts = [{ from: "2028-01-01", use: "main" }]; }, /no layout covers today/],
    ["a stay too small for the biggest join", (v) => { v.settings.stay[0]!.maxParty = 8; }, /no stay covers that many/],
    ["a misspelt setting", (v) => { (v.settings.booking as unknown as Record<string, number>).dayAhead = 3; }, /"dayAhead", which is not a setting/],
    ["an impossible date", (v) => { v.settings.closedDates.push("2027-02-30"); }, /2027-02-30 is not a real date/],
    ["a race day typed wrongly", (v) => { v.settings.deposits = [{ name: "Ascot", perPersonMinor: 500, dates: ["2027-06-31"] }]; }, /2027-06-31 in deposit "Ascot" is not a real date/],
    ["styling that could break the page", (v) => { v.settings.website.font = "x;}</style><script>"; }, /website, font/],
    ["both kinds of start time", (v) => { v.settings.services[0]!.from = "17:00"; }, /needs either "starts"/],
  ])("catches %s", (_, change, message) => {
    expect(broken(change)).toMatch(message);
  });
  it("summarises changes, to spot a slip", () => {
    const after = structuredClone(good);
    after.layouts.main!.tables = after.layouts.main!.tables.filter((t) => t.id !== "R1");
    after.settings.resetMinutes = 30;
    const text = describeChanges(good, after).join("\n");
    expect(text).toMatch(/50 to 42 seats/);
    expect(text).toMatch(/removed R1/);
    expect(text).toMatch(/resetMinutes: 15 → 30/);
  });
});

describe("the floor plan", () => {
  it("labels every state in words and escapes text", () => {
    const layout = structuredClone(good.layouts.main!);
    layout.features![0]!.label = `<img src=x onerror="1">`;
    const svg = floorPlanSvg(layout, { states: { A1: "taken", A2: "free" }, selected: ["A2", "A3"], joins: [{ id: "A2+A3", tables: ["A2", "A3"], seats: 8 }], interactive: true });
    expect(svg).toContain('data-join="A2+A3" tabindex="0" role="button" aria-pressed="true" aria-label="Join tables A2 and A3, seats 8"');
    expect(svg).not.toContain("<img");
    expect(svg).toContain('aria-label="Table A1, seats 4, taken"');
    expect(svg).toContain('class="halo"');
  });
});
