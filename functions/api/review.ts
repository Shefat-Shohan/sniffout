// GET  /api/review?t=<token> | ?trainer=<slug>   who the review is for
// POST /api/review  { t | trainer, problem_code, format, sessions, outcome, would_rehire, value_rating, text }
// Reviews from our matches are "verified", from a trainer's invite link "invited", otherwise "unverified".
// Every review waits for ops moderation.
import { requireFeature } from "../_lib/features.ts";
import type { Env } from "../_lib/env.ts";
import { db, eq, insert, update } from "../_lib/db.ts";
import { HttpError, handleError, json, readJson } from "../_lib/http.ts";
import { OPTIONS } from "../_lib/intake.ts";

async function resolve(env: Env, token: string | null, slug: string | null) {
  if (token) {
    const [inv] = await db<any[]>(env, `review_invites?token=${eq(token)}&select=id,kind,trainer_id,intake_id,used_at,trainers(slug,business_name)`);
    if (!inv) throw new HttpError(404, "This review link isn't valid.");
    if (inv.kind === "match" && inv.used_at) throw new HttpError(410, "You've already left a review with this link. Thank you!");
    return { trainerId: inv.trainer_id as string, trainer: inv.trainers, invite: inv, verification: inv.kind === "match" ? "verified" : "invited" };
  }
  if (slug) {
    const [t] = await db<any[]>(env, `trainers?slug=${eq(slug)}&publish_status=eq.published&select=id,slug,business_name`);
    if (!t) throw new HttpError(404, "We couldn't find that trainer.");
    return { trainerId: t.id as string, trainer: t, invite: null, verification: "unverified" };
  }
  throw new HttpError(400, "Missing review link.");
}

const int = (v: unknown, lo: number, hi: number) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : null);

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    requireFeature(env, "REVIEWS");
    const u = new URL(request.url).searchParams;
    const r = await resolve(env, u.get("t"), u.get("trainer"));
    return json({ business_name: r.trainer.business_name, slug: r.trainer.slug, verification: r.verification });
  } catch (e) {
    return handleError(e);
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    requireFeature(env, "REVIEWS");
    const b = await readJson(request);
    if (typeof b.website === "string" && b.website) return json({ ok: true }); // honeypot
    const r = await resolve(env, typeof b.t === "string" ? b.t : null, typeof b.trainer === "string" ? b.trainer : null);
    const outcome = String(b.outcome);
    if (!["much_better", "somewhat_better", "no_change", "worse"].includes(outcome)) throw new HttpError(400, "How is it now?");
    if (typeof b.would_rehire !== "boolean") throw new HttpError(400, "Would you hire this trainer again?");
    const problem = (OPTIONS.problems as readonly string[]).includes(String(b.problem_code)) ? String(b.problem_code) : null;
    if (!problem) throw new HttpError(400, "Which problem did you work on?");
    const format = (OPTIONS.format as readonly string[]).includes(String(b.format)) && b.format !== "any" ? String(b.format) : null;
    const text = typeof b.text === "string" ? b.text.trim().slice(0, 2000) : "";
    await insert(env, "reviews", {
      trainer_id: r.trainerId, intake_id: r.invite?.intake_id ?? null, problem_code: problem, format,
      sessions: int(b.sessions, 1, 199), outcome, would_rehire: b.would_rehire, value_rating: int(b.value_rating, 1, 5),
      text: text || null, verification: r.verification, status: "pending",
    }, "id");
    if (r.invite?.kind === "match") await update(env, "review_invites", `id=${eq(r.invite.id)}`, { used_at: new Date().toISOString() });
    return json({ ok: true });
  } catch (e) {
    return handleError(e);
  }
};
