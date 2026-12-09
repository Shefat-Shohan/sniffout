// Error reporting to Sentry without the SDK: one envelope POST per error, sent after the response.
// Off unless PUBLIC_SENTRY_DSN is set. The same variable switches on the browser loader (site).
//
// Privacy: we send the error, its stack, the method and the path. Never the query string (it can hold
// check-in or review tokens), request bodies, headers, cookies or IP addresses. Emails and phone
// numbers in error messages are masked first.

export interface SentryEnv {
  PUBLIC_SENTRY_DSN?: string;
}

// Errors behind 5xx responses wait here, under an id carried in a response header, until the /api
// middleware reports them. A header, not the Response object: Pages passes the middleware a copy.
const ERROR_HEADER = "x-sniffout-error-id";
const pending = new Map<string, unknown>();

/** Marks a response as caused by an unexpected error; the middleware reports it after replying. */
export function captureLater(res: Response, err: unknown): Response {
  const id = crypto.randomUUID();
  if (pending.size >= 100) pending.delete(pending.keys().next().value!); // never grows without bound
  pending.set(id, err);
  try {
    res.headers.set(ERROR_HEADER, id);
    return res;
  } catch {
    // Immutable headers (e.g. Response.redirect): copy the response.
    const copy = new Response(res.body, res);
    copy.headers.set(ERROR_HEADER, id);
    return copy;
  }
}

/** Returns the error a response was marked with (once), and the response without the marker. */
export function takeCaptured(res: Response): { err: unknown; res: Response } {
  const id = res.headers.get(ERROR_HEADER);
  if (!id) return { err: undefined, res };
  const err = pending.get(id);
  pending.delete(id);
  const clean = new Response(res.body, res);
  clean.headers.delete(ERROR_HEADER);
  return { err, res: clean };
}

/** For errors after the response (waitUntil work): the middleware puts a reporter in context.data. */
export function captureInBackground(data: Record<string, unknown> | undefined, err: unknown): void {
  console.error(err);
  const fn = data?.captureError;
  if (typeof fn === "function") fn(err);
}

export function parseDsn(dsn: string): { key: string; endpoint: string } | null {
  try {
    const u = new URL(dsn);
    const project = u.pathname.replace(/^\/+|\/+$/g, "");
    if (!u.username || !project) return null;
    return { key: u.username, endpoint: `${u.protocol}//${u.host}/api/${project}/envelope/` };
  } catch {
    return null;
  }
}

export const scrub = (s: string) =>
  s
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/\+?\d[\d\s().-]{8,}\d/g, "[phone]")
    .slice(0, 2000);

interface Frame {
  function?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
  in_app: boolean;
}

/** V8 stack lines ("at fn (file:1:2)") to Sentry frames, oldest call first. */
export function parseStack(stack: string | undefined): Frame[] {
  const frames: Frame[] = [];
  for (const line of (stack ?? "").split("\n").slice(1, 40)) {
    const m = line.match(/^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/);
    if (!m) continue;
    frames.push({ function: m[1], filename: m[2], lineno: +m[3], colno: +m[4], in_app: !/node_modules/.test(m[2]) });
  }
  return frames.reverse();
}

export function environmentFor(url: URL): string {
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return "development";
  return url.hostname.endsWith(".pages.dev") ? "preview" : "production";
}

export function buildEvent(err: unknown, request: Request, now = new Date()) {
  const e = err instanceof Error ? err : new Error(typeof err === "string" ? err : JSON.stringify(err));
  const url = new URL(request.url);
  return {
    event_id: crypto.randomUUID().replace(/-/g, ""),
    timestamp: now.getTime() / 1000,
    platform: "javascript",
    level: "error",
    logger: "pages-functions",
    environment: environmentFor(url),
    transaction: `${request.method} ${url.pathname}`,
    request: { method: request.method, url: `${url.origin}${url.pathname}` },
    tags: { runtime: "cloudflare-pages-functions" },
    exception: { values: [{ type: e.name || "Error", value: scrub(e.message || "Unknown error"), stacktrace: { frames: parseStack(e.stack) } }] },
  };
}

export function envelope(event: ReturnType<typeof buildEvent>, dsn: string, now = new Date()): string {
  return [
    JSON.stringify({ event_id: event.event_id, sent_at: now.toISOString(), dsn }),
    JSON.stringify({ type: "event" }),
    JSON.stringify(event),
  ].join("\n");
}

/** Sends one error to Sentry. Never throws: reporting must not break the request. */
export async function report(env: SentryEnv, err: unknown, request: Request): Promise<void> {
  console.error(err);
  const dsn = env.PUBLIC_SENTRY_DSN;
  const parsed = dsn ? parseDsn(dsn) : null;
  if (!dsn || !parsed) return;
  try {
    const event = buildEvent(err, request);
    const res = await fetch(parsed.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/x-sentry-envelope",
        "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${parsed.key}, sentry_client=sniffout-functions/1.0`,
      },
      body: envelope(event, dsn),
    });
    if (!res.ok) console.error(`Sentry: ${res.status}`);
  } catch (e) {
    console.error("Sentry report failed:", (e as Error).message);
  }
}
