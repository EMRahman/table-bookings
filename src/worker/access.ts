// Cloudflare Access protects one exact address, so the Worker checks the sign-in again
// itself. Without this, another address for the same Worker would skip the login.
import { createRemoteJWKSet, jwtVerify } from "jose";
import { hasAccess, isDemo, type Env } from "./env.ts";
import { Problem } from "./http.ts";

let keys: { domain: string; set: ReturnType<typeof createRemoteJWKSet> } | null = null;

export interface Staff {
  /** The public demo has no login, so guest details are hidden from whoever opens it. */
  hideDetails: boolean;
}

export async function requireStaff(request: Request, env: Env): Promise<Staff> {
  if (!hasAccess(env)) {
    if (isDemo(env) && !env.ACCESS_AUD && !env.ACCESS_TEAM_DOMAIN) return { hideDetails: true };
    throw new Problem(403, "staff_locked", "The staff page is locked until staff login is set up.");
  }
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) throw new Problem(403, "sign_in", "Please sign in to use the staff page.");
  const domain = env.ACCESS_TEAM_DOMAIN!.trim().replace(/^(https?:\/\/)?/, "https://").replace(/\/+$/, "");
  if (keys?.domain !== domain) keys = { domain, set: createRemoteJWKSet(new URL(`${domain}/cdn-cgi/access/certs`)) };
  try {
    await jwtVerify(token, keys.set, { issuer: domain, audience: env.ACCESS_AUD!.trim(), algorithms: ["RS256"] });
    return { hideDetails: false };
  } catch {
    throw new Problem(403, "sign_in", "Your sign-in could not be confirmed. Reload the page to sign in again.");
  }
}
