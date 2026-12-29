export interface Env {
  ASSETS: Fetcher;
  /** Missing in pull request previews, which show made-up bookings and save nothing. */
  DB?: D1Database;
  GUEST_LIMITER?: RateLimit;
  DEMO_MODE?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
}

/** Anything except exactly "true" is a real venue, so a typo locks the site, not opens it. */
export const isDemo = (env: Env) => env.DEMO_MODE === "true";
export const hasTurnstile = (env: Env) => !!env.TURNSTILE_SITE_KEY && !!env.TURNSTILE_SECRET_KEY;
export const hasAccess = (env: Env) => !!env.ACCESS_TEAM_DOMAIN && !!env.ACCESS_AUD;
