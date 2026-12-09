// POST /api/contact-click { trainer, kind } - anonymous daily count of owners who tapped a trainer's
// phone, website or Google link on a profile. Those owners contact the trainer directly, so this is the
// only trace that a lead came from us. No cookies, no personal data; always answers ok.
import type { Env } from "../_lib/env.ts";
import { rpc } from "../_lib/db.ts";
import { json } from "../_lib/http.ts";

const KINDS = new Set(["phone", "website", "google"]);

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const b = (await request.json()) as { trainer?: unknown; kind?: unknown };
    const slug = typeof b.trainer === "string" ? b.trainer.slice(0, 120) : "";
    const kind = typeof b.kind === "string" ? b.kind : "";
    if (slug && KINDS.has(kind) && env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
      await rpc(env, "count_contact_click", { s: slug, k: kind });
    }
  } catch (e) {
    console.error(e);
  }
  return json({ ok: true });
};
