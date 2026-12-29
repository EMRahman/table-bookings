// npm run splash: draws the opening picture for the README, in docs/splash.png.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { splashSvg } from "../src/shared/splash.ts";
import { textOn } from "./lib/colour.ts";
import { loadVenue, root } from "./lib/venue.ts";

const venue = loadVenue();
const svg = splashSvg(venue, textOn(venue.settings.website.colour), new Date().toISOString().slice(0, 10), true);
writeFileSync(join(root, "docs/splash.png"), new Resvg(svg, { fitTo: { mode: "width", value: 1600 }, font: { loadSystemFonts: true, defaultFontFamily: "Georgia" } }).render().asPng());
console.log("docs/splash.png");
