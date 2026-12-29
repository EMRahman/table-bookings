import type { GuestBooking, StubMessage } from "../shared/types.ts";
import { formatDate, formatTime } from "../shared/time.ts";
import { formatMoney, refundHours } from "../shared/rules.ts";
import { calendarFile } from "../shared/ics.ts";
import { venue } from "../generated/venue.ts";
import { el } from "./dom.ts";

const { settings } = venue;

/** The reset time is part of the stay, so guests are told a slightly earlier end. */
export const guestEnd = (end: number) => end - settings.resetMinutes;
export const money = (minor: number) => formatMoney(minor, settings.currency);
export const people = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;
export const tableName = (unit: string) => (unit.includes("+") ? `Tables ${unit.split("+").join(" and ")}, joined` : `Table ${unit}`);

export function calendarButton(b: GuestBooking, link: string): HTMLElement {
  const file = calendarFile({
    id: b.id, title: `${settings.name}, table for ${b.party}`, description: `Reference ${b.ref}. ${tableName(b.unit)}.`,
    link, timezone: settings.timezone, date: b.date, start: b.start, end: guestEnd(b.end), now: Date.now(),
  });
  const url = URL.createObjectURL(new Blob([file], { type: "text/calendar" }));
  return el("a", { class: "button primary", href: url, download: `booking-${b.ref}.ics` }, "Add to calendar");
}

export function copyButton(link: string): HTMLElement {
  const button = el("button", { type: "button", class: "button" }, "Copy private link");
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(link);
      button.textContent = "Copied";
    } catch {
      // Some websites do not let an embedded page use the clipboard.
      button.replaceWith(el("input", { class: "copy", readonly: true, value: link, "aria-label": "Private link", onfocus: (e: Event) => (e.target as HTMLInputElement).select() }));
    }
  });
  return button;
}

export function depositLine(b: GuestBooking): string | null {
  const amount = money(b.depositMinor);
  switch (b.depositStatus) {
    case "paid": return `${amount} paid. It comes off your bill.`;
    case "used": return `${amount} taken off your bill.`;
    case "refunded": return `${amount} will be refunded.`;
    case "kept": return `${amount} kept, as the booking was missed or cancelled less than ${refundHours(settings)} hours before.`;
    default: return null;
  }
}

export function facts(b: Pick<GuestBooking, "date" | "start" | "end" | "party" | "unit">, extra: [string, string | null][] = []): HTMLElement {
  const rows: [string, string | null][] = [
    ["When", `${formatDate(b.date)}, ${formatTime(b.start)}`],
    ["Yours until", formatTime(guestEnd(b.end))],
    ["Party", people(b.party)],
    ["Where", tableName(b.unit)],
    ...extra,
  ];
  return el("dl", { class: "facts" }, ...rows.filter((r) => r[1]).flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]));
}

/** Demo only: the messages that would have been sent. */
export function stubMessages(messages: StubMessage[]): HTMLElement | null {
  if (!messages.length) return null;
  const to = { text: "Text to", email: "Email to", venue: "Alert to" };
  return el("section", { class: "stub" },
    el("h3", {}, "Messages this would send"),
    el("p", {}, "Sending is not connected in this demo. These are the messages it would send."),
    ...messages.map((m) => el("blockquote", {}, el("cite", {}, `${to[m.channel]} ${m.to}`), el("p", {}, m.body))));
}

export function confirmedView(b: GuestBooking, link: string | null, messages: StubMessage[]): HTMLElement {
  return el("section", { class: "confirmed" },
    el("h2", { tabindex: "-1" }, "Your table is booked"),
    el("p", { class: "ref" }, el("span", {}, "Reference"), el("strong", {}, b.ref)),
    facts(b, [["Deposit", depositLine(b)]]),
    link
      ? el("div", { class: "save" },
          el("p", {}, el("strong", {}, "Save this now. "), "We do not send a confirmation, so the calendar entry or the private link is your only way to view or cancel."),
          el("div", { class: "actions" }, calendarButton(b, link), copyButton(link), el("a", { class: "button", href: link, target: "_blank", rel: "noopener" }, "View booking")))
      : el("p", { class: "save" }, "This is a preview, so nothing was saved."),
    stubMessages(messages));
}
