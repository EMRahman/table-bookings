import type { DayAvailability, DaySummary, GuestBooking, SiteStatus, StubMessage, Unit, UnitState } from "../shared/types.ts";
import { addDays, formatDate, formatTime, daysBetween } from "../shared/time.ts";
import { arrivalsFull, depositFor, layoutOn, maxParty, refundHours, stayFor, tableStates, unitsOf, unitStates } from "../shared/rules.ts";
import { floorPlanSvg, STATE_WORDS } from "../shared/floorplan.ts";
import { venue } from "../generated/venue.ts";
import { $, api, ApiError, busy, el, fill } from "./dom.ts";
import { confirmedView, facts, money, people } from "./confirmed.ts";
import { askToShow, watchHeight, tellParentToScroll } from "./embedded.ts";
import { getToken, prepareTurnstile } from "./turnstile.ts";

const { settings } = venue;
const REFRESH_MS = 20_000;
const DAYS = 14;

interface Hold { id: string; secret: string; date: string; start: number; end: number; unit: string; party: number; expiresAt: number }

let site: SiteStatus;
let today = "";
let from: string | null = null;
let days: DaySummary[] = [];
let day: DayAvailability | null = null;
let party = 2;
let date: string | null = null;
let start: number | null = null;
let unit: string | null = null;
let held: Hold | null = null;
let view: "plan" | "list" = "plan";
let step: "choose" | "details" | "done" = "choose";
let countdown: ReturnType<typeof setInterval> | undefined;
let latest = 0;

const say = (message: string) => { $("live").textContent = message; };
const warn = (message: string) => { $("problem").textContent = message; };

async function loadDays(): Promise<void> {
  const ticket = ++latest;
  const data = await api<{ today: string; days: DaySummary[] }>(`/api/availability?days=${DAYS}&party=${party}${from ? `&from=${from}` : ""}`);
  if (ticket !== latest) return; // a newer request is on its way
  today = data.today;
  from ??= today;
  days = data.days;
  const open = (d: DaySummary) => d.starts.some((s) => s.fits);
  if (!days.some((d) => d.date === date)) {
    date = (days.find(open) ?? days.find((d) => d.starts.length))?.date ?? null;
    day = null;
  }
  pickStart();
  drawChoices();
  await loadDay();
}

function pickStart(): void {
  const starts = days.find((d) => d.date === date)?.starts ?? [];
  if (starts.some((s) => s.start === start && s.open)) return;
  start = (starts.find((s) => s.fits) ?? starts.find((s) => s.open))?.start ?? null;
  unit = null;
}

async function loadDay(): Promise<void> {
  if (!date) return drawRoom();
  const wanted = date;
  const mine = held && held.date === wanted ? `?mine=${held.id}` : "";
  const fresh = await api<DayAvailability>(`/api/availability/${wanted}${mine}`);
  if (date !== wanted) return;
  day = fresh;
  if (unit && currentStates()?.get(unit) !== "free") {
    unit = null;
    if (step === "choose") warn("The table you picked has just been taken. Please choose another.");
  }
  drawRoom();
}

function currentStates(): Map<string, UnitState> | null {
  const layout = date && layoutOn(venue, date);
  if (!layout || !day || start === null || day.date !== date) return null;
  if (arrivalsFull(settings, day, start, party)) return new Map(unitsOf(layout).map((u) => [u.id, "taken"]));
  return unitStates(settings, layout, day, start, party);
}

/* ---------- Party, date and time ---------- */

function drawChoices(): void {
  const layout = layoutOn(venue, date ?? today);
  const most = layout ? maxParty(layout) : 0;
  const isBig = party > most;
  fill($("party"),
    ...Array.from({ length: most }, (_, i) => i + 1).map((n) =>
      el("button", { type: "button", class: "chip", "data-key": `party-${n}`, "aria-pressed": String(n === party), "aria-label": people(n), onclick: () => { party = n; unit = null; warn(""); drawChoices(); void run(loadDays); } }, String(n))),
    el("button", { type: "button", class: "chip", "data-key": "party-more", "aria-pressed": String(isBig), onclick: () => { party = most + 1; unit = null; drawChoices(); drawRoom(); } }, `${most + 1}+`));
  $("big").textContent = isBig ? `For ${most + 1} or more, please ${settings.phone ? `phone us on ${settings.phone}` : "contact us"} and we will arrange the room.` : "";

  const canGoBack = !!from && from > today;
  const canGoOn = !!from && daysBetween(today, from) + DAYS <= settings.booking.daysAhead;
  const turn = (by: number) => { from = addDays(from!, by); if (from < today) from = today; date = null; start = null; void run(loadDays); };
  fill($("dates"),
    ...days.map((d) => {
      const open = d.starts.filter((s) => s.open);
      const full = open.length > 0 && !open.some((s) => s.fits);
      const taken = open.reduce((n, s) => n + s.seatsTaken, 0) / Math.max(1, open.reduce((n, s) => n + s.seats, 0));
      const deposit = depositFor(settings, d.date, party);
      const note = !d.starts.length ? "Closed" : !open.length ? "Too late" : full ? "Full" : deposit ? "Deposit" : "";
      return el("button", {
        type: "button", class: `day${full ? " is-full" : ""}`, "data-key": d.date, disabled: !open.length, "aria-pressed": String(d.date === date),
        "aria-label": `${formatDate(d.date)}${note ? `, ${note.toLowerCase()}` : ""}${open.length ? `, ${Math.round(taken * 100)}% of seats taken` : ""}`,
        onclick: () => { date = d.date; start = null; unit = null; warn(""); pickStart(); drawChoices(); void run(loadDay); },
      },
        el("span", { class: "weekday" }, formatDate(d.date, "short").split(" ")[0]!.replace(",", "")),
        el("span", { class: "number" }, String(Number(d.date.slice(8)))),
        el("span", { class: "meter", style: `--full:${open.length ? Math.round(taken * 100) : 0}%` }),
        el("span", { class: "day-note" }, note));
    }));
  fill($("pager"),
    el("button", { type: "button", class: "link", "data-key": "back", disabled: !canGoBack, onclick: () => turn(-DAYS) }, "Earlier"),
    el("span", {}, days.length ? `${formatDate(days[0]!.date, "short")} to ${formatDate(days.at(-1)!.date, "short")}` : ""),
    el("button", { type: "button", class: "link", "data-key": "on", disabled: !canGoOn, onclick: () => turn(DAYS) }, "Later"));

  const starts = days.find((d) => d.date === date)?.starts ?? [];
  const many = starts.length > 6;
  $("times").classList.toggle("many", many);
  fill($("times"), ...(starts.length ? starts.map((s) =>
    el("button", {
      type: "button", class: `time${s.open && !s.fits ? " is-full" : ""}`, "data-key": `t${s.start}`, disabled: !s.open, "aria-pressed": String(s.start === start),
      "aria-label": `${formatTime(s.start)}, ${s.seatsTaken} of ${s.seats} seats taken${s.open ? (s.fits ? "" : `, nothing for ${people(party)}`) : ", closed"}`,
      onclick: () => { start = s.start; unit = null; warn(""); drawChoices(); drawRoom(); },
    },
      el("strong", {}, formatTime(s.start)),
      many ? null : el("span", {}, !s.open ? "Booking closed" : s.fits ? `${s.seatsTaken} of ${s.seats} seats taken` : `Nothing for ${party}`)))
    : [el("p", { class: "quiet" }, days.length ? "We are closed on this day." : "Loading times…")]));

  const deposit = date && !isBig ? depositFor(settings, date, party) : null;
  fill($("deposit-note"), deposit && el("div", { class: "deposit" },
    el("strong", {}, `${deposit.rule}: ${money(deposit.perPersonMinor)} per person`),
    el("p", {}, site.depositsWork
      ? `${money(deposit.totalMinor)} for ${people(party)}, taken off your bill on the day. You get it back if you cancel at least ${refundHours(settings)} hours before. If you do not turn up, we keep it.`
      : `This date needs a deposit that we cannot take online yet. Please phone us${settings.phone ? ` on ${settings.phone}` : ""} to book.`)));
}

/* ---------- The room ---------- */

function choose(tableId: string): void {
  const layout = layoutOn(venue, date!)!;
  const states = currentStates()!;
  const options = unitsOf(layout).filter((u) => u.tables.includes(tableId) && states.get(u.id) === "free");
  if (!options.length) {
    const state = tableStates(layout, states)[tableId]!;
    warn(state === "walkin" ? `Table ${tableId} is kept for walk-ins, so it cannot be booked.` : state === "taken" ? `Table ${tableId} is taken at ${formatTime(start!)}.` : `Table ${tableId} is ${state === "small" ? "too small" : "too large"} for ${people(party)}.`);
    return;
  }
  // Tapping again moves on to the next way of joining this table.
  const now = options.findIndex((u) => u.id === unit);
  selectUnit(options[(now + 1) % options.length]!);
}

function selectUnit(u: Unit): void {
  unit = u.id;
  warn("");
  say(`${u.tables.length > 1 ? `Tables ${u.tables.join(" and ")} joined` : `Table ${u.id}`} selected`);
  drawRoom();
  askToShow($("continue"));
}

/** Tables this group can only have together say which table they go with: "+ 9 or 11". */
function joinNotes(states: Map<string, UnitState>, joined: Unit[], selected: Unit | null): Record<string, string> {
  const notes: Record<string, string> = {};
  for (const id of new Set(joined.flatMap((u) => u.tables))) {
    if (states.get(id) === "free") continue;
    const units = selected?.tables.includes(id) ? [selected] : joined.filter((u) => u.tables.length === 2 && u.tables.includes(id));
    const others = `+ ${units.flatMap((u) => u.tables.filter((t) => t !== id)).join(selected?.tables.includes(id) ? " + " : " or ")}`;
    notes[id] = units.length && others.length <= 10 ? others : "Joined";
  }
  return notes;
}

function drawRoom(): void {
  const layout = date && layoutOn(venue, date);
  const states = currentStates();
  const isBig = !!layout && party > maxParty(layout);
  $("room").hidden = !layout || isBig;
  if (!layout || isBig) return;
  $("room-title").textContent = start === null ? formatDate(date!) : `${formatDate(date!)}, ${formatTime(start)}`;
  $("view").textContent = view === "plan" ? "Show as a list instead" : "Back to the floor plan";
  $("view").hidden = !states;
  $("legend").hidden = view === "list";

  const units = unitsOf(layout);
  const selected = units.find((u) => u.id === unit) ?? null;
  const joined = states ? units.filter((u) => u.tables.length > 1 && states.get(u.id) === "free") : [];
  fill($("joins"), joined.length > 0 && view === "plan" && el("p", {}, `Tables we can join for ${people(party)}: `,
    ...joined.map((u) => el("button", { type: "button", class: "chip", "data-key": `j${u.id}`, "aria-pressed": String(u.id === unit), onclick: () => selectUnit(u) }, u.tables.join(" + ")))));
  if (!states) fill($("plan"), el("p", { class: "quiet" }, start === null ? "Choose a time to see the tables." : "Loading tables…"));
  else if (view === "plan") {
    const holder = el("div", { class: "plan-holder" });
    // Safe: the layout file is part of this site, and its text is escaped.
    holder.innerHTML = floorPlanSvg(layout, { states: tableStates(layout, states), selected: selected?.tables, joins: joined, notes: joinNotes(states, joined, selected), interactive: true });
    const pick = (e: Event) => {
      const join = (e.target as Element).closest("[data-join]")?.getAttribute("data-join");
      const pair = joined.find((u) => u.id === join);
      if (pair) return selectUnit(pair);
      const id = (e.target as Element).closest("[data-table]")?.getAttribute("data-table");
      if (id) choose(id);
    };
    holder.addEventListener("click", pick);
    holder.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(e); } });
    fill($("plan"), holder);
  } else {
    const row = (u: Unit) => {
      const state = states.get(u.id)!;
      return el("button", { type: "button", class: "row", "data-key": u.id, disabled: state !== "free", "aria-pressed": String(u.id === unit), onclick: () => selectUnit(u) },
        el("strong", {}, u.tables.length > 1 ? `Tables ${u.tables.join(" + ")}` : `Table ${u.id}`),
        el("span", {}, `Seats ${u.seats}${u.tables.length > 1 ? ", joined" : ""}`),
        el("span", { class: "state" }, STATE_WORDS[state]));
    };
    const free = units.filter((u) => states.get(u.id) === "free");
    const rest = units.filter((u) => states.get(u.id) !== "free" && u.tables.length === 1);
    fill($("plan"), el("div", { class: "rows" }, free.length ? null : el("p", { class: "quiet" }, "No table fits this group at this time."), ...free.map(row)),
      rest.length > 0 && el("details", {}, el("summary", {}, `${rest.length} tables not available`), el("div", { class: "rows" }, ...rest.map(row))));
  }

  const none = states && ![...states.values()].includes("free");
  const near = (days.find((d) => d.date === date)?.starts ?? []).filter((s) => s.fits && s.start !== start)
    .sort((a, b) => Math.abs(a.start - start!) - Math.abs(b.start - start!)).slice(0, 3).sort((a, b) => a.start - b.start);
  fill($("pick-info"),
    selected
      ? el("p", {}, el("strong", {}, selected.tables.length > 1 ? `Tables ${selected.tables.join(" + ")}, joined` : `Table ${selected.id}`),
          ` for ${people(party)}, ${formatTime(start!)} to ${formatTime(start! + stayFor(settings, party) - settings.resetMinutes)}`)
      : el("p", {}, none ? `Nothing is free for ${people(party)} at ${formatTime(start!)}.` : view === "plan" && joined.length && !units.some((u) => u.tables.length === 1 && states?.get(u.id) === "free") ? "Choose two tables to join. Tap the + between them." : "Choose a free table."),
    near.length > 0 && !selected && el("p", { class: "near" }, none ? "Try " : "Other times: ",
      ...near.map((s) => el("button", { type: "button", class: "chip", "data-key": `n${s.start}`, onclick: () => { start = s.start; unit = null; warn(""); drawChoices(); drawRoom(); } }, formatTime(s.start)))));
  const button = $("continue") as HTMLButtonElement;
  button.hidden = !selected || !site.bookingsOpen;
  const keeping = held && selected && held.unit === selected.id && held.start === start && held.date === date && held.party === party;
  button.textContent = keeping ? "Keep this table" : held ? "Swap to this table" : "Continue";
  $("keep").hidden = !held;
}

async function holdTable(): Promise<void> {
  if (!unit || start === null || !date) return;
  if (held && held.unit === unit && held.start === start && held.date === date && held.party === party && held.expiresAt > Date.now()) return showDetails();
  try {
    const turnstile = site.turnstileSiteKey ? await getToken() : undefined;
    const result = await api<Pick<Hold, "id" | "secret" | "start" | "end" | "expiresAt">>("/api/holds", {
      body: { date, start, unit, party, turnstile, replaces: held ? { id: held.id, secret: held.secret } : undefined },
    });
    held = { ...result, date, unit, party };
    showDetails();
  } catch (error) {
    if (error instanceof ApiError && ["taken", "busy", "closed", "past"].includes(error.code)) {
      unit = null;
      await loadDays();
    }
    throw error;
  }
}

/* ---------- Details, countdown and confirmation ---------- */

function show(next: typeof step): void {
  step = next;
  $("choose").hidden = next !== "choose";
  $("details").hidden = next !== "details";
  $("done").hidden = next !== "done";
  tellParentToScroll();
  if (!document.documentElement.classList.contains("embedded")) window.scrollTo({ top: 0 });
}

function showDetails(): void {
  const h = held!;
  const deposit = depositFor(settings, h.date, h.party);
  fill($("summary"), facts(h, [["Deposit", deposit && `${money(deposit.totalMinor)}, taken off your bill`]]));
  $("deposit-terms").textContent = deposit ? `You will pay ${money(deposit.totalMinor)} on the next page. We keep it if you do not turn up, or cancel less than ${refundHours(settings)} hours before.` : "";
  ($("confirm") as HTMLButtonElement).textContent = deposit ? `Pay ${money(deposit.totalMinor)} deposit` : "Confirm booking";
  $("form-problem").textContent = "";
  show("details");
  $("details-title").focus({ preventScroll: true });
  clearInterval(countdown);
  const tick = () => {
    const left = Math.max(0, Math.ceil((h.expiresAt - Date.now()) / 1000));
    $("countdown").textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    $("countdown").parentElement!.classList.toggle("is-short", left < 120);
    if (left === 120) say("Two minutes left to finish your booking.");
    if (left === 0) lost("Your 10 minutes ran out, so the table was released. Please choose again.");
  };
  countdown = setInterval(tick, 1000);
  tick();
}

function lost(message: string): void {
  clearInterval(countdown);
  held = null;
  unit = null;
  show("choose");
  void run(loadDays).then(() => warn(message));
}

async function submit(): Promise<void> {
  const h = held!;
  const typed = Object.fromEntries(new FormData($("form") as HTMLFormElement)) as Record<string, string>;
  const input = { ...typed, allergiesOk: typed.allergiesOk === "on" };
  const deposit = depositFor(settings, h.date, h.party);
  try {
    if (deposit && !site.preview) {
      const { url } = await api<{ url: string }>(`/api/bookings/${h.id}/checkout`, { body: input, secret: h.secret });
      clearInterval(countdown);
      // Payment pages refuse to run inside another website, so use the whole window.
      window.open(url, "_top");
      return;
    }
    const body = site.preview ? { ...input, date: h.date, start: h.start, unit: h.unit, party: h.party } : input;
    const { booking, messages } = await api<{ booking: GuestBooking; messages: StubMessage[] }>(`/api/bookings/${h.id}/confirm`, { body, secret: h.secret });
    clearInterval(countdown);
    held = null;
    fill($("done"), confirmedView(booking, site.preview ? null : `${location.origin}/booking#${h.id}.${h.secret}`, messages),
      el("button", { type: "button", class: "link", onclick: () => { unit = null; show("choose"); void run(loadDays); } }, "Book another table"));
    show("done");
    $("done").querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
  } catch (error) {
    if (error instanceof ApiError && error.code === "expired") return lost(error.message);
    if (error instanceof ApiError && ["name", "phone", "email", "allergies"].includes(error.code)) $(error.code).focus();
    throw error;
  }
}

async function run(work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    warn((error as Error).message);
  }
}

/** Asks for agreement only once there are allergies to agree to. */
function askAboutAllergies(): void {
  const none = !($("allergies") as HTMLTextAreaElement).value.trim();
  const tick = $("allergies-agree").querySelector("input")!;
  $("allergies-agree").hidden = none;
  tick.required = !none;
  if (none) tick.checked = false;
}

async function boot(): Promise<void> {
  watchHeight();
  $("allergies").addEventListener("input", askAboutAllergies);
  $("continue").addEventListener("click", () => void busy($("continue") as HTMLButtonElement, $("problem"), holdTable));
  $("keep").addEventListener("click", () => showDetails());
  $("change").addEventListener("click", () => {
    const h = held!;
    ({ date, start, unit, party } = h);
    show("choose");
    void run(loadDays);
  });
  $("form").addEventListener("submit", (e) => { e.preventDefault(); void busy($("confirm") as HTMLButtonElement, $("form-problem"), submit); });
  $("view").addEventListener("click", () => { view = view === "plan" ? "list" : "plan"; drawRoom(); $("room").scrollIntoView({ block: "start" }); });

  site = await api<SiteStatus>("/api/status");
  $("demo").hidden = !site.demo;
  if (!site.bookingsOpen) {
    $("shut").hidden = false;
    $("choose").hidden = true;
    return;
  }
  const splash = () => {
    // The opening picture is for people trying the demo. Real venues, and websites that
    // embed the form, go straight to booking.
    const on = site.demo && window.parent === window && location.hash !== "#book";
    if (on && !$("splash-picture").firstChild) $("splash-picture").append(el("img", { src: "/splash.svg", alt: "A guest books a table on a phone, and staff see it on the floor plan on a tablet.", width: 1200, height: 740 }));
    $("splash").hidden = !on;
    $("booking").hidden = on;
    window.scrollTo({ top: 0 });
  };
  window.addEventListener("hashchange", splash);
  splash();
  if (site.turnstileSiteKey) prepareTurnstile(site.turnstileSiteKey, $("turnstile"));
  await loadDays();
  const refresh = () => { if (document.visibilityState === "visible" && step === "choose" && date) void loadDay().catch(() => {}); };
  setInterval(refresh, REFRESH_MS);
  document.addEventListener("visibilitychange", refresh);
}

void run(boot);
