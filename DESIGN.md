# table-bookings: design

Table bookings for restaurants, bars and cafés. Runs free on Cloudflare and embeds in your own website.

Status: working proof of concept. Booking, the staff page, deposit rules and the deploy kit are built and tested locally. Card payment, texts and emails are stand-ins. Cloudflare limits were checked against their docs on 29 December 2026.

This explains how it works and why. To use it, start with [README.md](README.md). To set up a real venue, see [SETUP.md](SETUP.md).

## Summary

A booking system for anywhere that reserves tables: restaurants, bars, cafés and pubs. Each business deploys its own copy to its own Cloudflare account, and changes its tables, hours and rules by asking a coding agent such as Claude Code. Guests pick a date and time, see which tables are free on a live floor plan, much like choosing cinema seats, then enter a name and phone number. There is no guest account.

The demo venue is a 44-seat restaurant with fixed 2-hour evening sittings, drawn from a real floor plan. Others can use flexible start times instead; only the settings files differ.

It starts comfortably on Cloudflare's free tier: one Worker, one D1 database and a static front end. What costs money later is **confirmation emails** (Cloudflare only sends to arbitrary recipients on the $5/month plan), **text messages** (charged per message by any provider) and payment fees on deposits.

**Set up for the UK first.** Timezone `Europe/London`, prices in GBP (stored in pence), UK phone numbers saved in `+44` form, and UK GDPR for personal data.

**One copy, one venue.** A business with two sites deploys twice. There is no central service to run, no shared guest data, and each business has its own free allowance and its own Stripe account. The cost is that nobody can see or fix a business's copy from outside, so updates have to be easy to take (see "Updates").

**Not a marketplace.** OpenTable also has a public directory where diners search across venues. One could be added later by reading each venue's public availability, but attracting venues and diners is the hard part, not the software.

## Scope

| Built | Stand-in | Later |
|---|---|---|
| Embed in the business's own website, or link to it | Card payment for deposits | Ready-made plugins for WordPress and similar |
| Deploy button, settings files, agent instructions | Texts and emails | Drag-and-drop floor plan editor |
| Browse availability by date and time | | Waiting list, reminders |
| Pick a table, or joined tables, on a floor plan | | Public directory of venues |
| 10-minute hold while entering details | | Minimum spend, for bars |
| Confirmation page, calendar file, cancel link | | The booking system as a versioned package |
| Deposit rules by date, weekday or group size | | |
| Staff page: the live room first, then today's bookings; walk-ins, moving, blocking tables, closing | | |
| Demo mode with made-up bookings | | |

## How venues differ

| Setting | Restaurant (example) | Bar | Café |
|---|---|---|---|
| Start times | Fixed: 17:00, 19:00, 21:00 | Every 30 min, 16:00–22:00 | Every 15 min, 09:00–16:00 |
| Table time | 2 h | 2 h, or 3 h for 7 or more | 1 h, or 90 min for 5 or more |
| Reset time, included | 15 min | 15 min | 15 min |
| New arrivals per 30 min | No cap | 30 guests | 20 guests |
| Closes for booking | 1 h before | 30 min before | 15 min before |
| Tables kept for walk-ins | None | Half | Most |

The figures are starting points for each venue to change. All three are in `examples/`, ready to copy. Bar stools are modelled as small groups, such as a pair of stools, and booked like tables. Tables kept for walk-ins show as "walk-in only".

## The demo room: 44 seats, 14 tables

| Tables | Seats each | Total |
|---|---|---|
| 1, 2, 5, 6, 7, 9, 11, 12 | 4 | 32 |
| 3, 4, 8, 10, 14, 15 | 2 | 12 |
| **14 tables** | | **44** |

There is no table 13. The layout is in `venue/layouts/main.json`.

```
                                 [ 12 ]
              [ 15 ]               =
                                 [ 11 ]
              [ 14 ]               =
   [ 5 ]                         [ 10 ]
     =                             =
   [ 4 ]                         [ 9  ]
     =
   [ 3 ]                         [ 8  ]
    (o)                            =
   [ 2 ]                         [ 7  ]
                                  (o)
   [ 1 ]                         [ 6  ]
 ------------------------------------------
        "=" can be joined     (o) pillar
```

**Joined tables.** Tables are pushed together end to end, so no seats are lost. Round tables never join.

| Join | Seats | Party size |
|---|---|---|
| 3+4 | 4 | 3–4 |
| 4+5, 7+8, 9+10, 10+11 | 6 | 5–6 |
| 11+12 | 8 | 7–8, relaxed to 5–8 |

That makes 20 bookable units: 14 single tables and 6 joins. Each join is listed explicitly with its own capacity, rather than worked out from coordinates. If tables lose seats when joined, one number changes.

`examples/restaurant` is a larger room of 50 seats, with round tables, joins of three and a summer terrace.

## Changing the venue with a coding agent

The owner says "add two tables for 4 on the terrace from May" or "stop taking bookings after 20:30 on Sundays". The agent edits settings files, checks the result and proposes the change. It never needs to touch booking code.

```
venue/                    the agent edits only this folder
  settings.json           name, hours, length of stay, rules, closed dates
  layouts/main.json       tables, joins, positions
  layouts/summer.json     optional seasonal layout
AGENTS.md                 instructions for any coding agent
SETUP.md                  first-time setup, written for an agent to follow
CLAUDE.md                 one line that loads AGENTS.md
package.json              commands, and later the version of the booking system
wrangler.jsonc            Cloudflare setup
```

`venue/settings.json`, as an example:

```json
{
  "$schema": "../schema/settings.json",
  "name": "Example Restaurant",
  "timezone": "Europe/London",
  "currency": "GBP",
  "services": [
    { "name": "Dinner", "days": ["tue", "wed", "thu", "fri", "sat"],
      "starts": ["17:00", "19:00", "21:00"] },
    { "name": "Sunday", "days": ["sun"],
      "from": "12:00", "lastStart": "18:00", "everyMinutes": 30 }
  ],
  "stay": [{ "maxParty": 12, "minutes": 120 }],
  "resetMinutes": 15,
  "closedDates": ["2027-12-25"],
  "booking": { "daysAhead": 30, "closesMinutesBefore": 60,
               "maxPerPhone": 2, "maxArrivalsPer30Min": null },
  "website": { "embedOn": ["https://www.example.com"],
               "colour": "#7a2e2e", "font": "Georgia, serif" },
  "layouts": [
    { "from": "2027-01-01", "use": "main" },
    { "from": "2027-05-01", "use": "summer" }
  ],
  "keepDetailsDays": 30,
  "depositRefundHours": 24,
  "deposits": [
    { "name": "Royal Ascot", "perPersonMinor": 500, "dates": ["2027-06-15", "2027-06-16"] }
  ]
}
```

A layout file, shortened to three tables:

```json
{
  "$schema": "../../schema/layout.json",
  "room": { "width": 1000, "height": 700 },
  "tables": [
    { "id": "A1", "shape": "rect", "seats": 4, "party": [3, 4], "quietParty": [1, 4],
      "x": 60, "y": 220, "w": 140, "h": 80 },
    { "id": "A2", "shape": "rect", "seats": 4, "party": [3, 4], "quietParty": [1, 4],
      "x": 210, "y": 220, "w": 140, "h": 80 },
    { "id": "R1", "shape": "round", "seats": 8, "party": [5, 8],
      "x": 700, "y": 260, "w": 180, "h": 180 }
  ],
  "joins": [
    { "tables": ["A1", "A2"], "seats": 8, "party": [5, 8] }
  ]
}
```

`party` is the group size allowed; `quietParty` is the relaxed range once no table meant for that size is free. `walkInOnly` keeps a table off the website. Every field is described in `schema/`.

**The agent's loop**

1. Edit files in `venue/`.
2. `npm run check` tests the files and explains any problem in plain words.
3. `npm run preview` draws the floor plan as an image, so the agent and the owner can both look at it.
4. Open a pull request with a summary, such as "50 to 58 seats from 1 May; two new tables, T1 and T2".
5. The owner approves and merges it. Cloudflare then deploys automatically.

**What `check` catches**

- Tables that overlap, sit outside the room or share an ID
- Joins between tables that are not side by side, or that name a missing table
- Party sizes that no table or join can take, or ranges larger than the seats
- Times not in 15-minute steps, stays that run into the next fixed sitting, or a layout date with no layout
- A summary of what changed, to spot a slip such as losing half the seats

**Existing bookings are protected.** Each booking stores its own table and times, so new hours or stay lengths never alter it. The deploy step also compares the new files with future bookings and stops if one would lose its table, listing booking references and dates but no guest details. This needs permission to read the database, which automatic builds may not have; without it, the step warns and carries on. The fix is to start the new layout later or have staff move those bookings first. A booking made in the moments between check and deploy keeps its claim and appears on the staff page as "needs a table".

**A settings mistake cannot cause a double booking.** The database key prevents that, whatever the files say.

**`AGENTS.md` tells the agent:**

- Edit only `venue/`. If a request needs more, explain that instead of changing the booking code.
- Never reuse the ID of a removed table for a different one.
- Always run `check` and look at `preview` before proposing a change.
- Ask when a request is unclear, such as whether new tables can be joined.
- Never put guest details, passwords or keys in the repository.
- Worked examples: add a table, change hours, close for a day, start a summer layout.

**Access.** Working through pull requests, the agent needs only the repository, with no Cloudflare login and no guest data. If someone signs in to Cloudflare on the computer where the agent runs, it could reach the bookings database, so the setup guide should advise against that.

**Same-day changes** belong on the staff page, not with an agent: blocking a broken table, closing tonight, adding a walk-in.

## How a business sets it up

Everything starts on free plans: Cloudflare Free, GitHub Free and a free starter. The business is assumed to have a GitHub account; if not, the agent walks them through creating one first.

The agent acts as the guide. The owner opens the starter's setup page and tells their agent, "Help me set this up." It follows `SETUP.md`, one step at a time, checking each step worked before moving on.

| Step | Owner does | Agent does |
|---|---|---|
| 1. GitHub | Signs up if needed, confirms email, turns on two-factor login | Explains each screen; checks the sign-in works |
| 2. Cloudflare | Creates a free account | Explains each screen |
| 3. Deploy | Presses **Deploy to Cloudflare** and approves the GitHub connection | Finds the new repository and confirms the site is live |
| 4. Bot protection | Creates a Turnstile widget and pastes its keys into Cloudflare | Gives the exact site address to enter |
| 5. Staff login | Turns on Cloudflare Access and lists staff emails | Gives the exact paths, `/staff*` and `/api/staff*`; checks they are locked |
| 6. The venue | Describes the room, or sends a photo or sketch | Fills in `venue/`, runs `check`, shows the floor plan |
| 7. Website | Pastes the embed code, or gives the agent the website's repository | Adds the address to `embedOn`; checks the form loads on the page |
| 8. Go live | Makes and cancels a test booking | Confirms nothing is left on the setup list |

**Accounts stay in the owner's hands.** They create the accounts, choose passwords, enter login codes and approve permissions themselves. `SETUP.md` tells the agent never to ask for a password, code or key in the chat.

**One thing to warn owners about:** Cloudflare asks for payment details when setting up Access, even on its free plan, and says it does not charge for it. If that puts people off, a later version could replace Access with its own email-link login, which needs a way to send email.

The button first gives a **demo**: made-up bookings, wiped every night, with an open staff page that hides whatever visitors type. Going live is one setting, `DEMO_MODE`. From then on the system **stays shut until steps 4 and 5 are done and the venue's privacy details are filled in**: no public bookings without Turnstile, and no staff page without a verified Access sign-in. The staff page shows what is missing. Once a staff login exists it is always required, even if demo mode is switched back on.

The deploy button requires the starter repository to be public and does not deploy several Workers together, so everything stays in one Worker. Use Wrangler configuration rather than the newer `cf` format, because only Wrangler projects get prompts for keys during setup.

**Updates.** The button makes an independent copy, so fixes here do not reach existing businesses. For now everything is in one repository, with the venue's files kept apart in `venue/`. Before the first outside business, the booking system should become a versioned package, so that updating means raising one version number, which an agent or an update bot can propose.

## Adding it to the business's own website

The booking system runs at its own address and appears inside the business's existing site. Guests need not notice it is separate.

| Option | How | Best for |
|---|---|---|
| **Embed** (default) | Paste two lines where the booking form should go | Most sites |
| **Link** | A "Book a table" button to the booking address | Site builders that block custom code; social media profiles |

```html
<div id="table-bookings"></div>
<script src="https://BOOKING-ADDRESS/embed.js" async></script>
```

The script adds an iframe and adjusts its height to fit. An iframe means the website's styles cannot break the floor plan, and the booking system cannot interfere with the website. It works on any site that allows custom HTML; some site builders allow that only on certain plans.

- **Matching the look:** colour and font come from `website` in `settings.json`.
- **Allowed sites only:** pages load only inside the addresses in `embedOn`, set through the `frame-ancestors` security header. Staff pages can never be embedded.
- **Narrow spaces:** the floor plan comes first at every width, with the list one tap away.
- **View or cancel links** open the booking address directly, so they work even if the website changes.
- **Deposits:** Stripe's hosted payment page does not run inside an iframe, so it opens as a full page and then returns the guest to a confirmation.

**Who adds it:** if the website's code is in a repository, the agent can add the lines itself. On a site builder, it tells the owner where to paste them.

## Booking rules (demo restaurant)

1. **Guests book whole tables, not chairs.** A party of 3 at a table for 4 uses the whole table. Strangers are never seated together. This is the main difference from a cinema.
2. **Sittings** are 17:00, 19:00 and 21:00, each 2 hours. Tell guests the table is theirs for 1 h 45 so staff have 15 minutes to reset.
3. **Minimum party sizes** stop two people taking the table for 8:
   - Table for 2: 1–2 guests
   - Table for 4: 3–4 guests, relaxed to 1–4 once no table for 2 is free
   - Joined tables: see the room above
4. **Parties over 8** are asked to phone.
5. **Booking window:** up to 30 days ahead, closing 1 hour before the sitting.
6. **Limit:** 2 upcoming bookings per phone number.

All of these live in `venue/`.

## What the guest sees

1. **Choose a party size, date and time.** The next 14 days, showing how full each one is. Fixed sittings read "19:00, 28 of 44 seats taken"; flexible venues show a row of start times.
2. **Choose a table.** The floor plan for that time, with nearby times one tap away. A table is free only if it is free for the whole stay. Tables are free, taken or too small/large for the party, shown by label and pattern as well as colour. When a party needs a join, the tables are drawn as one long table with a + between them. Tapping the +, either table or the pair's button above the plan picks both. The plan is the main view; a link underneath shows the same choices as a list.
3. **Enter details.** Name, phone, optional email, notes and allergies, with a 10-minute countdown. Allergies need a tick to agree. Choosing a different table swaps the hold in one step, so the guest never loses the first table unless the second is secured.
4. **Confirmed.** A short reference such as `K7QF2M`, a private link to view or cancel, and an "Add to calendar" file containing that link.

Until texts or emails are connected, the calendar file and private link are the guest's only record, so this page must push them to save one. Staff can look up a booking by name or phone if they lose it.

The public view shows only whether a table is taken, never by whom.

## Architecture

```
 Guest browser ──> Static assets (HTML, JS, floor plan)   free, unlimited
       │
       └── /api/* ──> Worker ──> D1 (bookings, table claims)
                        ▲  │
 Staff ──> Access ──────┘  └──> Stripe Checkout (stand-in)
           /staff               Stripe webhook ──> Worker

 Nightly cron ──> Worker: delete old personal data
```

| Need | Choice | Why |
|---|---|---|
| Site and API | One Worker with static assets | One deploy; page loads do not use the request quota |
| Venue settings | Files in the repository, built into the site | Agents can edit them; every change has history and can be undone |
| Bookings | D1 (SQLite) | Its transactions and unique keys prevent double booking |
| Live view | Browser refetches every 20 s while visible | Simple, and the database still has the final say |
| Bots | Turnstile when a hold is created | Free, usually invisible to guests |
| Staff login | Cloudflare Access | The free plan suits under 50 users; no password code to write |

**Why not Durable Objects?** They are on the free tier and would give instant updates over WebSockets. At one venue's volume, a unique key in D1 already guarantees correctness, and a 20-second refresh is enough. If you later want tables to change colour instantly, add one Durable Object per date for broadcasting and leave the data model alone.

**Staff pages** need no domain of their own: Access can protect just `/staff*` and `/api/staff*`, even on a free `workers.dev` address. Because that covers only the exact address, the Worker also verifies the Access sign-in itself on every staff request.

**Previews use made-up bookings.** The test site built for each pull request runs in demo mode with no database attached, so trying a change can never touch the real diary. Cloudflare's previews inherit no production settings, so leaving the database out of `previews` in `wrangler.jsonc` is enough.

**The Worker creates its own tables** on first use, from `migrations/`. The default permissions of Cloudflare's automatic builds do not list D1, so the deploy does not depend on them.

## Preventing double bookings

This is the part that has to be right. Time is divided into 15-minute blocks, and every booking claims one row per physical table per block. A 2-hour booking of one table is 8 rows. The key is date + table + block, so any overlap is impossible, even between bookings with different start times and lengths.

```sql
CREATE TABLE table_claims (
  service_date TEXT NOT NULL,              -- the venue's trading day, '2027-01-15'
  table_id     TEXT NOT NULL,              -- physical table: '11'
  block        INTEGER NOT NULL,           -- minutes / 15: 19:00 = 76
  booking_id   TEXT NOT NULL REFERENCES bookings(id),
  expires_at   INTEGER,                    -- NULL once confirmed
  PRIMARY KEY (service_date, table_id, block)
) WITHOUT ROWID;
```

The full schema is in `migrations/0001_init.sql`.

All start times and lengths are multiples of 15 minutes. **Late bars:** times can run past midnight, so 00:30 on Friday night is stored as Friday, minute 1470, and stays on Friday's list.

The floor plan and the "how full" figures are read from `bookings`, one row each. `table_claims` exists only as the lock, and the nightly job deletes claims for past dates.

**Creating a hold** is a single D1 `batch()`, which runs as one transaction:

1. Mark lapsed holds as expired and delete their claims.
2. If the guest is swapping tables, delete their old claims.
3. Insert the booking as `held`.
4. Insert one claim per physical table per 15-minute block.

If guest X holds 9+10 and guest Y tries 10+11, Y's insert for 10 breaks the key and the whole batch rolls back. Y sees "just taken, please choose another" and a refreshed plan. Nobody ends up with half a join.

The arrivals cap and closures are checked inside the same transaction, so simultaneous bookings cannot slip past them.

**Confirming** updates the booking only if it is still `held` and unexpired, then clears the expiry on its claims. D1 does not fail a batch when an update matches no rows, so the Worker must check the changed-row count before telling the guest they are booked.

**Expiry needs no timer.** Availability queries ignore lapsed claims, and the next hold removes them.

**Walk-ins and blocked tables** are ordinary claims made by staff. **Closing the venue** is one `blocked` booking for table `*`, which every new booking checks for. It leaves existing bookings in place and tells staff who to call, and a table cannot reopen when someone cancels during the closure.

The tests run the real Worker against a local D1 database, with simultaneous requests at overlapping joins and times. `npm run simulate` goes further, with hundreds of guests and several staff at once; see the [simulation log](docs/SIMULATIONS.md). Neither has been run on Cloudflare itself; the live demo there has only been checked by hand.

## API

| Route | Purpose |
|---|---|
| `GET /api/availability?from=DATE&days=14` | How full each time is |
| `GET /api/availability/DATE` | Taken tables and times |
| `POST /api/holds` | Date, start time, unit, party size, Turnstile token → booking id, secret, expiry |
| `POST /api/bookings/ID/confirm` | Name, phone, email, notes |
| `GET /api/bookings/ID` | View own booking |
| `POST /api/bookings/ID/cancel` | Cancel and free the tables |
| `POST /api/bookings/ID/checkout` | Save details and start the deposit payment |
| `POST /api/bookings/ID/simulate-payment` | Demo only: stands in for the payment result |
| `POST /api/stripe/webhook` | Payment result: not built yet |
| `GET /api/status` | What is set up, and whether booking is open |
| `POST /api/bookings/ID/forget-allergies` | The guest takes back their agreement |
| `/api/staff/*` | Day list, search, add, move, block, mark seated or no-show, correct or erase details |

Guest booking routes require the secret from the private link. It sits after the `#` in the URL, so it stays out of server logs. The short reference is only for quoting to staff and never grants access.

The Worker rechecks party size, booking window and unit on every request. It works out the length of stay itself from the venue's settings. Dates and times are stored in venue-local time, and "today" is calculated in the venue's timezone, since Workers run in UTC.

## Deposits: charging for no-shows

A guest pays in advance, for example £5 a head on race days. It comes off the bill if they come, and is kept if they do not. Collecting first means nobody has to charge a card after a no-show.

**Rules** in `settings.json` apply to exact dates, weekdays, or groups above a size. If several match, the largest amount applies.

| What happens | Deposit |
|---|---|
| Guest cancels at least 24 hours before, or staff cancel | Refunded |
| Guest cancels later, or does not turn up | Kept |
| Guest comes | Staff see "£20 prepaid: take off the bill" |

**Built:** the rules, the terms shown before paying, confirming only once paid, a longer hold while paying, and what staff see. **Stand-in:** the payment itself, which is a "pretend to pay" page. Until a provider is connected, a real venue asks guests to phone on those days, so it never takes a booking unpaid.

**With Stripe,** use its hosted Checkout page, so card details never touch this system:

1. The guest enters details and presses "Pay deposit".
2. The hold is extended to 40 minutes, and the Checkout session expires after 31. Stripe's minimum is 30 minutes, which is why the normal 10-minute hold is too short.
3. Stripe calls the webhook. The Worker checks the signature, then confirms the booking.
4. If the guest backs out, the Worker expires the session and frees the table.

The webhook confirms the booking, not the guest's return to the site, because people close tabs. Repeated webhooks have no further effect. If a payment arrives after the hold has lapsed, it has to be refunded or the table claimed again. [docs/DEPOSITS.md](docs/DEPOSITS.md) has the steps.

Each business uses its own Stripe account, so deposits go straight to it. Check whether Stripe UK keeps its fee on refunds: on a £5 deposit it matters.

## Email and text (stand-in)

Cloudflare's free plan can only email addresses you have verified in your account. That is enough to **alert the venue** to new bookings, but not to email guests. Options:

- **Workers Paid, $5/month:** includes 3,000 emails a month. The simplest route.
- **Third-party email provider:** some have free tiers; compare when you get there.
- **Text messages:** always paid per message; check UK rates and sender-name rules when choosing a provider.

Messages go through a single `notify()` function, called after the booking is saved, so a failed message never loses a booking. It already writes each message, and the demo shows them; sending is left to connect. See [docs/NOTIFICATIONS.md](docs/NOTIFICATIONS.md).

## Free tier fit

For **one busy venue**: 300 visitors a day making about 20 API calls each, with every table booked.

| Resource | Free limit | Estimated use |
|---|---|---|
| Worker requests | 100,000/day | ~6,000 (6%) |
| D1 rows read | 5 million/day | under 1 million (20%) |
| D1 rows written | 100,000/day | under 10,000 (10%) |
| D1 storage | 500 MB per database | a few MB a year |
| CPU per request | 10 ms | Should fit: small queries, no server rendering |
| Cron triggers | 5 per account | 1 |
| Static files | Unlimited | — |

Each business has its own allowance, so one venue's traffic never affects another's. A business running several venues on one account shares it, and could fit about 5 this busy.

**The real free-tier risk is a hard stop.** Past 100,000 requests, from a bot for example, the API fails until midnight UTC and nobody can book. A rate-limiting rule helps (one is free, on your own domain). Once a real venue depends on this, $5/month is worth paying to remove that daily cap.

## Security and privacy

- Turnstile, per-IP rate limiting and the per-phone limit deter someone from booking out a room. Without phone verification, a determined person can still use fake numbers; deposits are the strongest fix.
- Collect only name, phone, and optional email, notes and allergies. The nightly job erases these 30 days after the visit. It also replaces the booking's ID and reference and clears the link's hash and the payment ID, because the guest's link, calendar or card could otherwise lead back to them. Only counts are left.
- Cloudflare keeps copies of the database for 7 days on the free plan and 30 on the paid one, so erased details last that much longer there. The privacy notice says so.
- Staff can correct details, and erase them once a booking is finished.
- Guest data stays in each business's own Cloudflare account and nobody else holds it. The business is responsible for it under UK GDPR. The privacy notice at `/privacy` is filled in from `privacy` in the settings, and a real venue stays shut without it. `SETUP.md` lists what the owner has to do.
- Allergies are health data, so they have their own box. They are saved only if the guest ticks to agree, along with when they did, and guests can remove them from their private link. Guests may still type them in the notes, which are shown only to staff.
- Requests are not logged, because the logs would hold visitors' internet addresses. Staff searches are sent in the request body, not the address. Errors are still logged.
- D1 can be restored to any point in the last 7 days on the free plan. Staff should also print or save the evening's list before service, in case the internet fails.

## What is next

1. **Finish trying it on Cloudflare:** the [demo is live](https://table-bookings.ehsanr-web.workers.dev). The deploy button was tested from start to finish on 29 December 2026. Pull request previews and the staff login are still to be tested.
2. **Test the agent kit:** give several agents the same plain-English requests and compare the results. Try the embed on a WordPress site.
3. **Connect payments,** then email, then text.
4. **First real venue,** then the versioned package.

## Decisions

- **Licence: MIT.** The repository must be public for the deploy button. MIT is the simplest choice and lets anyone reuse it, including competitors.
- **Fixed sittings in the demo.** A full room ordering at 19:00 is hard on a kitchen. A venue that finds this can cap arrivals per 30 minutes with flexible starts, or start half the room at 17:30, 19:30 and 21:30.
- **The demo room is a real layout.** The pillars and which tables join were read from a sketch and confirmed by the owner.
