import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Venue } from "../../src/shared/types.ts";
import { checkVenue } from "./check-venue.ts";

export const root = fileURLToPath(new URL("../../", import.meta.url));

/** VENUE_DIR=examples/cafe npm run dev  tries another venue without copying it. */
export const venueDir = join(root, process.env.VENUE_DIR || "venue");

function readJson(path: string): unknown {
  const text = readFileSync(path, "utf8");
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${relative(root, path)} is not valid JSON, often a missing or extra comma. ${(error as Error).message}`);
  }
}

const strip = (value: unknown) => {
  const { $schema: _, ...rest } = value as Record<string, unknown>;
  return rest;
};

/** Reads the files as they are, unchecked. */
export function readVenue(dir = venueDir): Venue {
  const settingsPath = join(dir, "settings.json");
  if (!existsSync(settingsPath)) throw new Error(`There is no settings.json in ${relative(root, dir) || dir}`);
  const layoutsDir = join(dir, "layouts");
  const files = existsSync(layoutsDir) ? readdirSync(layoutsDir).filter((f) => f.endsWith(".json")).sort() : [];
  return {
    settings: strip(readJson(settingsPath)),
    layouts: Object.fromEntries(files.map((f) => [basename(f, ".json"), strip(readJson(join(layoutsDir, f)))])),
  } as unknown as Venue;
}

/** Reads the files and stops with a plain explanation if they cannot be used. */
export function loadVenue(dir = venueDir): Venue {
  let problems: string[];
  try {
    const venue = readVenue(dir);
    problems = checkVenue(venue, new Date().toISOString().slice(0, 10)).errors;
    if (!problems.length) return venue;
  } catch (error) {
    problems = [(error as Error).message];
  }
  console.error(`\nThe venue files need fixing first:\n${problems.map((p) => `  ✗ ${p}`).join("\n")}\n`);
  process.exit(1);
}
