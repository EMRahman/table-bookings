# Instructions for coding agents

This is a table booking system for one venue. The person asking usually runs the venue and does not write code. Explain things in plain words.

**First-time setup?** Follow [SETUP.md](SETUP.md).

## Rules

- **Edit only `venue/`.** If a request needs more, explain that instead of changing the booking code. The exceptions are in SETUP.md. (If the person says they are developing the booking system itself, the rest of the code is fair game.)
- **Never reuse the ID of a removed table** for a different one. Old bookings still point at it.
- **Always run `npm run check` and look at the picture from `npm run preview`** before proposing a change. Show the owner the picture when tables changed.
- **Ask when a request is unclear**, such as whether new tables can be joined, or whether a deposit is for every booking.
- **Never put guest details, passwords or keys in the repository.**
- Propose changes as a pull request with a short summary, such as "44 to 52 seats from 1 May; two new tables, 16 and 17".

**Same-day changes belong on the staff page, not here:** a broken table, closing tonight, a walk-in. So do requests to correct or erase a guest's details.

## The files

- `venue/settings.json`: hours, length of stay, booking rules, closed dates, deposits, look, and who is responsible for guests' details. Every field is described in `schema/settings.json`.
- `venue/layouts/*.json`: tables, joins and positions. Described in `schema/layout.json`.

Things that are easy to get wrong:

- `stay` **includes** `resetMinutes`. A 120-minute stay with a 15-minute reset means guests are told 1 h 45.
- `party` is the group size a table takes. `quietParty` is the relaxed range, used only once no table meant for that size is free.
- Every join is listed with its own seats, including joins of three. Joined tables must sit side by side. Round tables cannot join.
- Times past midnight belong to the earlier day: `"from": "18:00", "lastStart": "00:30"`.
- Money is in pence: `500` is £5.

## Examples

**"Add two tables for 4 on the terrace from May."** Ask whether they can be joined. Copy the current layout to `layouts/summer.json`, add the tables there with new IDs, and add `{ "from": "2027-05-01", "use": "summer" }` to `layouts`. Ask when summer ends, and add an entry to go back to `main`.

**"Stop taking bookings after 20:30 on Sundays."** Change `lastStart` for the Sunday service. If Sunday shares a service with other days, split it into its own.

**"We're closed on 3 March."** Add `"2027-03-03"` to `closedDates`. If it is today, tell them to use **Close** on the staff page. Either way, bookings already made stay until staff cancel them, so remind them to check.

**"Charge a fiver a head when the races are on at Ascot."** Get the exact dates and confirm them with the owner. Add to `deposits`:

```json
{ "name": "Ascot races", "perPersonMinor": 500, "dates": ["2027-06-15", "2027-06-16"] }
```

It covers every booking on those dates. It comes off the bill, and is kept if they do not turn up or cancel later than `depositRefundHours` before. Bookings already made for those dates are not charged. If payments are not connected yet (`docs/DEPOSITS.md`), warn them that guests will be asked to phone on those days.

**"Give big tables longer."** Add a step to `stay`, such as `{ "maxParty": 4, "minutes": 120 }, { "maxParty": 8, "minutes": 150 }`. With fixed sittings, a stay cannot run into the next one.

## Developing the system itself

`npm run dev`, `npm test`, `npm run typecheck`. `src/shared/rules.ts` runs in the browser and the Worker, so change rules there only. Every database write is in `src/worker/store.ts`, and the primary key on `table_claims` is what prevents double bookings: never work around it. Never put guest details in an address or a log. A new column that holds guest details must be added to `NO_DETAILS` in `store.ts`, or it will never be erased. Never edit a migration that has been deployed. Add a new file and list it in `src/worker/schema.ts`.
