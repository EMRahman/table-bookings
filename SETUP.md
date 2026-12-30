# Setting up a real venue

Written for a coding agent to follow with the owner. People can follow it too.

**Agent, before you start:**

- Go one step at a time. Check each step worked before the next.
- The owner creates accounts, chooses passwords, enters codes and approves permissions. **Never ask for a password, code or key in the chat**, and never put one in a file. The owner pastes keys straight into Cloudflare.
- Advise against signing in to Cloudflare on the computer where you run. You do not need it, and it would give you access to guest details.
- Cloudflare's screens change. If a name here does not match, describe what to look for.

`https://BOOKING-ADDRESS/api/status` lists what is still missing. Use it to check progress.

## 1. GitHub

The owner signs up if needed, confirms their email and turns on two-factor login.

## 2. Cloudflare

The owner creates a free account.

## 3. Deploy

The owner presses **Deploy to Cloudflare** in the README and approves the GitHub connection. Cloudflare copies this repository into their GitHub account and creates the database.

Check: the site opens and shows the demo.

If changes on GitHub do not reach the site, or Cloudflare says the project is "disconnected from your Git account", the owner opens <https://github.com/settings/installations>, chooses **Configure** next to Cloudflare Workers and Pages, and adds the repository under **Repository access** and presses **Save**. The next push then updates the site.

## 4. The venue

Ask for the room (a photo or sketch is fine), hours, length of stay, and which tables can be pushed together. Fill in `venue/` following [AGENTS.md](AGENTS.md). Run `npm run check`, show them the picture from `npm run preview`, and open a pull request.

Also:

- Remove the example `deposits` unless they want them **and** will connect payments. Until then those days cannot be booked online.
- Add `privacy` to `venue/settings.json`: the business's legal name, address and an email someone reads. These appear on the public privacy notice, and bookings stay shut without them.
- Read `/privacy` through with the owner and change anything in `src/web/pages/privacy.html` that is not true for them. It is a starting point, not legal advice.

## 5. Bot protection

In Cloudflare, the owner creates a **Turnstile** widget (managed type) for the exact booking address, without `https://`. Then in the Worker's **Settings > Variables and secrets** they add both as type **Secret**:

- `TURNSTILE_SITE_KEY`
- `TURNSTILE_SECRET_KEY`

Use Secret for all of these: plain variables set in the dashboard are replaced at the next deploy.

## 6. Staff login

**Warn them first:** Cloudflare asks for payment details to set up Access, even on its free plan, and says it does not charge for it.

In **Zero Trust > Access > Applications**, the owner adds a self-hosted application covering two paths on the booking address:

- `/staff*`
- `/api/staff*`

They add a policy that allows only the staff's email addresses. Then they add two more secrets to the Worker:

- `ACCESS_TEAM_DOMAIN`: such as `https://their-team.cloudflareaccess.com`
- `ACCESS_AUD`: the application's audience tag

Check: a private browser window at `/staff` asks for a login, and `/api/staff/day` does not show bookings.

Give each person their own email in the policy, never a shared one, and remove anyone who leaves the same day.

## 7. Go live

First go through [Looking after guests' details](#looking-after-guests-details) with the owner.


Change `DEMO_MODE` to `"false"` at the top level of `wrangler.jsonc`, in a pull request. Leave the one inside `previews` as `"true"`. This is the only edit outside `venue/` and the privacy page.

Once deployed, the demo's bookings are removed and `/api/status` should show `"bookingsOpen": true` and an empty `missing` list. If anything is missing, the site stays shut and `/staff` says what is left.

## 8. The website

The owner pastes the two lines from the README where the form should go, or you add them if you have the website's repository. Add the website's address to `embedOn`. If their site builder blocks custom code, use a "Book a table" button that links to the booking address.

## 9. Test it

The owner makes a booking, finds it on the staff page, opens the private link and cancels it.

## Looking after guests' details

The venue is responsible for its guests' details under UK GDPR. The regulator is the Information Commissioner's Office (ICO), which has [plain advice for small organisations](https://ico.org.uk/for-organisations/advice-for-small-organisations/). This list is not legal advice.

**Before going live, the owner:**

- **Checks the ICO fee.** Most venues taking bookings will probably have to pay it: £52 a year for the smallest, £78 for the next size up (December 2026). The [ICO's site](https://ico.org.uk/for-organisations/data-protection-fee/) has a self-assessment.
- **Keeps a short record** of what is held, why, for how long and who else handles it. The privacy notice covers most of it. Add why "legitimate interests" is fair to guests for the bot check and the limit per phone number.
- **Saves a copy of [Cloudflare's data processing terms](https://www.cloudflare.com/cloudflare-customer-dpa/)** and checks that they apply to their account.
- **Chooses who deals with** requests, complaints and lost details.

**Day to day, staff should know:**

| When | Do this |
|---|---|
| Someone books by phone | Say "our privacy notice is on the booking page". Note allergies only if they agree, and tick the box to say so |
| A guest asks what you hold | Check who they are, find them on the staff page by name, phone or email, and send a copy within a month |
| A guest asks for a correction | **Edit details** on their booking |
| A guest asks to be erased | **Erase details**. An upcoming booking has to be cancelled first. It cannot be undone |
| A guest complains about their details | Confirm you have it within 30 days, look into it, tell them the outcome, and keep a note |
| Details are lost, stolen or seen by the wrong person | Tell the owner at once. If guests could be harmed, the ICO must be told within 72 hours |
| The printed list is finished with | Shred it. It has phone numbers and allergies on it |

- **Do not use booking details for marketing.** That needs a separate opt-in, which this system does not have.
- **After restoring the database from a Cloudflare backup,** erase again anyone who asked to be erased since that backup. The nightly job only repeats the automatic erasing.
- **When you connect payments, texts or email,** add the provider to the privacy notice first.

## Checks before each deploy

`npm run deploy` stops if a change would leave a future booking without its table. For that it needs to read the database, which Cloudflare's automatic builds may not be allowed to do. If the build log says "Could not read the bookings", the owner can edit the build's API token (**My Profile > API Tokens**) and add **Account > D1 > Read**.

Without it, deploys still work. A booking that loses its table shows as "Needs a table" on the staff page.

## Good to know

- **The free plan stops at 100,000 requests a day**, and nobody can book until midnight UTC. Once the venue depends on this, the $5 a month plan removes that limit.
- **Print the evening's list before service**, in case the internet fails. Shred it afterwards.
- Previews of pull requests show made-up bookings and have no database, so trying a change cannot touch the real diary.
