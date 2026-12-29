// Draws a layout as SVG text. The guest page, the staff page and `npm run preview` all use
// this, so the picture an owner approves is the picture guests see.
import type { Layout, Table, UnitState } from "./types.ts";

export interface PlanOptions {
  states?: Record<string, UnitState>;
  selected?: string[];
  /** Tables become focusable buttons with labels for screen readers. */
  interactive?: boolean;
  /** Second line on each table; defaults to its state, or its seats when there is none. */
  notes?: Record<string, string>;
  /** Joins this group can book. Each is drawn as one long table, with a "+" to pick it. */
  joins?: { id: string; tables: string[]; seats: number }[];
  /** Written into the SVG itself, for use outside a web page. */
  css?: string;
}

export const STATE_WORDS: Record<UnitState, string> = {
  free: "Free",
  taken: "Taken",
  small: "Too small",
  large: "Too large",
  walkin: "Walk-in only",
};

const SHORT: Record<UnitState, string> = { free: "Free", taken: "Taken", small: "Too small", large: "Too large", walkin: "Walk-in" };

export const escapeXml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function chairs(t: Table): string {
  const depth = 13;
  const gap = 5;
  const out: string[] = [];
  const chair = (cx: number, cy: number, width: number, angle: number) =>
    out.push(`<rect class="chair" x="${-width / 2}" y="${-depth / 2}" width="${width}" height="${depth}" rx="5" transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)}) rotate(${angle.toFixed(1)})"/>`);
  if (t.shape === "round") {
    const r = t.w / 2;
    const width = Math.min(38, (2 * Math.PI * (r + gap)) / t.seats - 8);
    for (let i = 0; i < t.seats; i++) {
      const a = (i / t.seats) * 2 * Math.PI;
      const d = r + gap + depth / 2;
      chair(t.x + r + Math.sin(a) * d, t.y + r - Math.cos(a) * d, width, (a * 180) / Math.PI);
    }
    return out.join("");
  }
  const across = t.chairs ? t.chairs === "top-bottom" : t.w >= t.h;
  const long = across ? t.w : t.h;
  const first = Math.ceil(t.seats / 2);
  for (const [side, count] of [first, t.seats - first].entries()) {
    const width = Math.min(38, long / Math.max(count, 1) - 10);
    for (let i = 0; i < count; i++) {
      const along = ((i + 0.5) / count) * long;
      const off = gap + depth / 2;
      if (across) chair(t.x + along, side ? t.y + t.h + off : t.y - off, width, 0);
      else chair(side ? t.x + t.w + off : t.x - off, t.y + along, width, 90);
    }
  }
  return out.join("");
}

function table(t: Table, o: PlanOptions): string {
  const state = o.states?.[t.id];
  const selected = o.selected?.includes(t.id) ?? false;
  const cx = t.x + t.w / 2;
  const cy = t.y + t.h / 2;
  const box = t.shape === "round"
    ? (cls: string) => `<ellipse class="${cls}" cx="${cx}" cy="${cy}" rx="${t.w / 2}" ry="${t.h / 2}"/>`
    : (cls: string) => `<rect class="${cls}" x="${t.x}" y="${t.y}" width="${t.w}" height="${t.h}" rx="8"/>`;
  const note = o.notes?.[t.id] ?? (state ? (state === "free" ? `Seats ${t.seats}` : SHORT[state]) : t.walkInOnly ? "Walk-in" : `Seats ${t.seats}`);
  const label = `Table ${t.id}, seats ${t.seats}${state ? `, ${STATE_WORDS[state].toLowerCase()}` : ""}${o.notes?.[t.id] ? `, ${o.notes[t.id]}` : ""}`;
  const attrs = o.interactive
    ? ` tabindex="0" role="button" aria-label="${escapeXml(label)}" aria-pressed="${selected}"${state && state !== "free" ? ' aria-disabled="true"' : ""}`
    : "";
  const small = Math.min(t.w, t.h) < 60;
  const words = small
    ? `<text class="name" x="${cx}" y="${cy + 7}">${escapeXml(t.id)}</text>`
    : `<text class="name" x="${cx}" y="${cy - 1}">${escapeXml(t.id)}</text><text class="note" x="${cx}" y="${cy + 21}">${escapeXml(note)}</text>`;
  return `<g class="table ${state ? `is-${state}` : "is-plain"}${selected ? " is-selected" : ""}" data-table="${escapeXml(t.id)}"${attrs}>${chairs(t)}${box("top")}${state === "taken" ? box("hatch") : ""}${words}</g>`;
}

/** A bridge between two neighbouring tables, and a "+" in the gap for picking the pair. */
function bridge(a: Table, b: Table): { x: number; y: number; w: number; h: number; cx: number; cy: number } {
  const across = Math.abs(a.x + a.w / 2 - (b.x + b.w / 2)) > Math.abs(a.y + a.h / 2 - (b.y + b.h / 2));
  const [p, q] = (across ? a.x < b.x : a.y < b.y) ? [a, b] : [b, a];
  if (across) {
    const top = Math.max(p.y, q.y);
    const h = Math.min(p.y + p.h, q.y + q.h) - top;
    return { x: p.x + p.w / 2, y: top, w: q.x + q.w / 2 - p.x - p.w / 2, h, cx: (p.x + p.w + q.x) / 2, cy: top + h / 2 };
  }
  const left = Math.max(p.x, q.x);
  const w = Math.min(p.x + p.w, q.x + q.w) - left;
  return { x: left, y: p.y + p.h / 2, w, h: q.y + q.h / 2 - p.y - p.h / 2, cx: left + w / 2, cy: (p.y + p.h + q.y) / 2 };
}

export function floorPlanSvg(layout: Layout, options: PlanOptions = {}): string {
  const { width, height } = layout.room;
  const pad = 14;
  const features = (layout.features ?? []).map((f) => {
    const cx = f.x + f.w / 2;
    const label = !f.label ? "" : f.type === "zone"
      ? `<text class="place" x="${cx}" y="${f.y + 40}">${escapeXml(f.label)}</text>`
      : f.type === "bar"
        ? `<text class="place" x="${cx}" y="${f.y + f.h / 2 + 6}">${escapeXml(f.label)}</text>`
        : `<text class="place" x="${cx}" y="${f.y < height / 2 ? f.y + f.h + 22 : f.y - 10}">${escapeXml(f.label)}</text>`;
    const mark = f.type === "pillar"
      ? `<ellipse cx="${cx}" cy="${f.y + f.h / 2}" rx="${f.w / 2}" ry="${f.h / 2}"/>`
      : `<rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}"/>`;
    return `<g class="feature ${f.type}">${mark}${label}</g>`;
  });
  const byId = new Map(layout.tables.map((t) => [t.id, t]));
  const links = layout.joins.filter((j) => j.tables.length === 2).map((j) => {
    const [a, b] = j.tables.map((id) => byId.get(id));
    if (!a || !b) return "";
    return `<line class="join" x1="${a.x + a.w / 2}" y1="${a.y + a.h / 2}" x2="${b.x + b.w / 2}" y2="${b.y + b.h / 2}"/>`;
  });
  const pairs = (options.joins ?? []).filter((j) => j.tables.length === 2).flatMap((j) => {
    const [a, b] = j.tables.map((id) => byId.get(id));
    return a && b ? [{ ...j, ...bridge(a, b), on: j.tables.length === options.selected?.length && j.tables.every((t) => options.selected!.includes(t)) }] : [];
  });
  const bridges = pairs.map((j) => `<rect class="bridge" x="${j.x}" y="${j.y}" width="${j.w}" height="${j.h}"/>`);
  const pluses = pairs.map((j) => `<g class="plus${j.on ? " is-on" : ""}" data-join="${escapeXml(j.id)}"${options.interactive ? ` tabindex="0" role="button" aria-pressed="${j.on}" aria-label="Join tables ${escapeXml(j.tables.join(" and "))}, seats ${j.seats}"` : ""}>`
    + `<circle class="reach" cx="${j.cx}" cy="${j.cy}" r="30"/><circle class="dot" cx="${j.cx}" cy="${j.cy}" r="17"/><path d="M${j.cx - 8} ${j.cy}h16M${j.cx} ${j.cy - 8}v16"/></g>`);
  const picked = layout.tables.filter((t) => options.selected?.includes(t.id));
  const halo = picked.length < 2 ? "" : (() => {
    const x = Math.min(...picked.map((t) => t.x)) - 7;
    const y = Math.min(...picked.map((t) => t.y)) - 7;
    const right = Math.max(...picked.map((t) => t.x + t.w)) + 7;
    const bottom = Math.max(...picked.map((t) => t.y + t.h)) + 7;
    return `<rect class="halo" x="${x}" y="${y}" width="${right - x}" height="${bottom - y}" rx="13"/>`;
  })();
  return `<svg xmlns="http://www.w3.org/2000/svg" class="plan" viewBox="${-pad} ${-pad} ${width + pad * 2} ${height + pad * 2}"${options.interactive ? ' role="group" aria-label="Floor plan"' : ' role="img" aria-label="Floor plan"'}>`
    + (options.css ? `<style>${options.css}</style>` : "")
    + `<defs><pattern id="hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line class="hatch-line" x1="0" y1="0" x2="0" y2="9"/></pattern></defs>`
    + `<rect class="room" x="0" y="0" width="${width}" height="${height}"/>`
    + features.join("") + links.join("") + bridges.join("") + halo + layout.tables.map((t) => table(t, options)).join("") + pluses.join("") + `</svg>`;
}
