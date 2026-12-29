# table-bookings

Table bookings for restaurants, bars and cafés. Guests pick a time, see which tables are free on a live floor plan, and book without an account. Runs on Cloudflare's free plan and embeds in your own website.

![A guest books a table on a phone, and staff see it on the floor plan on a tablet](docs/splash.png)

**[Try the live demo](https://table-bookings.ehsanr-web.workers.dev)**: book as a guest, then find your booking on the [staff page](https://table-bookings.ehsanr-web.workers.dev/staff). Everything is made up and wiped each night, so please do not enter real details.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/EMRahman/table-bookings)

## What you get after pressing the button

A working demo, with nothing to configure:

| Address | What it is |
|---|---|
| `/` | An opening picture (demo only), then the booking form |
| `/staff` | Today's list, walk-ins, moving, blocking tables, closing |
| `/embed-test` | The form inside another web page |

The demo has made-up bookings and wipes itself every night. Anyone can open its staff page, so details typed by visitors are hidden there. To use it for a real venue, follow [SETUP.md](SETUP.md), or tell your coding agent "Help me set this up."

## What is real and what is a stand-in

| Works | Stand-in, with a guide |
|---|---|
| Live floor plan, joined tables, 10-minute holds | **Card payment**: a "pretend to pay" page. [docs/DEPOSITS.md](docs/DEPOSITS.md) |
| No double bookings, guaranteed by the database | **Texts and emails**: written and shown in the demo, not sent. [docs/NOTIFICATIONS.md](docs/NOTIFICATIONS.md) |
| Deposit rules, prepaid amounts on the staff list, kept or refunded on time | |
| Private link to view or cancel, calendar file | |
| Staff page, protected by Cloudflare Access on a real venue | |

## Charging for no-shows on busy days

In `venue/settings.json`. This asks every booking for £5 a head on race days. Staff see "£20 prepaid: take off the bill", and a no-show's money is kept.

```json
"depositRefundHours": 24,
"deposits": [
  { "name": "Royal Ascot", "perPersonMinor": 500,
    "dates": ["2027-06-15", "2027-06-16", "2027-06-17", "2027-06-18", "2027-06-19"] }
]
```

Use `days` for weekdays and `minParty` for large groups only. Until a payment provider is connected, a real venue asks guests to phone on those days instead of booking them unpaid.

## Changing the venue

Everything about the venue is in `venue/`. Ask a coding agent, or edit it yourself:

```sh
npm install
npm run dev          # try it at http://localhost:8787
npm run check        # explains any mistake in plain words
npm run preview      # draws the floor plan in preview/
npm run splash       # redraws the picture above with your floor plan
npm run simulate     # hundreds of guests and staff at once, on this computer
npm run use-example cafe   # start from the restaurant, bar or cafe example
npm test && npm run typecheck
```

Results of past simulations are in the [simulation log](docs/SIMULATIONS.md).

To deploy without the button: `npx wrangler d1 create table-bookings`, replace the `database_id` in `wrangler.jsonc` with the ID it prints, then `npm run deploy`. Or connect your copy of the repository to a Worker named `table-bookings` in Cloudflare, with `npm run deploy` as the deploy command, and every push to `main` updates the site.

## Adding it to a website

```html
<div id="table-bookings"></div>
<script src="https://YOUR-BOOKING-ADDRESS/embed.js" async></script>
```

Add the website's address to `embedOn` in `venue/settings.json`, or the browser will refuse to show the form.

## How it is laid out

| Folder | What is in it |
|---|---|
| `venue/` | Your tables, hours and rules |
| `examples/` | A restaurant, a bar and a café to copy |
| `src/shared/` | Booking rules, used by both the website and the Worker |
| `src/worker/` | The API. `store.ts` holds every database write |
| `src/web/` | The pages |
| `migrations/` | The database tables, created by the Worker on first use |

[DESIGN.md](DESIGN.md) explains how it works and why.

## Licence

MIT. See [LICENSE](LICENSE).
