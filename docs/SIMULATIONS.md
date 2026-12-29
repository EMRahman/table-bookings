# Simulation log

What `npm run simulate` does, and the results so far. Add new runs under [Runs](#runs).

**Summary:** seven full runs on 29 December 2026, with 6,270 simulated guests in total. No table was double booked, and every guest was told the truth about their booking. All of this was on one computer, not on Cloudflare.

## What happens in a run

Three venues run side by side: the one in `venue/`, and the bar and café examples. Each gets a throwaway copy of the system with its own empty database, so your own data is never touched.

1. **A rush.** 50 guests ask for the same table at the same moment.
2. **An ordinary stretch, sped up.** Guests browse, pick a table and book, many at a time. Some swap tables, walk away, cancel, press Confirm twice, or back out of paying a deposit. Meanwhile three staff seat people, mark no-shows, move bookings, add walk-ins, and block tables or close the venue.
3. **One visitor pressing far too fast.** 60 requests at once from one address.
4. **The check.** The site is stopped and the database is read directly.

## What is checked

- No two bookings share a table at the same time. This is worked out from the bookings themselves, not from the locks that are meant to prevent it.
- The locks match the bookings exactly, with none missing or left over.
- Everyone told "booked" is in the database, and nobody else is.
- Every group fits its table, and walk-in tables are not booked online.
- On deposit days, no online booking is confirmed without the right deposit.
- The limits on bookings per phone number and arrivals per half hour hold.
- The site never answers with a server error, and the per-visitor limit steps in.

Bookings that staff changed are left out of some of these checks, because staff are allowed to override the rules. The double-booking check covers every booking.

## Runs

All on 29 December 2026, on one Mac, with Node 26.11.1 and Wrangler 4.177.0. The booking code was the same throughout.

| Run | Guests per venue | At once | Booked: restaurant / bar / café | Requests | 95% answered within: restaurant / bar / café | Problems |
|---|---|---|---|---|---|---|
| 1 | 120 | 25 | 79 / 76 / 71 | 2,466 | 165 / 157 / 4,157 ms (see below) | None |
| 2 | 120 | 25 | 88 / 75 / 77 | 2,497 | 165 / 156 / 219 ms | None |
| 3 | 400 | 50 | 179 / 156 / 153 | 6,784 | 312 / 293 / 341 ms | None |
| 4 | 400 | 50 | 173 / 153 / 160 | 6,772 | 313 / 290 / 340 ms | None |
| 5 | 400 | 50 | 179 / 146 / 151 | 6,784 | 294 / 292 / 338 ms | None |
| 6 | 400 | 50 | 182 / 148 / 156 | 6,898 | 294 / 291 / 333 ms | None |
| 7 | 250 | 25 | 143 / 139 / 136 | 4,554 | 165 / 154 / 222 ms | None |

- **Rush:** exactly 1 of the 50 guests got the table, in all 21 rushes (three venues, seven runs).
- **Per-visitor limit:** it stepped in every time. In the four runs where the exact figure was kept (1, 3, 4 and 7), 40 of the 60 rapid requests were turned away at each venue.
- **Guests who did not book** mostly found nothing free, because most of them want the same few days. The rest were refused correctly, walked away or backed out of paying.
- **"Booked"** includes guests who cancelled afterwards.

### Does the simulator notice a double booking?

Yes. In a throwaway copy, the database rule that prevents double bookings was removed and 60 guests were sent through. The run failed and listed the clashes, starting with table 10. Without this, "no problems" would prove little.

### The slow answers in runs 1, 3 and 4

Some requests in these runs took two to four seconds. The simulator was the cause, not the booking system: when one venue finished, reading its database froze the whole simulator, including the clock timing the others. Extra timers showed the simulator itself stopping at the same moments. It was fixed after run 4, and no request has taken over 1.5 seconds since.

## What this does not show

- **Speed on Cloudflare.** These times are for a local database with three venues sharing one computer. Expect different figures.
- **Holds running out after 10 minutes.** Runs are too short. The automated tests cover it by moving the clock.
- **Real payments, texts, staff login or the "are you human" check.** Payments are pretend, and the rest are off in the demo.

## Running it again

```sh
npm run simulate                                  # 250 guests per venue, 25 at once
npm run simulate -- --guests 400 --at-once 50     # as in runs 3 to 6
```

It takes well under a minute. Choices are random, so the figures differ each time, but the last line should always say there were no double bookings. The command fails if anything is wrong. Never point it at a live site.
