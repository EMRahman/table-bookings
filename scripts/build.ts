// Turns venue/ and src/web/ into dist/, which Cloudflare serves as free static files.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { layoutNameOn } from "../src/shared/rules.ts";
import { escapeXml } from "../src/shared/floorplan.ts";
import { SPLASH_SUBTITLE, SPLASH_TITLE, splashSvg } from "../src/shared/splash.ts";
import { textOn } from "./lib/colour.ts";
import { loadVenue, root } from "./lib/venue.ts";

const venue = loadVenue();
const { settings } = venue;
const dist = join(root, "dist");
const web = join(root, "src/web");

/** Writes only when something changed, so `wrangler dev` does not rebuild for ever. */
function write(path: string, text: string): void {
  try {
    if (readFileSync(path, "utf8") === text) return;
  } catch { /* new file */ }
  writeFileSync(path, text);
}

mkdirSync(join(root, "src/generated"), { recursive: true });
write(join(root, "src/generated/venue.ts"), `// Made from venue/ by scripts/build.ts. Do not edit.
import type { Venue } from "../shared/types.ts";
export const venue: Venue = ${JSON.stringify(venue, null, 2)};
`);

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const options = { bundle: true, minify: true, target: "es2022", outdir: dist, logLevel: "warning" } as const;
await Promise.all([
  build({ ...options, format: "esm", entryPoints: [
    ...["book", "booking", "pay", "locked"].map((n) => ({ in: join(web, `${n}.ts`), out: n })),
    // Not called staff.js: /staff* goes to the Worker and is covered by the staff login.
    { in: join(web, "staff.ts"), out: "desk" },
  ] }),
  build({ ...options, format: "iife", entryPoints: [join(web, "embed.ts")] }),
]);

const css = (name: string) => readFileSync(join(web, `${name}.css`), "utf8");
const theme = `:root{--accent:${settings.website.colour};--on-accent:${textOn(settings.website.colour)};--font:${settings.website.font}}\n`;
const tidy = async (text: string) => (await build({ stdin: { contents: text, loader: "css" }, minify: true, write: false })).outputFiles[0]!.text;
write(join(dist, "book.css"), await tidy(theme + css("plan") + css("base") + css("book")));
write(join(dist, "desk.css"), await tidy(theme + css("plan") + css("base") + css("staff")));

const current = venue.layouts[layoutNameOn(settings, new Date().toISOString().slice(0, 10))!]!;
const { privacy } = settings;
const words: Record<string, string> = {
  notReady: privacy ? "" : `<p class="save"><strong>Not finished.</strong> ${escapeXml(settings.name)} has not added its contact details yet, so it cannot take real bookings. If this is the demo, please do not enter real details.</p>`,
  controller: escapeXml(privacy ? `${privacy.legalName}, ${privacy.address}` : settings.name),
  contact: privacy ? `<a href="mailto:${escapeXml(privacy.email)}">${escapeXml(privacy.email)}</a>${settings.phone ? escapeXml(` or ${settings.phone}`) : ""}` : settings.phone ? escapeXml(settings.phone) : "the venue",
  name: escapeXml(settings.name),
  phone: settings.phone ? escapeXml(` on ${settings.phone}`) : "",
  splashTitle: escapeXml(SPLASH_TITLE),
  splashSubtitle: escapeXml(SPLASH_SUBTITLE),
  keepDays: String(settings.keepDetailsDays ?? 30),
  // A room that is wider than it is tall gets more of the page.
  shape: current.room.width > current.room.height ? "wide" : "tall",
};
for (const file of readdirSync(join(web, "pages"))) {
  write(join(dist, file), readFileSync(join(web, "pages", file), "utf8").replace(/\{\{(\w+)\}\}/g, (_, key: string) => words[key] ?? ""));
}
write(join(dist, "splash.svg"), splashSvg(venue, textOn(settings.website.colour), new Date().toISOString().slice(0, 10)));
write(join(dist, "icon.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="8" y="8" width="16" height="16" rx="3" fill="${settings.website.colour}"/><g fill="#8a9099"><rect x="11" y="2" width="10" height="4" rx="2"/><rect x="11" y="26" width="10" height="4" rx="2"/><rect x="2" y="11" width="4" height="10" rx="2"/><rect x="26" y="11" width="4" height="10" rx="2"/></g></svg>`);

const csp = (ancestors: string) => [
  "default-src 'self'", "script-src 'self' https://challenges.cloudflare.com", "frame-src 'self' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "base-uri 'none'", "form-action 'self'", `frame-ancestors ${ancestors}`,
].join("; ");
const page = (path: string, ancestors: string, extra = "") => `${path}
  Content-Security-Policy: ${csp(ancestors)}
  X-Content-Type-Options: nosniff
${extra}`;
write(join(dist, "_headers"), [
  page("/", ["'self'", ...settings.website.embedOn].join(" ")),
  ...["/privacy", "/locked", "/embed-test"].map((p) => page(p, "'none'")),
  // These carry a private link after the #, so they never tell other sites where they are.
  ...["/booking", "/pay"].map((p) => page(p, "'none'", "  Referrer-Policy: no-referrer\n  Cache-Control: no-store\n")),
].join("\n"));
console.log(`Built ${settings.name}.`);
