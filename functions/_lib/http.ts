import { captureLater } from "./sentry.ts";

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });

export class HttpError extends Error {
  // A plain field, not a parameter property: Node's type stripping (used by the tests) can't run those.
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Reads a JSON body with a size cap. */
export async function readJson(request: Request, maxBytes = 20_000): Promise<Record<string, unknown>> {
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) throw new HttpError(413, "Request too large.");
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, "Request too large.");
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
    return v;
  } catch {
    throw new HttpError(400, "Invalid request.");
  }
}

/** Expected errors (HttpError) become their status; anything else is a 500 reported to Sentry. */
export function handleError(e: unknown): Response {
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  return captureLater(json({ error: "Something went wrong." }, 500), e);
}

export const siteUrl = (env: { SITE_URL?: string }, request?: Request) =>
  (env.SITE_URL || (request ? new URL(request.url).origin : "https://example.com")).replace(/\/$/, "");
