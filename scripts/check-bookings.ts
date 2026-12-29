// Part of `npm run deploy`: stops if the new files would leave a future booking without its
// table. Prints references and dates only, never guest details.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tradingToday } from "../src/shared/rules.ts";
import { venueNow } from "../src/shared/time.ts";
import { findOrphans, type BookedTable } from "./lib/orphans.ts";
import { loadVenue, root } from "./lib/venue.ts";

const venue = loadVenue();
const local = process.argv.includes("--local");
const today = tradingToday(venue.settings, venueNow(venue.settings.timezone, Date.now()));
const sql = `SELECT ref, service_date AS date, start_min AS start, unit_id AS unit FROM bookings
  WHERE service_date >= '${today}' AND status IN ('confirmed', 'seated') AND demo = 0 ORDER BY service_date, start_min`;
const run = spawnSync(join(root, "node_modules/.bin/wrangler"), ["d1", "execute", "DB", local ? "--local" : "--remote", "--json", "--command", sql], { cwd: root, encoding: "utf8" });
const output = `${run.stdout}\n${run.stderr}`;

if (/no such table/i.test(output)) {
  console.log("✓ No bookings yet: this is a new database.");
} else if (run.status !== 0) {
  console.warn(`! Could not read the bookings, so this change was NOT compared with them.
  Bookings are still safe: any that lose their table show as "needs a table" on the staff page.
  To turn the check on, give the build's API token the "D1: Read" permission (SETUP.md, "Checks before each deploy").
  Wrangler said: ${(output.match(/"text": "([^"]+)"/)?.[1] ?? output.trim().split("\n").find((l) => /error/i.test(l)) ?? "nothing").slice(0, 300)}`);
} else {
  const rows = (JSON.parse(run.stdout) as { results: BookedTable[] }[])[0]!.results;
  const orphans = findOrphans(venue, rows);
  if (orphans.length) {
    console.error(`✗ Not deployed. ${orphans.length} future booking${orphans.length > 1 ? "s" : ""} would lose their table:
${orphans.map((o) => `    ${o.ref}  ${o.date}  ${o.time}  table ${o.unit}`).join("\n")}
  Start the new layout after these dates, or have staff move these bookings first.`);
    process.exit(1);
  }
  console.log(`✓ All ${rows.length} future bookings keep their table.`);
}
