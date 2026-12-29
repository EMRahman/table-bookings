// STUB: writes the messages a guest and the venue would receive, but sends nothing.
//
// To make it real, send each message inside notify(): see docs/NOTIFICATIONS.md. It is
// called after the booking is saved and never throws, so a failed message cannot lose one.
import type { StubMessage } from "../shared/types.ts";
import { formatDate, formatTime } from "../shared/time.ts";
import { formatMoney } from "../shared/rules.ts";
import { venue } from "../generated/venue.ts";
import { isDemo, type Env } from "./env.ts";
import type { Row } from "./store.ts";

export type Occasion = "confirmed" | "cancelled";

/** `link` is the guest's private link. It is known only when the guest has just used it. */
export function messagesFor(occasion: Occasion, b: Row, link: string): StubMessage[] {
  const { name, currency } = venue.settings;
  const when = `${formatDate(b.service_date, "short")} at ${formatTime(b.start_min)}`;
  const deposit = b.deposit_status === "paid" ? ` Your ${formatMoney(b.deposit_minor, currency)} deposit comes off the bill.`
    : b.deposit_status === "refunded" ? ` Your ${formatMoney(b.deposit_minor, currency)} deposit will be refunded.` : "";
  const body = occasion === "confirmed"
    ? `${name}: table for ${b.party_size} booked, ${when}. Ref ${b.ref}.${deposit} View or cancel: ${link}`
    : `${name}: your booking for ${when} (ref ${b.ref}) is cancelled.${deposit}`;
  const out: StubMessage[] = [];
  if (b.phone) out.push({ channel: "text", to: b.phone, body });
  if (b.email) out.push({ channel: "email", to: b.email, body });
  out.push({ channel: "venue", to: "staff", body: `${occasion === "confirmed" ? "New booking" : "Cancelled"}: ${b.ref}, table ${b.unit_id}, ${b.party_size} guests, ${when}` });
  return out;
}

export async function notify(env: Env, occasion: Occasion, b: Row, link: string): Promise<StubMessage[]> {
  try {
    const messages = messagesFor(occasion, b, link);
    // Send them here. Do not log the messages of a real venue: they hold guest details.
    return isDemo(env) ? messages : [];
  } catch (error) {
    console.error("notify failed", error);
    return [];
  }
}
