import { createExecutionContext, createScheduledController, env, waitOnExecutionContext } from "cloudflare:test";
import { vi } from "vitest";
import worker from "../../src/worker/index.ts";
import { venue } from "../../src/generated/venue.ts";
import type { Env } from "../../src/worker/env.ts";
import { forgetPrepared, prepareDatabase } from "../../src/worker/schema.ts";

export const ORIGIN = "https://book.example.com";
export const db = (env as unknown as Env).DB!;
export const demo = env as unknown as Env;
export const live: Env = { ...demo, DEMO_MODE: "false", TURNSTILE_SITE_KEY: "site", TURNSTILE_SECRET_KEY: "secret", ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com", ACCESS_AUD: "aud" };

/** The example venue has none, because a real venue must give its own. */
export const PRIVACY = { legalName: "Test Ltd", address: "1 High Street", email: "privacy@test.example" };
venue.settings.privacy = PRIVACY;

/** Thursday 14 January 2027, 12:00 in London. Friday has no deposit; Saturday does. */
export const NOON = Date.parse("2027-01-14T12:00:00Z");
export const THU = "2027-01-14";
export const FRI = "2027-01-15";
export const SAT = "2027-01-16";

export function setClock(ms = NOON): void {
  vi.useFakeTimers({ toFake: ["Date"], now: ms });
}

/** An empty diary. One cancelled row stops the demo adding its made-up bookings. */
export async function emptyDiary(): Promise<void> {
  await db.batch(["table_claims", "bookings", "schema_version"].map((t) => db.prepare(`DROP TABLE IF EXISTS ${t}`)));
  forgetPrepared();
  await prepareDatabase(demo, db);
}

export interface Reply { status: number; body: any; headers: Headers }

export async function call(path: string, options: { body?: unknown; secret?: string; env?: Env; headers?: Record<string, string> } = {}): Promise<Reply> {
  const ctx = createExecutionContext();
  const request = new Request(ORIGIN + path, {
    method: options.body === undefined ? "GET" : "POST",
    headers: {
      ...(options.body === undefined ? {} : { "Content-Type": "application/json", Origin: ORIGIN }),
      ...(options.secret ? { Authorization: `Bearer ${options.secret}` } : {}),
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const response = await worker.fetch(request as Request<unknown, IncomingRequestCfProperties>, options.env ?? demo, );
  await waitOnExecutionContext(ctx);
  const text = await response.text();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch { /* a page */ }
  return { status: response.status, body, headers: response.headers };
}

export const nightly = (e: Env = demo) => worker.scheduled(createScheduledController({ scheduledTime: Date.now() }), e);

export const hold = (over: Record<string, unknown> = {}, e?: Env) => call("/api/holds", { body: { date: FRI, start: 1140, unit: "11+12", party: 8, ...over }, env: e });
export const guest = (n = 1) => ({ name: `Guest ${n}`, phone: `07700 900${String(n).padStart(3, "0")}` });
export const confirm = (h: Reply, who: Record<string, unknown> = guest(), e?: Env) => call(`/api/bookings/${h.body.id}/confirm`, { body: who, secret: h.body.secret, env: e });

export async function book(over: Record<string, unknown> = {}, n = 1): Promise<Reply & { id: string; secret: string }> {
  const h = await hold(over);
  if (h.status !== 201) throw new Error(JSON.stringify(h.body));
  const reply = await confirm(h, guest(n));
  if (reply.status !== 200) throw new Error(JSON.stringify(reply.body));
  return { ...reply, id: h.body.id, secret: h.body.secret };
}

export const claims = async () => (await db.prepare("SELECT COUNT(*) AS n FROM table_claims").first<{ n: number }>())!.n;
export const statusOf = async (id: string) => (await db.prepare("SELECT status, deposit_status FROM bookings WHERE id = ?").bind(id).first<{ status: string; deposit_status: string }>())!;
