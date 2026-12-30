import type { GuestBooking, SiteStatus, StubMessage } from "../shared/types.ts";
import { refundHours } from "../shared/rules.ts";
import { venue } from "../generated/venue.ts";
import { $, api, busy, el, fill } from "./dom.ts";
import { calendarButton, confirmedView, copyButton, depositLine, facts, money, stubMessages } from "./confirmed.ts";

const { settings } = venue;
const HEADINGS: Record<string, string> = {
  confirmed: "Your booking", seated: "Enjoy your visit", completed: "Thank you for visiting", cancelled: "Booking cancelled",
  no_show: "This booking was missed", held: "Not booked yet", expired: "This booking was not finished",
};

async function boot(): Promise<void> {
  const paid = sessionStorage.getItem("just-paid");
  sessionStorage.removeItem("just-paid");
  const [id, secret] = location.hash.slice(1).split(".");
  if (!id || !secret) throw new Error("This link is incomplete. Open the whole link from your calendar, or phone us.");
  const [site, { booking, refundable }] = await Promise.all([
    api<SiteStatus>("/api/status"),
    api<{ booking: GuestBooking; refundable: boolean }>(`/api/bookings/${id}`, { secret }),
  ]);
  $("demo").hidden = !site.demo;
  if (paid && booking.status === "confirmed") return fill($("main"), confirmedView(booking, location.href, JSON.parse(paid) as StubMessage[]));
  draw(booking, refundable, id, secret, []);
}

function draw(b: GuestBooking, refundable: boolean, id: string, secret: string, messages: StubMessage[]): void {
  const problem = el("p", { class: "problem", role: "alert" });
  const sure = el("div", { class: "sure", hidden: true });
  const go = el("button", { type: "button", class: "button danger" }, "Yes, cancel it") as HTMLButtonElement;
  go.addEventListener("click", () => void busy(go, problem, async () => {
    const result = await api<{ booking: GuestBooking; messages: StubMessage[] }>(`/api/bookings/${id}/cancel`, { body: {}, secret });
    draw(result.booking, false, id, secret, result.messages);
  }));
  sure.append(
    el("p", {}, b.depositStatus !== "paid" ? "Your table will go to someone else."
      : refundable ? `Your ${money(b.depositMinor)} deposit will be refunded.`
        : `It is less than ${refundHours(settings)} hours before your booking, so we keep the ${money(b.depositMinor)} deposit.`),
    el("div", { class: "actions" }, go, el("button", { type: "button", class: "button", onclick: () => { sure.hidden = true; } }, "Keep my booking")));
  const forget = el("button", { type: "button", class: "link" }, "Remove my allergy details") as HTMLButtonElement;
  forget.addEventListener("click", () => void busy(forget, problem, async () => {
    const result = await api<{ booking: GuestBooking }>(`/api/bookings/${id}/forget-allergies`, { body: {}, secret });
    draw(result.booking, refundable, id, secret, messages);
  }));
  fill($("main"), el("section", { class: "confirmed" },
    el("h2", {}, HEADINGS[b.status] ?? "Your booking"),
    el("p", { class: "ref" }, el("span", {}, "Reference"), el("strong", {}, b.ref)),
    facts(b, [["Name", b.name], ["Deposit", depositLine(b)]]),
    b.status === "confirmed" && el("div", { class: "actions" }, calendarButton(b, location.href), copyButton(location.href),
      el("button", { type: "button", class: "button", onclick: () => { sure.hidden = false; } }, "Cancel booking")),
    b.hasAllergies && el("p", {}, "We have the allergy details you gave us. ", forget),
    sure, problem,
    b.status !== "confirmed" && b.status !== "seated" && el("p", {}, el("a", { class: "button primary", href: "/#book" }, "Book a table")),
    stubMessages(messages)));
}

boot().catch((error: Error) => fill($("main"), el("p", { class: "problem", role: "alert" }, error.message), el("p", {}, el("a", { class: "button", href: "/#book" }, "Book a table"))));
