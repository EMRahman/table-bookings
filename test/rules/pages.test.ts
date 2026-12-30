import { existsSync, readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { root } from "../../scripts/lib/venue.ts";

const pages = readdirSync(`${root}dist`).filter((f) => f.endsWith(".html"));

it.each(pages)("%s links only to files that exist and are served as plain files", (page) => {
  const html = readFileSync(`${root}dist/${page}`, "utf8");
  expect(html).not.toContain("{{");
  const files = [...html.matchAll(/(?:src|href)="\/([\w-]+\.\w+)"/g)].map((m) => m[1]!);
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    expect(existsSync(`${root}dist/${file}`), file).toBe(true);
    expect(file.startsWith("staff"), `${file} would be sent to the Worker`).toBe(false);
  }
});

it("lets only the allowed websites embed the booking form, and nobody embed the rest", () => {
  const rules = readFileSync(`${root}dist/_headers`, "utf8").split(/\n(?=\/)/);
  const ancestors = Object.fromEntries(rules.map((r) => [r.split("\n")[0], /frame-ancestors ([^\n]+)/.exec(r)?.[1]]));
  expect(ancestors["/"]).toBe("'self' https://www.example.com");
  expect(ancestors["/booking"]).toBe("'none'");
  expect(ancestors["/pay"]).toBe("'none'");
});

it("shows the privacy notice as unfinished until the venue gives its details", () => {
  const html = readFileSync(`${root}dist/privacy.html`, "utf8");
  expect(html).toContain("Not finished.");
  expect(html).toMatch(/Information Commissioner's Office/);
});
