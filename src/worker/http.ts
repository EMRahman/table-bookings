export class Problem extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

export async function readBody(request: Request): Promise<Record<string, unknown>> {
  // A JSON content type cannot be sent across sites without the browser asking first.
  if (!request.headers.get("content-type")?.startsWith("application/json")) throw new Problem(415, "bad_request", "Send JSON.");
  const text = await request.text();
  if (text.length > 10_000) throw new Problem(413, "bad_request", "That is too much data.");
  try {
    const body: unknown = JSON.parse(text);
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch { /* fall through */ }
  throw new Problem(400, "bad_request", "That request could not be read.");
}

export function text(body: Record<string, unknown>, field: string, max: number): string | null {
  const value = body[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > max) throw new Problem(400, "bad_request", `Please check the ${field}: it can be up to ${max} characters.`);
  return value.trim() || null;
}

export function whole(body: Record<string, unknown>, field: string, min: number, max: number): number {
  const value = body[field];
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new Problem(400, "bad_request", `${field} must be a whole number from ${min} to ${max}.`);
  return value;
}
