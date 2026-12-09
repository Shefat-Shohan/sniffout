// POST /api/parse-intake { text } -> { fallback: false, answers, answer_line, clarify, risk_flag } or { fallback: true }
// Calls OpenAI on our key with Structured Outputs. Falls back to the plain intake on any error
// or after about 4 seconds. Repeat queries are cached; add a per-visitor rate limit on /api/* in Cloudflare.
// answers never holds bite or household: the owner always taps those (see parse.ts).
import { featureOn } from "../_lib/features.ts";
import type { Env } from "../_lib/env.ts";
import { json, readJson } from "../_lib/http.ts";
import { PARSE_SCHEMA, SYSTEM_PROMPT, sanitise, scrubPII } from "../_lib/parse.ts";
import { fixtureAllowed, ruleParse } from "../_lib/parse-fixture.ts";

const TIMEOUT_MS = 4000;
// Bump when the reply shape changes, so day-old cached replies in the old shape are never served.
const CACHE_VERSION = "v2";

// A reply to one visitor's words: never cached by browsers or proxies, never indexed.
const reply = (body: unknown) => json(body, 200, { "X-Robots-Tag": "noindex" });
const fallback = () => reply({ fallback: true });

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  let text = "";
  try {
    const b = await readJson(request, 4000);
    text = typeof b.text === "string" ? scrubPII(b.text.trim()) : "";
  } catch {
    return fallback();
  }
  if (text.length < 8) return fallback();

  // Local demo with no key: the rule-based stand-in. It ignores AI_SEARCH because fixtureAllowed()
  // already limits it to localhost, and the page decides whether the AI path is shown at all.
  if (fixtureAllowed(env, request)) {
    const delay = Math.max(0, Number(env.PARSE_FIXTURE_DELAY_MS) || 0);
    if (delay) await new Promise((resolve) => setTimeout(resolve, Math.min(delay, TIMEOUT_MS)));
    if (delay >= TIMEOUT_MS) return fallback(); // behaves like the real timeout
    return reply({ fallback: false, ...sanitise(ruleParse(text)) });
  }

  if (!env.OPENAI_API_KEY || !featureOn(env, "AI_SEARCH")) return fallback();

  const cache = (globalThis as any).caches?.default as Cache | undefined;
  const cacheKey = new Request(`https://cache.internal/parse/${CACHE_VERSION}/${await sha256(text.toLowerCase())}`);
  const hit = await cache?.match(cacheKey);
  if (hit) return reply(await hit.json());

  try {
    const model = env.OPENAI_MODEL || "gpt-5-mini";
    // Reasoning models must think as little as possible to answer inside the 4-second budget.
    const reasoning = /^(gpt-5|o\d)/.test(model) ? { reasoning_effort: "minimal" } : {};
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        ...reasoning,
        store: false,
        // No temperature: newer reasoning models reject anything but the default.
        max_completion_tokens: 2000,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: `Owner's description:\n"""${text}"""` },
        ],
        response_format: { type: "json_schema", json_schema: { name: "intake", strict: true, schema: PARSE_SCHEMA } },
      }),
    });
    if (!res.ok) throw new Error(`OpenAI ${res.status}`);
    const data = (await res.json()) as any;
    const content = data?.choices?.[0]?.message?.content;
    const body = { fallback: false, ...sanitise(JSON.parse(content)) }; // anything failing the schema throws and falls back
    if (cache) waitUntil(cache.put(cacheKey, new Response(JSON.stringify(body), { headers: { "cache-control": "max-age=86400" } })));
    return reply(body);
  } catch (e) {
    console.error("parse-intake fallback:", (e as Error).message);
    return fallback();
  }
};
