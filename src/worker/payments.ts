// STUB: a pretend payment page, so the whole deposit flow can be tried without Stripe.
//
// Everything around the payment is real: the rule, the longer hold, confirming only once
// paid, refunds on time, and what staff see. docs/DEPOSITS.md shows the Stripe version of
// the three functions below. Until then a real venue refuses bookings that need a deposit,
// rather than taking them unpaid.
import type { Env } from "./env.ts";
import { isDemo } from "./env.ts";
import { Problem } from "./http.ts";
import type { Row } from "./store.ts";

/** Whether deposits can be taken at all. With Stripe: `!!env.STRIPE_SECRET_KEY`. */
export const paymentsWork = (env: Env) => isDemo(env);

/** The page that takes the money. With Stripe: create a Checkout Session, return its url. */
export async function startPayment(_env: Env, origin: string, booking: Row, secret: string): Promise<string> {
  return `${origin}/pay#${booking.id}.${secret}`;
}

/** With Stripe: refund the payment intent in booking.payment_id. */
export async function refund(_env: Env, booking: Row): Promise<void> {
  console.log(`Stub: would refund ${booking.deposit_minor} for ${booking.ref}`);
}

/** With Stripe: check the signature, then call depositPaid() on checkout.session.completed. */
export async function stripeWebhook(_request: Request, _env: Env): Promise<Response> {
  throw new Problem(501, "not_built", "Payments are simulated. See docs/DEPOSITS.md.");
}
