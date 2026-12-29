// The pretend payment page. Stripe's hosted page replaces it: docs/DEPOSITS.md.
import type { GuestBooking, StubMessage } from "../shared/types.ts";
import { $, api, busy, el, fill } from "./dom.ts";
import { facts, money } from "./confirmed.ts";

async function boot(): Promise<void> {
  const [id, secret] = location.hash.slice(1).split(".");
  if (!id || !secret) throw new Error("This payment link is incomplete.");
  const { booking } = await api<{ booking: GuestBooking }>(`/api/bookings/${id}`, { secret });
  const view = `/booking#${id}.${secret}`;
  if (booking.status === "confirmed") return location.replace(view);
  if (booking.status !== "held" || booking.depositStatus !== "due") throw new Error("The time to pay has run out, so the table was released. Nothing was charged.");
  const problem = el("p", { class: "problem", role: "alert" });
  const pay = el("button", { type: "button", class: "button primary" }, `Pretend to pay ${money(booking.depositMinor)}`) as HTMLButtonElement;
  const back = el("button", { type: "button", class: "button" }, "Go back without paying") as HTMLButtonElement;
  pay.addEventListener("click", () => void busy(pay, problem, async () => {
    const { messages } = await api<{ messages: StubMessage[] }>(`/api/bookings/${id}/simulate-payment`, { body: {}, secret });
    sessionStorage.setItem("just-paid", JSON.stringify(messages));
    location.href = view;
  }));
  back.addEventListener("click", () => void busy(back, problem, async () => {
    await api(`/api/bookings/${id}/cancel`, { body: {}, secret });
    location.href = "/#book";
  }));
  fill($("main"), el("section", { class: "confirmed" },
    el("h2", {}, `Deposit: ${money(booking.depositMinor)}`),
    el("p", { class: "save" }, el("strong", {}, "No money is taken. "), "On a real site, Stripe's card payment page opens here. This page stands in for it."),
    facts(booking), el("div", { class: "actions" }, pay, back), problem));
}

boot().catch((error: Error) => fill($("main"), el("p", { class: "problem", role: "alert" }, error.message), el("p", {}, el("a", { class: "button", href: "/#book" }, "Start again"))));
