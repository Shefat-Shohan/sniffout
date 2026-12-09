// POST /api/intake-start { variant } - anonymous daily count of intakes started, per variant,
// so the AI search test can compare completion. No cookies, no personal data.
import type { Env } from "../_lib/env.ts";
import { rpc } from "../_lib/db.ts";
import { json } from "../_lib/http.ts";

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const b = (await request.json()) as { variant?: string };
    const v = b.variant === "ai" ? "ai" : "plain";
    if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) await rpc(env, "count_intake_start", { v });
  } catch (e) {
    console.error(e);
  }
  return json({ ok: true });
};
