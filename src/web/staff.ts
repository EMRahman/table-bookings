import type { SiteStatus, StaffBooking } from "../shared/types.ts";
import { addDays, BLOCK, formatDate, formatTime, venueNow } from "../shared/time.ts";
import { formatMoney, layoutOn, overlaps, startsOn, stayFor, unitsOf } from "../shared/rules.ts";
import { floorPlanSvg } from "../shared/floorplan.ts";
import { venue } from "../generated/venue.ts";
import { $, api, busy, el, fill } from "./dom.ts";

const { settings } = venue;
type Mode = "add" | "block" | "close" | "move" | "edit";

let date = "";
let today = "";
let bookings: StaffBooking[] = [];
let at = 0;
let mode: Mode = "add";
let unit = "";
let moving: StaffBooking | null = null;
let editing: StaffBooking | null = null;
let atChosen = false;

const STATUS: Record<string, string> = { held: "Booking now", confirmed: "Expected", seated: "Seated", completed: "Left", no_show: "No-show", cancelled: "Cancelled", blocked: "Blocked" };
const live = (b: StaffBooking) => ["held", "confirmed", "seated", "blocked"].includes(b.status);
const money = (minor: number) => formatMoney(minor, settings.currency);
const nowMin = () => venueNow(settings.timezone, Date.now());

function deposit(b: StaffBooking): string | null {
  const amount = money(b.depositMinor);
  return { none: null, due: `${amount} deposit not paid yet`, paid: `${amount} prepaid: take off the bill`, used: `${amount} taken off the bill`, kept: `${amount} deposit kept`, refunded: `${amount} refunded` }[b.depositStatus];
}

async function load(): Promise<void> {
  const data = await api<{ today: string; date: string; status: SiteStatus; bookings: StaffBooking[] }>(`/api/staff/day${date ? `/${date}` : ""}`);
  today = data.today;
  date = data.date;
  bookings = data.bookings;
  $("demo").hidden = !data.status.demo;
  if (!atChosen) pickTime();
  draw();
}

function times(): number[] {
  const starts = startsOn(settings, date).map((s) => s.start);
  const first = Math.min(...starts, ...bookings.filter((b) => b.unit !== "*").map((b) => b.start), 12 * 60);
  const last = Math.max(...starts, 22 * 60) + stayFor(settings, 1);
  return Array.from({ length: Math.floor((last - first) / BLOCK) + 1 }, (_, i) => first + i * BLOCK);
}

function pickTime(): void {
  const local = nowMin();
  const min = local.date === date ? local.min : local.date > date ? local.min + 1440 : -1;
  const now = Math.floor(min / BLOCK) * BLOCK;
  const starts = startsOn(settings, date).map((s) => s.start);
  at = date === today && now >= (starts[0] ?? 0) ? now : (starts[0] ?? 12 * 60);
}

const act = (path: string, body: unknown) => async () => { await api(path, { body }); await load(); };

function action(label: string, work: () => Promise<void>, sure = false): HTMLElement {
  const button = el("button", { type: "button", class: "small" }, label) as HTMLButtonElement;
  let armed = !sure;
  button.addEventListener("click", () => {
    if (!armed) {
      armed = true;
      button.textContent = `${label}: tap again`;
      button.classList.add("danger");
      setTimeout(() => { armed = false; button.textContent = label; button.classList.remove("danger"); }, 4000);
      return;
    }
    void busy(button, $("problem"), work);
  });
  return button;
}

function card(b: StaffBooking, showDate = false): HTMLElement {
  const status = (to: string) => act(`/api/staff/bookings/${encodeURIComponent(b.id)}/status`, { status: to });
  const actions: HTMLElement[] = [];
  const finished = ["completed", "no_show", "cancelled"].includes(b.status);
  if (b.status === "confirmed") actions.push(action("Seat", status("seated")), action("No-show", status("no_show")));
  if (b.status === "seated") actions.push(action("Left", status("completed")), action("Not seated", status("confirmed")));
  if (b.status === "confirmed" || b.status === "seated") actions.push(action("Move", async () => startMove(b)));
  if (b.status === "confirmed") actions.push(action("Cancel", status("cancelled"), true));
  if (["completed", "no_show", "cancelled"].includes(b.status) && b.depositStatus !== "refunded" && b.date >= today) actions.push(action("Bring back", status(b.status === "completed" ? "seated" : "confirmed")));
  if (finished || ["confirmed", "seated"].includes(b.status)) {
    actions.push(action("Edit details", async () => startEdit(b)));
    if (finished || b.date < today) actions.push(action("Erase details", async () => { await api(`/api/staff/bookings/${encodeURIComponent(b.id)}/erase`, { body: {} }); fill($("found")); await load(); }, true));
  }
  if (b.erased) actions.length = 0;
  if (b.status === "blocked") actions.push(action("Remove", status("cancelled"), true));
  const paid = deposit(b);
  return el("li", { class: `card is-${b.status}${b.needsTable ? " needs-table" : ""}` },
    el("div", { class: "card-main" },
      el("strong", { class: "card-table" }, b.unit === "*" ? "All" : b.unit),
      el("div", { class: "card-who" },
        el("strong", {}, b.status === "blocked" ? (b.name ?? (b.unit === "*" ? "Closed" : "Blocked")) : (b.name ?? (b.status === "held" ? "Someone is booking" : "Details erased"))),
        el("span", {}, [showDate && formatDate(b.date, "short"), `${formatTime(b.start)}–${formatTime(b.end)}`, b.party > 0 && `${b.party} ${b.party === 1 ? "guest" : "guests"}`, b.status !== "blocked" && !b.erased && b.ref].filter(Boolean).join(" · "))),
      el("span", { class: "badge" }, b.needsTable ? "Needs a table" : STATUS[b.status] ?? b.status)),
    (b.phone || b.email) && el("p", { class: "contact" }, b.phone?.startsWith("+") ? el("a", { href: `tel:${b.phone}` }, b.phone) : b.phone, b.phone && b.email && " · ", b.email),
    b.allergies && el("p", { class: "allergy" }, `Allergies: ${b.allergies}`),
    b.notes && el("p", { class: "note-text" }, b.notes),
    paid && el("p", { class: `paid is-${b.depositStatus}` }, paid),
    actions.length > 0 && el("div", { class: "card-actions" }, ...actions));
}

function draw(): void {
  ($("date") as HTMLInputElement).value = date;
  $("day-title").textContent = `${date === today ? "Today, " : ""}${formatDate(date)}`;
  const expected = bookings.filter((b) => ["confirmed", "seated"].includes(b.status));
  const prepaid = expected.filter((b) => b.depositStatus === "paid").reduce((n, b) => n + b.depositMinor, 0);
  $("totals").textContent = `${expected.length} bookings, ${expected.reduce((n, b) => n + b.party, 0)} guests${prepaid ? `, ${money(prepaid)} prepaid` : ""}`;

  const current = bookings.filter(live);
  const groups = Map.groupBy([...current].sort((a, b) => a.start - b.start), (b) => b.start);
  const over = bookings.filter((b) => !live(b));
  fill($("list"),
    ...(current.length ? [...groups].map(([start, list]) => el("section", {}, el("h3", {}, formatTime(start)), el("ul", {}, ...list.map((b) => card(b))))) : [el("p", { class: "quiet" }, startsOn(settings, date).length ? "No bookings yet." : "Closed on this day.")]),
    over.length > 0 && el("details", { class: "over" }, el("summary", {}, `${over.length} left, cancelled or missed`), el("ul", {}, ...over.map((b) => card(b)))));
  drawPlan();
  drawForm();
}

function drawPlan(): void {
  const layout = layoutOn(venue, date);
  if (!layout) return fill($("plan"), el("p", { class: "quiet" }, "No floor plan covers this date."));
  const list = times();
  if (!list.includes(at)) at = list.reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a));
  fill($("at"), ...list.map((t) => el("option", { value: t, selected: t === at }, formatTime(t))));
  const states: Record<string, "free" | "taken"> = {};
  const notes: Record<string, string> = {};
  const seated: string[] = [];
  for (const t of layout.tables) {
    const b = bookings.find((x) => live(x) && (x.unit === "*" || x.unit.split("+").includes(t.id)) && overlaps([x.start, x.end], at, at + BLOCK));
    states[t.id] = b ? "taken" : "free";
    if (b?.status === "seated") seated.push(t.id);
    const next = bookings.filter((x) => live(x) && x.start > at && (x.unit === "*" || x.unit.split("+").includes(t.id))).sort((x, y) => x.start - y.start)[0];
    notes[t.id] = b ? (b.status === "blocked" ? "Blocked" : b.status === "seated" ? `To ${formatTime(b.end)}` : `Due ${formatTime(b.start)}`) : next ? `Till ${formatTime(next.start)}` : "Free";
  }
  const holder = el("div", { class: "plan-holder" });
  holder.innerHTML = floorPlanSvg(layout, { states, notes, selected: unit ? unit.split("+") : [], interactive: true });
  for (const id of seated) holder.querySelector(`[data-table="${CSS.escape(id)}"]`)?.classList.add("is-seated");
  const pick = (e: Event) => {
    const id = (e.target as Element).closest("[data-table]")?.getAttribute("data-table");
    if (!id) return;
    const options = unitsOf(layout).filter((u) => u.tables.includes(id));
    unit = options[(options.findIndex((u) => u.id === unit) + 1) % options.length]!.id;
    if (mode === "close") mode = "block";
    draw();
  };
  holder.addEventListener("click", pick);
  holder.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(e); } });
  fill($("plan"), holder);
  drawChosen();
}

/** The bookings on the table that was tapped, beside the plan, so nobody has to scroll. */
function drawChosen(): void {
  if (!unit || mode === "move") return fill($("chosen"));
  const tables = unit.split("+");
  const list = bookings.filter((b) => live(b) && (b.unit === "*" || b.unit.split("+").some((t) => tables.includes(t)))).sort((a, b) => a.start - b.start);
  fill($("chosen"),
    el("h2", {}, `Table ${tables.join(" + ")}`),
    list.length ? el("ul", {}, ...list.map((b) => card(b))) : el("p", { class: "quiet" }, "No bookings on this day."));
}

const field = (label: string, input: HTMLElement) => el("label", {}, el("span", {}, label), input);

function timeSelect(name: string, chosen: number, extra = 0): HTMLElement {
  const list = times();
  const last = list.at(-1)!;
  for (let t = last + BLOCK; t <= last + extra; t += BLOCK) list.push(t);
  return el("select", { name, "data-key": name }, ...list.map((t) => el("option", { value: t, selected: t === chosen }, formatTime(t))));
}

let drawnForm = "";

function drawForm(force = false): void {
  // Leave the form alone on a refresh, so nobody loses what they are typing.
  const key = JSON.stringify([mode, date, at, unit, moving?.id, editing?.id]);
  if (!force && key === drawnForm) return;
  const typed = Object.fromEntries([...$("panel").querySelectorAll<HTMLInputElement>("input[name], select[name='party']")].map((i) => [i.name, i.value]));
  drawnForm = key;
  for (const b of $("modes").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
  $("modes").hidden = mode === "move" || mode === "edit";
  const layout = layoutOn(venue, date);
  if (!layout) return fill($("panel"));
  const units = unitsOf(layout);
  // Made afresh each time: one element cannot sit in two forms.
  const table = () => el("select", { name: "unit", "data-key": "unit", required: true, onchange: (e: Event) => { unit = (e.target as HTMLSelectElement).value; drawPlan(); drawnForm = JSON.stringify([mode, date, at, unit, moving?.id, editing?.id]); } },
    el("option", { value: "" }, "Choose, or tap the plan"),
    ...units.map((u) => el("option", { value: u.id, selected: u.id === unit }, `${u.tables.join(" + ")} (seats ${u.seats})`)));
  const text = (name: string, attrs = {}) => el("input", { name, value: typed[name] ?? "", "data-key": name, ...attrs });
  const problem = el("p", { class: "problem", role: "alert" });
  const save = el("button", { class: "button primary" }, { add: "Add", block: "Block table", close: "Close the venue", move: "Move booking", edit: "Save details" }[mode]) as HTMLButtonElement;
  const longest = Math.max(...settings.stay.map((s) => s.minutes));
  const allergies = (was = "") => [
    field("Allergies", text("allergies", { maxlength: 300, value: typed.allergies ?? was })),
    el("label", { class: "tick" }, el("input", { type: "checkbox", name: "allergiesOk" }), el("span", {}, "The guest agreed to us noting their allergies")),
  ];
  const fields: Record<Mode, () => HTMLElement[]> = {
    add: () => [
      field("Time", timeSelect("start", at)), field("Guests", text("party", { type: "number", min: 1, max: 200, value: typed.party || 2, required: true })), field("Table", table()),
      field("Stay", el("select", { name: "minutes" }, el("option", { value: "" }, "Usual length"), ...Array.from({ length: longest / BLOCK }, (_, i) => (i + 1) * BLOCK).map((m) => el("option", { value: m }, `${Math.floor(m / 60) ? `${Math.floor(m / 60)} h ` : ""}${m % 60 ? `${m % 60} min` : ""}`)))),
      field("Name", text("name", { placeholder: "Walk-in", maxlength: 80 })), field("Phone", text("phone", { type: "tel" })), field("Notes", text("notes", { maxlength: 500 })), ...allergies(),
      el("label", { class: "tick" }, el("input", { type: "checkbox", name: "seated", checked: date === today }), el("span", {}, "They are here now")),
    ],
    block: () => [field("Table", table()), field("From", timeSelect("start", at)), field("Until", timeSelect("end", at + stayFor(settings, 2), longest)), field("Reason", text("reason", { placeholder: "Broken leg", maxlength: 80 }))],
    close: () => [field("From", timeSelect("start", at)), field("Until", timeSelect("end", times().at(-1)!, longest)), field("Reason", text("reason", { placeholder: "Private party", maxlength: 80 }))],
    move: () => [field("Date", el("input", { type: "date", name: "date", value: date, min: today, required: true })), field("Time", timeSelect("start", moving?.start ?? at)), field("Table", table())],
    edit: () => [
      field("Name", text("name", { maxlength: 80, required: true, value: typed.name ?? editing?.name ?? "" })), field("Phone", text("phone", { type: "tel", value: typed.phone ?? editing?.phone ?? "" })),
      field("Email", text("email", { type: "email", maxlength: 200, value: typed.email ?? editing?.email ?? "" })), field("Notes", text("notes", { maxlength: 500, value: typed.notes ?? editing?.notes ?? "" })),
      ...allergies(editing?.allergies ?? ""),
    ],
  };
  const form = el("form", {},
    mode === "move" && moving && el("p", {}, `Moving ${moving.name ?? moving.ref}, ${moving.party} guests, from table ${moving.unit} at ${formatTime(moving.start)}.`),
    mode === "edit" && editing && el("p", {}, $("demo").hidden ? `Correcting the details for ${editing.ref}, ${formatDate(editing.date, "short")} at ${formatTime(editing.start)}.` : "Anyone can open this demo, so changes to details are not saved here."),
    mode === "close" && el("p", {}, "Stops new bookings. Anyone already booked stays booked until you move or cancel them."),
    ...fields[mode](), problem,
    el("div", { class: "actions" }, save, mode === "move" && el("button", { type: "button", class: "button", onclick: () => { moving = null; mode = "add"; unit = ""; draw(); } }, "Stop moving"),
      mode === "edit" && el("button", { type: "button", class: "button", onclick: () => { stopEditing(); draw(); } }, "Stop editing")));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void busy(save, problem, async () => {
      const f = Object.fromEntries(new FormData(form as HTMLFormElement)) as Record<string, string>;
      const start = Number(f.start);
      let done = "";
      if (mode === "add") {
        await api("/api/staff/bookings", { body: { date, start, party: Number(f.party), unit: f.unit, minutes: f.minutes ? Number(f.minutes) : null, name: f.name, phone: f.phone, notes: f.notes, allergies: f.allergies, allergiesOk: f.allergiesOk === "on", seated: f.seated === "on" } });
        done = `Added at ${formatTime(start)}, table ${f.unit}.`;
      } else if (mode === "edit") {
        await api(`/api/staff/bookings/${encodeURIComponent(editing!.id)}/details`, { body: { name: f.name, phone: f.phone, email: f.email, notes: f.notes, allergies: f.allergies, allergiesOk: f.allergiesOk === "on" } });
        done = `Saved the details for ${editing!.ref}.`;
        fill($("found"));
        stopEditing();
      } else if (mode === "move") {
        await api(`/api/staff/bookings/${encodeURIComponent(moving!.id)}/move`, { body: { date: f.date, start, unit: f.unit } });
        done = `Moved to table ${f.unit} at ${formatTime(start)}.`;
        date = f.date!;
        moving = null;
        mode = "add";
      } else {
        const { standing } = await api<{ standing: { ref: string; start: number }[] }>("/api/staff/blocks", { body: { date, start, end: Number(f.end), unit: mode === "close" ? "*" : f.unit, reason: f.reason } });
        done = mode === "block" ? `Table ${f.unit} is blocked.` : standing.length ? `Closed. ${standing.length} bookings are still in place and need a call: ${standing.map((s) => `${s.ref} at ${formatTime(s.start)}`).join(", ")}.` : "Closed. No bookings were affected.";
      }
      unit = "";
      $("panel").replaceChildren();
      drawnForm = "";
      await load();
      $("result").textContent = done;
    });
  });
  fill($("panel"), form);
}

function startEdit(b: StaffBooking): void {
  $("panel").replaceChildren(); // so nothing typed for someone else is carried over
  moving = null;
  editing = b;
  mode = "edit";
  drawForm(true);
  $("panel").scrollIntoView({ block: "nearest" });
}

function stopEditing(): void {
  $("panel").replaceChildren();
  editing = null;
  mode = "add";
}

function startMove(b: StaffBooking): void {
  editing = null;
  moving = b;
  mode = "move";
  unit = "";
  if (date !== b.date) { date = b.date; atChosen = true; at = b.start; void go(); return; }
  at = b.start;
  atChosen = true;
  draw();
  $("panel").scrollIntoView({ block: "nearest" });
}

async function go(): Promise<void> {
  try {
    $("problem").textContent = "";
    await load();
  } catch (error) {
    $("problem").textContent = (error as Error).message;
  }
}

function changeDate(to: string): void {
  if (!to) return;
  date = to;
  atChosen = false;
  if (mode !== "move") unit = "";
  $("result").textContent = "";
  void go();
}

$("before").addEventListener("click", () => changeDate(addDays(date, -1)));
$("after").addEventListener("click", () => changeDate(addDays(date, 1)));
$("today").addEventListener("click", () => changeDate(today));
$("date").addEventListener("change", (e) => changeDate((e.target as HTMLInputElement).value));
$("print").addEventListener("click", () => window.print());
$("at").addEventListener("change", (e) => { at = Number((e.target as HTMLSelectElement).value); atChosen = true; draw(); });
for (const b of $("modes").querySelectorAll("button")) b.addEventListener("click", () => { mode = b.dataset.mode as Mode; draw(); });
$("search").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = new FormData(e.target as HTMLFormElement).get("q") as string;
  void busy($("find") as HTMLButtonElement, $("problem"), async () => {
    if (q.trim().length < 2) return fill($("found"));
    const { bookings: found } = await api<{ bookings: StaffBooking[] }>("/api/staff/search", { body: { q } });
    fill($("found"), el("div", { class: "found" },
      el("p", {}, el("strong", {}, found.length ? `${found.length} found` : "Nothing found"), " ", el("button", { type: "button", class: "link", onclick: () => fill($("found")) }, "Close")),
      el("ul", {}, ...found.map((b) => card(b, true)))));
  });
});
void go();
setInterval(() => { if (document.visibilityState === "visible" && date) void load().catch(() => {}); }, 20_000);
