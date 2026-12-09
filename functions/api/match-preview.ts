// POST /api/match-preview { answers, requested_trainer, ai_risk } -> likely matches before the email step.
// Owner-facing and unauthenticated, so it reads at most 4 KB, never takes contact details, and returns
// only what functions/_lib/preview.ts puts on a card. MATCH_PREVIEW (off | count | anonymous | named,
// default anonymous) lets ops narrow or stop it without a rebuild. The page treats any failure as "no
// preview" and the intake still submits, so errors here never block an owner.
import type { Env } from "../_lib/env.ts";
import { db, eq } from "../_lib/db.ts";
import { featureOn } from "../_lib/features.ts";
import { HttpError, handleError, json, readJson } from "../_lib/http.ts";
import { parseAnswers, ValidationError } from "../_lib/intake.ts";
import { loadCandidatesCached } from "../_lib/candidates.ts";
import { assessSeverity } from "../_lib/severity.ts";
import { captureLater } from "../_lib/sentry.ts";
import { buildPreview, locationOf, matchIntakeFrom, previewMode, previewRefs, previewSecret } from "../_lib/preview.ts";
import { METROS, TEST_METRO } from "../../site/src/lib/config.ts";
import { RISK_FLAGS, type RiskFlag } from "../../site/src/lib/intake-labels.ts";

// Client-only POST replies: never cached, never indexed.
const NOINDEX = { "X-Robots-Tag": "noindex" };
const reply = (data: unknown, status = 200) => json(data, status, NOINDEX);
const noindex = (res: Response) => {
  const copy = new Response(res.body, res);
  copy.headers.set("X-Robots-Tag", "noindex");
  return copy;
};

// The metro's id never changes, so each isolate looks it up once.
const metroIds = new Map<string, string>();
async function metroId(env: Env, slug: string): Promise<string> {
  const known = metroIds.get(slug);
  if (known) return known;
  const [row] = await db<{ id: string }[]>(env, `metros?slug=${eq(slug)}&select=id`);
  // Without an id, loadCandidates would read every metro; fail into the page's fallback instead.
  if (!row?.id) throw new Error(`Metro ${slug} not found`);
  metroIds.set(slug, row.id);
  return row.id;
}

async function zipPoint(env: Env, zip: string): Promise<{ lat: number; lng: number } | null> {
  const [row] = await db<{ zip: string; lat: number | null; lng: number | null }[]>(env, `zip_centroids?zip=${eq(zip)}&select=zip,lat,lng`);
  return row && row.lat != null && row.lng != null ? { lat: row.lat, lng: row.lng } : null;
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const mode = previewMode(env.MATCH_PREVIEW);
    if (mode === "off") return reply({ ok: false, disabled: true });
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return reply({ ok: false, fallback: true });

    // Only the three keys below are read; anything else (contact details included) is ignored.
    const b = await readJson(request, 4096);
    let answers;
    try {
      answers = parseAnswers(b.answers);
    } catch (e) {
      if (e instanceof ValidationError) return reply({ error: e.message }, 400);
      throw e;
    }
    const aiRisk = RISK_FLAGS.includes(b.ai_risk as RiskFlag) ? (b.ai_risk as RiskFlag) : null;
    const requestedSlug = typeof b.requested_trainer === "string" ? b.requested_trainer.trim().slice(0, 120) || null : null;

    // Recomputed here; a level the browser showed is never trusted.
    const severity = assessSeverity({ ...answers, ai_risk: aiRisk });
    const metro = METROS.find((m) => m.slug === (env.METRO_SLUG || TEST_METRO.slug)) ?? TEST_METRO;
    const [id, point] = await Promise.all([metroId(env, metro.slug), zipPoint(env, answers.zip)]);
    const candidates = await loadCandidatesCached(env, id);

    // No key to make refs with means no cards: counts are still useful and give nothing away.
    const secret = previewSecret(env);
    const refs = secret ? await previewRefs(secret, candidates.map((c) => c.slug)) : new Map<string, string>();
    const now = new Date();

    return reply(buildPreview({
      intake: matchIntakeFrom(answers, severity.level, point),
      severity,
      location: locationOf(point, metro),
      candidates,
      requestedSlug,
      mode: secret ? mode : "count",
      now,
      reviewsOn: featureOn(env, "REVIEWS"),
      refOf: (slug) => refs.get(slug) ?? "",
      metroName: metro.name,
    }));
  } catch (e) {
    // Expected errors (too large, not JSON) keep their status and message.
    if (e instanceof HttpError) return noindex(handleError(e));
    return noindex(captureLater(json({ ok: false, fallback: true }, 500), e));
  }
};
