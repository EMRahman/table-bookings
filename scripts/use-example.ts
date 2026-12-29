// npm run use-example cafe: replaces venue/ with one of the examples.
import { cpSync, existsSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { root } from "./lib/venue.ts";

const name = process.argv[2] ?? "";
const examples = readdirSync(join(root, "examples"));
if (!examples.includes(name)) {
  console.error(`Choose one of: ${examples.join(", ")}. For example: npm run use-example ${examples[0]}`);
  process.exit(1);
}
const venue = join(root, "venue");
if (existsSync(venue)) {
  const backup = `venue-before-${Date.now()}`;
  renameSync(venue, join(root, backup));
  console.log(`Your previous files are in ${backup}/. Delete that folder once you are happy.`);
}
cpSync(join(root, "examples", name), venue, { recursive: true });
console.log(`venue/ is now the ${name} example. Run: npm run check`);
