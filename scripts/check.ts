// npm run check: tests the files in venue/ and explains any problem in plain words.
import { execFileSync } from "node:child_process";
import { relative } from "node:path";
import type { Venue } from "../src/shared/types.ts";
import { checkVenue, describeChanges, describeLayout } from "./lib/check-venue.ts";
import { readVenue, root, venueDir } from "./lib/venue.ts";

const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

/** The venue as it was on the main branch, or in the last commit. Null outside git. */
function previous(): { from: string; venue: Venue } | null {
  const dir = relative(root, venueDir);
  for (const from of ["origin/HEAD", "origin/main", "HEAD"]) {
    try {
      const read = (path: string) => {
        const { $schema: _, ...rest } = JSON.parse(git("show", `${from}:./${path}`));
        return rest;
      };
      const files = git("ls-tree", "--name-only", from, `${dir}/layouts/`).split("\n").filter((f) => f.endsWith(".json"));
      return {
        from,
        venue: { settings: read(`${dir}/settings.json`), layouts: Object.fromEntries(files.map((f) => [f.split("/").pop()!.slice(0, -5), read(f)])) } as Venue,
      };
    } catch { /* try the next one */ }
  }
  return null;
}

let venue: Venue;
try {
  venue = readVenue();
} catch (error) {
  console.error(`✗ ${(error as Error).message}`);
  process.exit(1);
}
const { errors, warnings } = checkVenue(venue, new Date().toISOString().slice(0, 10));
for (const w of warnings) console.log(`! ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`✗ ${e}`);
  console.error(`\n${errors.length} problem${errors.length > 1 ? "s" : ""} to fix.`);
  process.exit(1);
}
console.log(`✓ ${venue.settings.name}: the venue files are fine.`);
for (const [name, layout] of Object.entries(venue.layouts)) console.log(`  ${describeLayout(name, layout)}`);
const before = previous();
if (before) {
  const changes = describeChanges(before.venue, venue);
  console.log(changes.length ? `\nChanged since ${before.from}:\n${changes.map((c) => `  • ${c}`).join("\n")}` : `\nNothing changed since ${before.from}.`);
}
