// Everything `npm run check` looks for. Messages are read by business owners, so they say
// what is wrong and what to do about it.
import { readFileSync } from "node:fs";
import { Ajv, type ErrorObject } from "ajv";
import type { Layout, Range, Settings, Table, Venue } from "../../src/shared/types.ts";
import { BLOCK, isDate } from "../../src/shared/time.ts";
import { layoutNameOn, maxParty, serviceStarts, stayFor, totalSeats, unitsOf } from "../../src/shared/rules.ts";

export interface CheckResult {
  errors: string[];
  warnings: string[];
}

const schema = (name: string) => JSON.parse(readFileSync(new URL(`../../schema/${name}.json`, import.meta.url), "utf8"));
const ajv = new Ajv({ allErrors: true, allowUnionTypes: true, strict: false });
const settingsShape = ajv.compile(schema("settings"));
const layoutShape = ajv.compile(schema("layout"));

function explain(file: string, data: unknown, error: ErrorObject): string | null {
  const parts = error.instancePath.split("/").slice(1);
  let where = "";
  let value: unknown = data;
  for (const part of parts) {
    value = (value as Record<string, unknown>)?.[part];
    const id = (value as { id?: string; name?: string })?.id ?? (value as { name?: string })?.name;
    where += /^\d+$/.test(part) ? ` "${typeof id === "string" ? id : `number ${Number(part) + 1}`}"` : `${where ? ", " : ""}${part}`;
  }
  const at = `${file}${where ? `: ${where}` : ""}`;
  switch (error.keyword) {
    case "additionalProperties": return `${at} has "${error.params.additionalProperty}", which is not a setting. Check the spelling.`;
    case "required": return `${at} is missing "${error.params.missingProperty}".`;
    case "pattern": return `${at} is ${JSON.stringify(value)}. Expected: ${(error.parentSchema as { description?: string })?.description ?? `a value matching ${error.params.pattern}`}.`;
    case "enum": return `${at} is ${JSON.stringify(value)}. It must be one of: ${error.params.allowedValues.join(", ")}.`;
    case "oneOf": case "const": return null;
    default: return `${at} ${error.message}.`;
  }
}

const span = (r: Range) => `${r[0]}–${r[1]}`;

function touches(a: Table, b: Table, reach: number): boolean {
  const gapX = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w);
  const gapY = Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h);
  const lined = (gap: number, smaller: number) => -gap >= smaller / 2;
  return (gapX <= reach && lined(gapY, Math.min(a.h, b.h))) || (gapY <= reach && lined(gapX, Math.min(a.w, b.w)));
}

function overlap(a: Table, b: Table): boolean {
  const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
  if (apart) return false;
  if (a.shape === "round" && b.shape === "round") {
    return Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2) < (a.w + b.w) / 2;
  }
  return true;
}

function checkLayout(file: string, layout: Layout): CheckResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { width, height } = layout.room;
  const byId = new Map<string, Table>();
  const seen = new Set<string>();
  for (const t of layout.tables) {
    if (seen.has(t.id.toUpperCase())) errors.push(`${file}: two tables are called "${t.id}". Every table needs its own ID.`);
    seen.add(t.id.toUpperCase());
    byId.set(t.id, t);
    if (t.x + t.w > width || t.y + t.h > height) errors.push(`${file}: table ${t.id} sits partly outside the room, which is ${width} by ${height}.`);
    if (t.shape === "round" && t.w !== t.h) errors.push(`${file}: round table ${t.id} must have the same w and h.`);
  }
  layout.tables.forEach((a, i) => {
    for (const b of layout.tables.slice(i + 1)) if (overlap(a, b)) errors.push(`${file}: tables ${a.id} and ${b.id} overlap. Move one of them.`);
  });
  const reach = Math.max(width, height) * 0.03;
  const joins = new Set<string>();
  for (const j of layout.joins) {
    const name = j.tables.join("+");
    const key = [...j.tables].sort().join("+");
    if (joins.has(key)) errors.push(`${file}: join ${name} is listed twice.`);
    joins.add(key);
    const missing = j.tables.filter((id) => !byId.has(id));
    if (missing.length) {
      errors.push(`${file}: join ${name} names ${missing.join(" and ")}, but there is no such table.`);
      continue;
    }
    const tables = j.tables.map((id) => byId.get(id)!);
    const round = tables.filter((t) => t.shape === "round");
    if (round.length) errors.push(`${file}: join ${name} includes round table ${round[0]!.id}. Round tables cannot be joined.`);
    const linked = [tables[0]!];
    for (let grew = true; grew;) {
      grew = false;
      for (const t of tables) {
        if (!linked.includes(t) && linked.some((l) => touches(l, t, reach))) {
          linked.push(t);
          grew = true;
        }
      }
    }
    if (linked.length < tables.length) errors.push(`${file}: the tables in join ${name} are not side by side.`);
    const sum = tables.reduce((n, t) => n + t.seats, 0);
    if (j.seats > sum) errors.push(`${file}: join ${name} says it seats ${j.seats}, but its tables have only ${sum} seats.`);
  }
  for (const u of unitsOf(layout)) {
    const what = u.tables.length > 1 ? `join ${u.id}` : `table ${u.id}`;
    for (const [field, range] of [["party", u.party], ["quietParty", u.quietParty]] as const) {
      if (!range) continue;
      if (range[0] > range[1]) errors.push(`${file}: ${what} has ${field} ${span(range)}. Put the smaller number first.`);
      if (range[1] > u.seats) errors.push(`${file}: ${what} takes groups of up to ${range[1]} but has only ${u.seats} seats.`);
    }
    if (u.quietParty && (u.quietParty[0] > u.party[0] || u.quietParty[1] < u.party[1])) warnings.push(`${file}: ${what} has a quietParty narrower than its party range, so it relaxes nothing.`);
  }
  if (!errors.length) {
    const online = unitsOf(layout).filter((u) => !u.walkInOnly);
    if (!online.length) errors.push(`${file}: every table is walk-in only, so nobody could book.`);
    const gaps: number[] = [];
    for (let n = 1; n <= maxParty(layout); n++) {
      const fits = (r?: Range) => !!r && n >= r[0] && n <= r[1];
      if (!online.some((u) => fits(u.party) || fits(u.quietParty))) gaps.push(n);
    }
    if (gaps.length) errors.push(`${file}: no table or join takes a group of ${gaps.join(", ")}, although larger groups can book. Widen a party range.`);
  }
  return { errors, warnings };
}

function checkSettings(settings: Settings, venue: Venue, today: string): CheckResult {
  const file = "settings.json";
  const errors: string[] = [];
  const warnings: string[] = [];
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: settings.timezone });
  } catch {
    errors.push(`${file}: "${settings.timezone}" is not a timezone. Use a name like Europe/London.`);
  }
  try {
    new Intl.NumberFormat("en-GB", { style: "currency", currency: settings.currency });
  } catch {
    errors.push(`${file}: "${settings.currency}" is not a currency code.`);
  }
  const steps = (what: string, minutes: number) => {
    if (minutes % BLOCK) errors.push(`${file}: ${what} is not in ${BLOCK}-minute steps.`);
  };
  for (const s of settings.stay) steps(`the ${s.minutes}-minute stay`, s.minutes);
  if (new Set(settings.stay.map((s) => s.maxParty)).size < settings.stay.length) errors.push(`${file}: two stays have the same maxParty. Keep one of them.`);
  for (const s of settings.stay) if (settings.resetMinutes >= s.minutes) errors.push(`${file}: resetMinutes must be shorter than the ${s.minutes}-minute stay.`);

  for (const service of settings.services) {
    const fixed = !!service.starts;
    const flexible = [service.from, service.lastStart, service.everyMinutes].filter((v) => v !== undefined).length;
    if (fixed === flexible > 0 || (!fixed && flexible < 3)) {
      errors.push(`${file}: service "${service.name}" needs either "starts", or all three of "from", "lastStart" and "everyMinutes".`);
      continue;
    }
    for (const time of service.starts ?? [service.from!, service.lastStart!]) steps(`${time} in "${service.name}"`, Number(time.slice(3)));
    if (service.everyMinutes) steps(`everyMinutes in "${service.name}"`, service.everyMinutes);
    if (!fixed) continue;
    const starts = serviceStarts(service);
    if (starts.at(-1)! - starts[0]! >= 1440 || new Set(starts).size < starts.length) errors.push(`${file}: the starts in "${service.name}" must be in order, with no repeats.`);
    const longest = settings.stay.reduce((a, b) => (b.minutes > a.minutes ? b : a));
    for (let i = 1; i < starts.length; i++) {
      if (longest.minutes > starts[i]! - starts[i - 1]!) {
        errors.push(`${file}: a ${longest.minutes}-minute stay from ${service.starts![i - 1]} runs into the ${service.starts![i]} sitting in "${service.name}". Shorten the stay or space the sittings out.`);
        break;
      }
    }
  }
  for (const date of [...settings.closedDates, ...settings.layouts.map((l) => l.from)]) if (!isDate(date)) errors.push(`${file}: ${date} is not a real date.`);
  const froms = settings.layouts.map((l) => l.from);
  if (new Set(froms).size < froms.length) errors.push(`${file}: two layouts start on the same date.`);
  for (const { use, from } of settings.layouts) if (!venue.layouts[use]) errors.push(`${file}: from ${from} the layout is "${use}", but there is no layouts/${use}.json.`);
  if (!layoutNameOn(settings, today)) errors.push(`${file}: no layout covers today. The earliest starts on ${[...froms].sort()[0]}.`);
  for (const name of Object.keys(venue.layouts)) if (!settings.layouts.some((l) => l.use === name)) warnings.push(`layouts/${name}.json is not used by any date in ${file}.`);

  if (!errors.length) {
    const used = settings.layouts.map((l) => venue.layouts[l.use]!);
    const biggest = Math.max(...used.map(maxParty));
    if (Math.max(...settings.stay.map((s) => s.maxParty)) < biggest) errors.push(`${file}: tables take groups of up to ${biggest}, but no stay covers that many. Raise the last maxParty in "stay".`);
    const cap = settings.booking.maxArrivalsPer30Min;
    if (cap !== null && cap < biggest) warnings.push(`${file}: groups larger than ${cap} can never book, because maxArrivalsPer30Min is ${cap}.`);
  }
  for (const rule of settings.deposits ?? []) {
    for (const date of rule.dates ?? []) if (!isDate(date)) errors.push(`${file}: ${date} in deposit "${rule.name}" is not a real date.`);
    if (rule.dates?.length && rule.dates.every((d) => d < today)) warnings.push(`${file}: every date in deposit "${rule.name}" has passed.`);
  }
  if (settings.deposits?.length) warnings.push(`${file}: deposits are set. The demo simulates payment; a live venue cannot take those bookings online until Stripe is connected. See docs/DEPOSITS.md.`);
  if (!settings.phone) warnings.push(`${file}: there is no "phone", so large groups are told to contact the venue without a number.`);
  return { errors, warnings };
}

export function checkVenue(venue: Venue, today: string): CheckResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const shape = (file: string, validate: typeof settingsShape, data: unknown) => {
    if (validate(data)) return true;
    const found = (validate.errors ?? []).map((e) => explain(file, data, e)).filter((e) => e !== null);
    errors.push(...new Set(found.length ? found : [`${file} is not in the right format.`]));
    return false;
  };
  const layouts = Object.entries(venue.layouts).map(([name, layout]) => {
    const file = `layouts/${name}.json`;
    if (!shape(file, layoutShape, layout)) return false;
    const result = checkLayout(file, layout);
    errors.push(...result.errors);
    warnings.push(...result.warnings);
    return true;
  });
  if (shape("settings.json", settingsShape, venue.settings) && layouts.every(Boolean)) {
    const result = checkSettings(venue.settings, venue, today);
    errors.push(...result.errors);
    warnings.push(...result.warnings);
  }
  return { errors, warnings };
}

export function describeLayout(name: string, layout: Layout): string {
  const walkIn = layout.tables.filter((t) => t.walkInOnly).length;
  return `${name}: ${totalSeats(layout)} seats, ${layout.tables.length} tables, ${layout.joins.length} joins${walkIn ? `, ${walkIn} tables kept for walk-ins` : ""}`;
}

/** What changed since the last agreed version, to spot a slip such as losing half the seats. */
export function describeChanges(before: Venue, after: Venue): string[] {
  const out: string[] = [];
  for (const name of new Set([...Object.keys(before.layouts), ...Object.keys(after.layouts)])) {
    const a = before.layouts[name];
    const b = after.layouts[name];
    if (!a) out.push(`New layout ${describeLayout(name, b!)}`);
    else if (!b) out.push(`Layout ${name} removed`);
    else {
      const ids = (l: Layout) => l.tables.map((t) => t.id);
      const added = ids(b).filter((id) => !ids(a).includes(id));
      const removed = ids(a).filter((id) => !ids(b).includes(id));
      if (totalSeats(a) !== totalSeats(b)) out.push(`${name}: ${totalSeats(a)} to ${totalSeats(b)} seats`);
      if (added.length) out.push(`${name}: added ${added.join(", ")}`);
      if (removed.length) out.push(`${name}: removed ${removed.join(", ")}`);
      const changed = b.tables.filter((t) => a.tables.some((o) => o.id === t.id && JSON.stringify(o) !== JSON.stringify(t))).map((t) => t.id);
      if (changed.length) out.push(`${name}: changed ${changed.join(", ")}`);
      if (JSON.stringify(a.joins) !== JSON.stringify(b.joins)) out.push(`${name}: joins changed, ${a.joins.length} before and ${b.joins.length} now`);
    }
  }
  const keys = new Set([...Object.keys(before.settings), ...Object.keys(after.settings)]) as Set<keyof Settings>;
  for (const key of keys) {
    const [a, b] = [before.settings[key], after.settings[key]].map((v) => JSON.stringify(v));
    if (a !== b) out.push(`${key}: ${a ?? "not set"} → ${b ?? "removed"}`);
  }
  const longest = (v: Venue) => stayFor(v.settings, 99);
  if (longest(before) !== longest(after)) out.push("Existing bookings keep the length they were made with.");
  return out;
}
