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

If changes on GitHub do not reach the site, or Cloudflare says the project is "disconnected from your Git account", the owner opens <https://github.com/settings/installations>, chooses **Configure** next to Cloudflare Workers and Pages, and adds the repository under **Repository access**. Then, in the Worker's **Settings > Builds**, disconnect the repository and connect it again.

## 4. The venue

Ask for the room (a photo or sketch is fine), hours, length of stay, and which tables can be pushed together. Fill in `venue/` following [AGENTS.md](AGENTS.md). Run `npm run check`, show them the picture from `npm run preview`, and open a pull request.

Also:

- Remove the example `deposits` unless they want them **and** will connect payments. Until then those days cannot be booked online.
- Rewrite `src/web/pages/privacy.html` with them. It is a template, not legal advice.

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

## 7. Go live

Change `DEMO_MODE` to `"false"` at the top level of `wrangler.jsonc`, in a pull request. Leave the one inside `previews` as `"true"`. This is the only edit outside `venue/` and the privacy page.

Once deployed, the demo's bookings are removed and `/api/status` should show `"bookingsOpen": true` and an empty `missing` list. If anything is missing, the site stays shut and `/staff` says what is left.

## 8. The website

The owner pastes the two lines from the README where the form should go, or you add them if you have the website's repository. Add the website's address to `embedOn`. If their site builder blocks custom code, use a "Book a table" button that links to the booking address.

## 9. Test it

The owner makes a booking, finds it on the staff page, opens the private link and cancels it.

## Checks before each deploy

`npm run deploy` stops if a change would leave a future booking without its table. For that it needs to read the database, which Cloudflare's automatic builds may not be allowed to do. If the build log says "Could not read the bookings", the owner can edit the build's API token (**My Profile > API Tokens**) and add **Account > D1 > Read**.

Without it, deploys still work. A booking that loses its table shows as "Needs a table" on the staff page.

## Good to know

- **The free plan stops at 100,000 requests a day**, and nobody can book until midnight UTC. Once the venue depends on this, the $5 a month plan removes that limit.
- **Print the evening's list before service**, in case the internet fails.
- Previews of pull requests show made-up bookings and have no database, so trying a change cannot touch the real diary.
