# Connecting real deposits

Everything except taking the money is built: the rules, the longer hold while paying, confirming only once paid, refunds on time, and what staff see. `src/worker/payments.ts` holds the stand-ins to replace.

| What happens | Deposit |
|---|---|
| Guest is sent to pay | `due`. The table is held for 40 minutes, not 10 |
| Payment arrives | `paid`, and the booking is confirmed |
| Staff press **Left** | `used`: it came off the bill |
| Staff press **No-show** | `kept` |
| Guest cancels in time, or staff cancel | `refunded` |
| Guest cancels late | `kept` |

The money is collected in advance and taken off the bill, so nobody has to charge a card after a no-show. Staff take it off the bill at the till by hand.

## Stripe, step by step

This is a sketch that has not been run. Check it against Stripe's current documentation and try it with test keys first.

**1. Keys.** The venue uses its own Stripe account. Add two secrets to the Worker, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, and add both to `Env` in `src/worker/env.ts`. Run `npm install stripe`.

**2. `paymentsWork`.** This also reopens deposit days for online booking.

```ts
export const paymentsWork = (env: Env) => !!env.STRIPE_SECRET_KEY && !!env.STRIPE_WEBHOOK_SECRET;
```

**3. `startPayment`.** Create a Checkout Session and return its address. Stripe's page cannot run inside another website, and the form already opens it in the full window.

```ts
const session = await new Stripe(env.STRIPE_SECRET_KEY).checkout.sessions.create({
  mode: "payment",
  line_items: [{ quantity: booking.party_size, price_data: {
    currency: "gbp",
    unit_amount: booking.deposit_minor / booking.party_size,
    product_data: { name: `Deposit, ${booking.service_date}` },
  } }],
  metadata: { booking_id: booking.id },
  expires_at: Math.floor(Date.now() / 1000) + 31 * 60, // Stripe's minimum is 30 minutes; the hold is 40
  success_url: `${origin}/booking#${booking.id}.${secret}`,
  cancel_url: `${origin}/`,
}, { idempotencyKey: booking.id });
return session.url!;
```

The addresses above give Stripe the guest's private link. To avoid that, save the link in the browser's `sessionStorage` before leaving and use a plain `success_url`.

**4. `stripeWebhook`.** This confirms the booking, not the guest coming back, because people close tabs.

```ts
const event = await stripe.webhooks.constructEventAsync(
  await request.text(), request.headers.get("stripe-signature")!, env.STRIPE_WEBHOOK_SECRET,
  undefined, Stripe.createSubtleCryptoProvider());
if (event.type === "checkout.session.completed") {
  const session = event.data.object;
  const paid = await depositPaid(env.DB!, session.metadata!.booking_id!, session.payment_intent as string, Date.now());
  if (!paid) { /* the hold had lapsed: refund, see below */ }
}
return new Response("ok");
```

`depositPaid` can safely be called twice for one payment. In Stripe, point a webhook at `/api/stripe/webhook` for `checkout.session.completed`.

**5. `refund`.** Refund `booking.payment_id`, with an idempotency key so it cannot happen twice. If Stripe fails, the booking already says `refunded`, so record the failure somewhere the venue will see it.

**6. Loose ends**

- **Payment after the hold lapsed:** `depositPaid` returns `false`. Refund it, or first try to claim the table again.
- **Guest returns before the webhook:** `/booking` would say "Not booked yet". Make it check again every second or two while the deposit is `due`.
- **Guest backs out:** expire the session, so it cannot be paid later.
- **Remove the pretend page:** delete `src/web/pages/pay.html`, `src/web/pay.ts` and the `simulate-payment` route.

## Before charging anyone

- Add Stripe to the privacy notice (`src/web/pages/privacy.html`): what it receives and why. Do not send it the guest's private link.
- Say the terms before payment. The form shows the amount, the refund deadline and that a no-show's deposit is kept. Check that this suits the venue and UK consumer rules.
- Check whether Stripe keeps its fee on refunds. On a £5 deposit the fee matters.
