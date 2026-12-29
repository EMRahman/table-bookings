// npm run preview: draws each floor plan as an image in preview/.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { floorPlanSvg } from "../src/shared/floorplan.ts";
import { describeLayout } from "./lib/check-venue.ts";
import { loadVenue, root } from "./lib/venue.ts";

const venue = loadVenue();
const out = join(root, "preview");
mkdirSync(out, { recursive: true });
// The image library cannot read CSS variables, so put the values in.
const css = readFileSync(join(root, "src/web/plan.css"), "utf8")
  .replace(/var\(--accent\)/g, venue.settings.website.colour)
  .replace(/var\(--[a-z-]+, *([^)]+)\)/g, "$1");
for (const [name, layout] of Object.entries(venue.layouts)) {
  const svg = floorPlanSvg(layout, { css });
  const png = new Resvg(svg, { background: "#ffffff", fitTo: { mode: "width", value: 1400 }, font: { loadSystemFonts: true, defaultFontFamily: "Arial" } }).render().asPng();
  const path = join(out, `${name}.png`);
  writeFileSync(path, png);
  console.log(`${relative(root, path)}  ${describeLayout(name, layout)}`);
}
