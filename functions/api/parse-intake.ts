// POST /api/parse-intake { text } -> { answers, answer_line, clarify } or { fallback: true }
// Calls OpenAI on our key with Structured Outputs. Falls back to the plain intake on any error
// or after about 4 seconds. Repeat queries are cached; add a per-visitor rate limit on /api/* in Cloudflare.
import { featureOn } from "../_lib/features.ts";
import type { Env } from "../_lib/env.ts";
import { json, readJson } from "../_lib/http.ts";
import { PARSE_SCHEMA, SYSTEM_PROMPT, sanitise, scrubPII } from "../_lib/parse.ts";

const TIMEOUT_MS = 4000;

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
    return json({ fallback: true });
  }
  if (text.length < 8 || !env.OPENAI_API_KEY || !featureOn(env, "AI_SEARCH")) return json({ fallback: true });

  const cache = (globalThis as any).caches?.default as Cache | undefined;
  const cacheKey = new Request(`https://cache.internal/parse/${await sha256(text.toLowerCase())}`);
  const hit = await cache?.match(cacheKey);
  if (hit) return json(await hit.json());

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
    const parsed = sanitise(JSON.parse(content)); // anything failing the schema throws and falls back
    const body = { ...parsed, fallback: false };
    if (cache) waitUntil(cache.put(cacheKey, new Response(JSON.stringify(body), { headers: { "cache-control": "max-age=86400" } })));
    return json(body);
  } catch (e) {
    console.error("parse-intake fallback:", (e as Error).message);
    return json({ fallback: true });
  }
};
