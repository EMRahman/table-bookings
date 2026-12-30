import type { SiteStatus } from "../shared/types.ts";
import { $, api, el, fill } from "./dom.ts";

const STEPS = {
  database: "Database: the Worker has no D1 database attached.",
  turnstile: "Bot protection: add TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY.",
  access: "Staff login: turn on Cloudflare Access, then add ACCESS_TEAM_DOMAIN and ACCESS_AUD.",
  privacy: "Privacy notice: add the venue's legal name, address and email under \"privacy\" in venue/settings.json.",
};

const status = await api<SiteStatus>("/api/status");
fill($("main"), ...(status.missing.length
  ? [el("p", {}, "The staff page and online booking stay shut until these are done. SETUP.md explains each one."), el("ul", {}, ...status.missing.map((m) => el("li", {}, STEPS[m])))]
  : [el("p", {}, "Setup is complete, but you are not signed in. Check that Cloudflare Access covers this address, then reload the page.")]));
