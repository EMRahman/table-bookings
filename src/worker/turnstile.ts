import { hasTurnstile, type Env } from "./env.ts";
import { Problem } from "./http.ts";

/** Throws unless the guest passed the bot check. Skipped only where no keys are set (demo). */
export async function requireHuman(env: Env, token: unknown, ip: string): Promise<void> {
  if (!hasTurnstile(env)) return;
  const failed = new Problem(403, "bot_check", "The bot check did not pass. Please try again.");
  if (typeof token !== "string" || !token || token.length > 2048) throw failed;
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token, remoteip: ip }),
  });
  const result = await response.json<{ success?: boolean }>();
  if (result.success !== true) throw failed;
}
