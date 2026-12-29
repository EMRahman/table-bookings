# Connecting real texts and emails

`src/worker/notify.ts` already writes every message: to the guest by text and email, and an alert to the venue. In the demo, the confirmation page shows them. Nothing is sent.

`notify()` runs after the booking is saved and never throws, so a failed message cannot lose a booking.

## Choosing how to send

| Option | Cost | Notes |
|---|---|---|
| Alert the venue by email | Free | Cloudflare's free plan can email addresses you have verified in your account |
| Email guests, Cloudflare | Workers Paid, $5 a month | Simplest for guests' email. Needs your own domain |
| Email guests, another provider | Some have free tiers | One `fetch` to their API |
| Text guests | Always paid per message | Check UK rates and sender-name rules |

Check current prices and limits before choosing.

## Sending

Replace the comment in `notify()`. For any provider with a web API it looks like this:

```ts
await Promise.allSettled(messages.map((m) => {
  if (m.channel === "text") return sendText(env, m.to, m.body);
  if (m.channel === "email") return sendEmail(env, m.to, `Your booking at ${name}`, m.body);
  return sendEmail(env, env.VENUE_EMAIL, "Bookings", m.body);
}));
```

- Keep keys as Worker secrets, and add them to `Env` in `src/worker/env.ts`.
- `allSettled` lets one failure pass without stopping the others.
- To avoid making the guest wait, pass the Worker's `ctx` through and wrap sending in `ctx.waitUntil()`.
- Do not log the messages. They hold names, numbers and private links.
- Change the wording on the confirmation page in `src/web/confirmed.ts`. It currently says no confirmation is sent.
- Add the provider to the privacy notice.

**Reminders** the day before would be a second scheduled job that reads tomorrow's confirmed bookings. The private link cannot be included, because only a hash of its secret is stored.
