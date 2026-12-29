// The demo's opening picture: a guest booking on a phone while staff see it arrive on a
// tablet. Both screens are drawn from the venue's own floor plan, so it always matches.
// The people and the room are out of focus on purpose: the screens are the subject.
import type { DayAvailability, UnitState, Venue } from "./types.ts";
import { addDays, dayOf, formatDate, formatTime } from "./time.ts";
import { layoutNameOn, layoutOn, startsOn, stayFor, tableStates, unitStates, unitsOf } from "./rules.ts";
import { escapeXml, floorPlanSvg } from "./floorplan.ts";
import { madeUpBookings } from "./demo.ts";

const INK = "#20242a";
const SOFT = "#5b626b";

/** Mixes two hex colours. The image library cannot do this in CSS. */
export function mix(a: string, b: string, share: number): string {
  const part = (i: number) => Math.round(parseInt(a.slice(i, i + 2), 16) * share + parseInt(b.slice(i, i + 2), 16) * (1 - share)).toString(16).padStart(2, "0");
  return `#${part(1)}${part(3)}${part(5)}`;
}

/** A busy evening with a table still free for two, found the same way every time. */
function scene(venue: Venue, from: string) {
  for (let i = 0; i < 60; i++) {
    const date = addDays(from, i);
    const layout = layoutOn(venue, date);
    const starts = startsOn(venue.settings, date);
    if (!layout || !starts.length || (i < 30 && dayOf(date) !== "fri")) continue;
    const { start } = starts[Math.floor(starts.length / 2)]!;
    const bookings = madeUpBookings(venue, date);
    const day: DayAvailability = { date, starts: [], taken: {}, closed: [], arrivals: {} };
    for (const b of bookings) for (const t of b.unit.split("+")) (day.taken[t] ??= []).push([b.start, b.end]);
    const states = unitStates(venue.settings, layout, day, start, 2);
    const free = unitsOf(layout).filter((u) => states.get(u.id) === "free");
    const now = bookings.filter((b) => b.start <= start && b.end > start);
    if (free.length > 1 && now.length > 3) return { date, start, layout, states, unit: free.at(-1)!, now };
  }
  return null;
}

export const SPLASH_TITLE = "Book on your phone. See it on the floor.";
export const SPLASH_SUBTITLE = "Table bookings tailored to your business";

/** `words` adds the heading above the picture, for places without their own text. */
export function splashSvg(venue: Venue, onAccent: string, today: string, words = false): string {
  const { settings } = venue;
  const accent = settings.website.colour;
  const from = settings.layouts.find((l) => l.use === layoutNameOn(settings, today))!.from;
  const found = scene(venue, from);
  if (!found) return "";
  const { date, start, layout, states, unit, now } = found;
  const font = `${settings.website.font.replace(/["']/g, "")}, sans-serif`;
  const tint = (n: number) => mix(accent, "#ffffff", n);
  const deep = mix(accent, "#0d0e11", 0.22);
  const warm = mix(accent, "#2a1a12", 0.5);
  const day = formatDate(date);
  const until = (party: number) => formatTime(start + stayFor(settings, party) - settings.resetMinutes);

  /** The plan as a picture inside the picture, with table numbers only. */
  const plan = (x: number, y: number, w: number, h: number, states: Record<string, UnitState>) =>
    floorPlanSvg(layout, { states, selected: unit.tables, notes: Object.fromEntries(layout.tables.map((t) => [t.id, ""])) })
      .replace(/^<svg [^>]*?viewBox=("[^"]+")[^>]*>/, `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox=$1>`)
      .replace(/class="name"/g, 'class="name" dy="12"');
  const text = (x: number, y: number, size: number, value: string, more = "") => `<text x="${x}" y="${y}" font-size="${size}" ${more}>${escapeXml(value)}</text>`;
  const bold = 'font-weight="700"';
  const soft = `fill="${SOFT}"`;
  const middle = 'text-anchor="middle"';

  const phone = `<g transform="translate(168 174)">
    <rect x="-14" y="-12" width="268" height="532" rx="50" fill="#000" opacity=".75" filter="url(#shadow)"/>
    <rect x="-13" y="96" width="4" height="46" rx="2" fill="#54575e"/><rect x="-13" y="154" width="4" height="46" rx="2" fill="#54575e"/><rect x="249" y="128" width="4" height="68" rx="2" fill="#54575e"/>
    <rect x="-10" y="-10" width="260" height="526" rx="46" fill="url(#metal)"/><rect x="-7.5" y="-7.5" width="255" height="521" rx="43.5" fill="#08090a"/>
    <rect width="240" height="506" rx="36" fill="#fff"/><rect x="80" y="10" width="80" height="22" rx="11" fill="#08090a"/>
    ${text(18, 62, 18, settings.name, bold)}${text(18, 81, 12.5, `${day}, ${formatTime(start)}`, soft)}
    ${[1, 2, 3, 4, 5].map((n, i) => `<rect x="${18 + i * 41.5}" y="93" width="37" height="27" rx="5" fill="${n === 2 ? accent : "#fff"}" stroke="${n === 2 ? accent : "#d5d9de"}"/>${text(36.5 + i * 41.5, 111, 12.5, n === 5 ? "5+" : String(n), `${middle} fill="${n === 2 ? onAccent : INK}"`)}`).join("")}
    ${plan(18, 128, 204, 304, tableStates(layout, states))}
    <line x1="0" y1="440" x2="240" y2="440" stroke="#e4e7ea"/>
    ${text(18, 463, 14, `Table ${unit.id}`, bold)}${text(18, 480, 11.5, `${formatTime(start)} to ${until(2)}`, soft)}
    <rect x="122" y="449" width="100" height="37" rx="7" fill="${accent}"/>${text(172, 472.5, 14, "Continue", `${bold} fill="${onAccent}" ${middle}`)}
    <rect x="85" y="495" width="70" height="4" rx="2" fill="${INK}"/>
  </g>`;

  const taken: Record<string, UnitState> = {};
  for (const t of layout.tables) taken[t.id] = now.some((n) => n.unit.split("+").includes(t.id)) ? "taken" : "free";
  const list = [
    { unit: unit.id, name: "New booking", party: 2, state: "Just now" },
    ...now.slice(0, 6).map((b, i) => ({ unit: b.unit, name: b.name, party: b.party, state: i % 3 === 1 ? "Expected" : "Seated" })),
  ];
  const tablet = `<g transform="translate(424 300) scale(.91)">
    <rect x="-20" y="-14" width="764" height="482" rx="40" fill="#000" opacity=".75" filter="url(#shadow)"/>
    <rect x="-21" y="-21" width="762" height="478" rx="35" fill="url(#metal)"/><rect x="-18.5" y="-18.5" width="757" height="473" rx="32.5" fill="#08090a"/>
    <rect width="720" height="436" rx="15" fill="#fff"/>
    ${text(86, 40, 22, day, bold)}${text(86, 61, 13, `${now.length + 1} tables at ${formatTime(start)}, ${now.reduce((n, b) => n + b.party, 2)} guests`, soft)}
    ${list.map((b, i) => {
      const fresh = i === 0;
      const y = 76 + i * 49;
      return `<g transform="translate(74 ${y})">${fresh ? `<rect width="352" height="45" rx="7" fill="${tint(0.12)}"/>` : `<line x1="12" y1="47" x2="340" y2="47" stroke="#e4e7ea"/>`}
      <rect x="12" y="8" width="${b.unit.length > 3 ? 58 : 44}" height="29" rx="5" fill="${b.state === "Expected" ? "#fff" : fresh ? accent : INK}" stroke="${fresh ? accent : INK}" stroke-width="1.5"/>
      ${text(b.unit.length > 3 ? 41 : 34, 28, 14, b.unit, `${bold} ${middle} fill="${b.state === "Expected" ? INK : fresh ? onAccent : "#fff"}"`)}
      ${text(82, 20, 14.5, b.name, bold)}${text(82, 36, 12, `${b.party} ${b.party === 1 ? "guest" : "guests"}, until ${until(b.party)}`, soft)}
      ${text(340, 28, 12.5, b.state, `text-anchor="end" ${fresh ? `${bold} fill="${mix(accent, "#000000", 0.85)}"` : soft}`)}</g>`;
    }).join("")}
    <line x1="444" y1="0" x2="444" y2="436" stroke="#e4e7ea"/>
    ${plan(456, 14, 252, 408, taken)}
  </g>`;

  // The room behind, thrown out of focus: a few tables, a guest on the left, staff on the right.
  const SKIN = ["#e3b190", "#8d5a3a", "#c98f68", "#f0c7a8", "#6f4429", "#b67a52"];
  const HAIR = ["#2b1c15", "#6b3f26", "#15110f", "#a8763a", "#3d2a20", "#8f8a85"];
  const CLOTHES = ["#5b4a48", "#8a5a4a", "#a08c78", "#4c4a50", "#6d4a44"];
  const diner = (x: number, y: number, size: number, i: number) => `<g transform="translate(${x} ${y}) scale(${size})">
    <path d="M-44 96 Q-46 38 -16 30 L16 30 Q46 38 44 96 Z" fill="${CLOTHES[i % 5]}"/><rect x="-8" y="16" width="16" height="20" fill="${SKIN[i % 6]}"/>
    <ellipse cy="0" rx="${i % 2 ? 23 : 25}" ry="${i % 2 ? 29 : 27}" cx="0" fill="${HAIR[(i * 5 + 1) % 6]}"/>${i % 3 === 1 ? `<path d="M-24 0 L-25 34 L25 34 L24 0 Z" fill="${HAIR[(i * 5 + 1) % 6]}"/>` : ""}
    <ellipse cy="5" cx="${i % 2 ? 4 : -4}" rx="17" ry="21" fill="${SKIN[i % 6]}"/></g>`;
  const table = (x: number, y: number, size: number, guests: [offset: number, look: number][]) =>
    guests.map(([dx, look]) => diner(x + dx * size, y, size, look)).join("") +
    `<g transform="translate(${x} ${y + 76 * size}) scale(${size})"><path d="M-96 0 H96 L106 74 H-106 Z" fill="#cdbfae"/><circle cy="-12" r="80" fill="url(#light)"/><ellipse cy="-12" rx="6" ry="12" fill="#ffe9bd"/></g>`;
  const lamp = (x: number, y: number) => `<circle cx="${x}" cy="${y}" r="130" fill="url(#light)"/><ellipse cx="${x}" cy="${y}" rx="24" ry="9" fill="#ffe2a6"/>`;
  const room = `<rect y="-160" width="1200" height="920" fill="${deep}"/><rect width="1200" height="740" fill="url(#wall)"/>
    <g filter="url(#back)">${lamp(400, 52)}${lamp(640, 52)}${lamp(880, 52)}${table(500, 190, 0.9, [[-88, 0], [88, 1]])}${table(770, 190, 0.9, [[-88, 4], [88, 3]])}</g>
    <rect width="1200" height="740" fill="${deep}" opacity=".38"/>
    <g filter="url(#far)"><g transform="translate(-44 78)">
      <path d="M-40 675 Q-30 330 72 282 Q112 262 128 236 L196 236 Q214 266 262 284 Q360 330 366 675 Z" fill="#c08a3f"/>
      <path d="M92 178 Q84 92 164 86 Q244 92 236 178 Q234 236 208 262 L120 262 Q94 236 92 178 Z" fill="#33231b"/>
      <path d="M118 158 Q120 246 166 252 Q214 246 214 158 Q190 130 160 132 Q130 136 118 158 Z" fill="#a9714b"/></g>
    <g transform="translate(204 66) scale(.9)">
      <path d="M690 675 Q690 252 806 208 Q850 192 864 168 L936 168 Q950 192 994 208 Q1112 252 1112 675 Z" fill="#f0ebe2"/>
      <path d="M792 675 L800 250 Q900 300 1000 250 L1010 675 Z" fill="#17181c"/>
      <path d="M834 98 Q828 20 900 14 Q974 20 966 98 Q964 156 934 176 Q900 192 866 176 Q836 156 834 98 Z" fill="#dfae90"/>
      <path d="M828 100 Q818 8 902 4 Q984 8 972 100 Q960 62 930 54 Q880 64 850 58 Q834 72 828 100 Z" fill="#6b3f26"/></g></g>
    <rect width="1200" height="742" fill="url(#shade)"/>`;

  const css = `.name{fill:${INK}}.room{fill:#f6f7f8;stroke:#c3c8ce;stroke-width:4}.feature rect{fill:#dcdfe3}.feature.window rect{fill:#cfe3ee}.feature.wall rect{fill:#c3c8ce}.feature.door rect{fill:#fff}.feature.zone rect{fill:#e6ede4}.pillar ellipse{fill:#d5d9de}
.place{fill:${SOFT};font-size:18px;text-anchor:middle}.join{stroke:#c3c8ce;stroke-width:6}.chair{fill:#d5d9de}.top{fill:#fff;stroke:#a4abb3;stroke-width:3}
.is-free .top{stroke:${accent};stroke-width:4}.is-free .chair{fill:${tint(0.4)}}.is-taken .top{fill:#dfe2e6;stroke:#dfe2e6}.is-taken .name{fill:#6d747d}.hatch{fill:none}.hatch-line{stroke:none}
.is-small .top,.is-large .top,.is-walkin .top{stroke-dasharray:8 6}.is-selected .top{fill:${accent};stroke:${accent}}.is-selected .chair{fill:${accent}}.halo{fill:${tint(0.3)}}
.name{font-size:32px;font-weight:700;text-anchor:middle}.is-selected .name{fill:${onAccent}}`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${words ? "0 -150 1200 890" : "0 0 1200 740"}" font-family="${escapeXml(font)}" fill="${INK}" role="img">
<title>A guest books table ${escapeXml(unit.id)} on a phone, and it appears on the floor plan on the staff tablet</title><style>${css}</style>
<defs>
<linearGradient id="metal" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b8f97"/><stop offset=".3" stop-color="#45484e"/><stop offset=".7" stop-color="#5f636a"/><stop offset="1" stop-color="#2b2d31"/></linearGradient>
<linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset=".3" stop-color="${deep}" stop-opacity=".1"/><stop offset="1" stop-color="${deep}"/></linearGradient>
<radialGradient id="light"><stop offset="0" stop-color="#ffc163" stop-opacity=".6"/><stop offset=".4" stop-color="#ffb04a" stop-opacity=".2"/><stop offset="1" stop-color="#ffb04a" stop-opacity="0"/></radialGradient>
<linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${deep}"/><stop offset=".16" stop-color="${warm}"/></linearGradient>
<linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${deep}"/><stop offset="1" stop-color="${deep}" stop-opacity="0"/></linearGradient>
<filter id="back" x="-5%" y="-10%" width="110%" height="120%"><feGaussianBlur stdDeviation="9"/></filter>
<filter id="far" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="8"/></filter>
<filter id="shadow" x="-30%" y="-30%" width="160%" height="170%"><feOffset dy="20"/><feGaussianBlur stdDeviation="20"/></filter>
</defs>
${room}<rect y="-1" width="1200" height="64" fill="url(#fade)"/><rect y="-160" width="1200" height="160" fill="${deep}"/>${words ? `${text(600, -78, 44, SPLASH_TITLE, `${bold} ${middle} fill="#fff"`)}${text(600, -34, 24, SPLASH_SUBTITLE, `${middle} fill="#e6d9c8"`)}` : ""}${tablet}${phone}
</svg>`;
}
