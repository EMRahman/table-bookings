import { venue } from "../generated/venue.ts";
import { addDays, venueNow } from "../shared/time.ts";
import { tradingToday } from "../shared/rules.ts";
import { requireStaff } from "./access.ts";
import { fillDemo } from "./diary.ts";
import { isDemo, type Env } from "./env.ts";
import { guestApi, siteStatus } from "./guest.ts";
import { json, Problem } from "./http.ts";
import { stripeWebhook } from "./payments.ts";
import { prepareDatabase } from "./schema.ts";
import { staffApi } from "./staff.ts";
import { cleanUp, purgeDemo } from "./store.ts";

const PRIVATE_PAGE = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};

async function staffPage(request: Request, env: Env): Promise<Response> {
  let page = "/staff";
  let status = 200;
  try {
    await requireStaff(request, env);
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    page = "/locked"; // lists what is still missing, and nothing about bookings
    status = 403;
  }
  const asset = await env.ASSETS.fetch(new URL(page, request.url));
  const response = new Response(asset.body, { status: asset.ok ? status : asset.status, headers: asset.headers });
  for (const [name, value] of Object.entries(PRIVATE_PAGE)) response.headers.set(name, value);
  response.headers.delete("ETag");
  return response;
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    try {
      if (!path.startsWith("/api/")) {
        if (/^\/staff(\/|\.html)?$/.test(path)) return await staffPage(request, env);
        return new Response("Not found", { status: 404 });
      }
      if (path === "/api/stripe/webhook" && request.method === "POST") return await stripeWebhook(request, env);
      if (env.DB && path !== "/api/status") await prepareDatabase(env, env.DB);
      const now = Date.now();
      const response = path.startsWith("/api/staff") ? await staffApi(request, env, path, now) : await guestApi(request, env, path, now);
      return response ?? json({ error: { code: "not_found", message: "Not found." } }, 404);
    } catch (error) {
      if (error instanceof Problem) return json({ error: { code: error.code, message: error.message } }, error.status);
      console.error(error);
      return json({ error: { code: "broken", message: "Something went wrong at our end. Please try again." } }, 500);
    }
  },

  async scheduled(controller, env) {
    if (!env.DB) return;
    await prepareDatabase(env, env.DB);
    const now = controller.scheduledTime;
    const today = tradingToday(venue.settings, venueNow(venue.settings.timezone, now));
    await cleanUp(env.DB, today, addDays(today, -(venue.settings.keepDetailsDays ?? 30)), now);
    if (isDemo(env)) {
      // Only rows made in demo mode are wiped, so a real diary cannot be lost this way.
      await purgeDemo(env.DB);
      await fillDemo(env.DB, today, now);
    }
    console.log("Nightly clean-up done", siteStatus(env).missing);
  },
} satisfies ExportedHandler<Env>;
