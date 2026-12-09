// POST /api/intake: stores an owner's intake for ops to match by hand (test metro).
// Runs as a Cloudflare Pages Function. Secrets come from Cloudflare settings (or .dev.vars locally).
// Add a Cloudflare rate-limiting rule on /api/* in the dashboard (per-visitor limit).
import { captureInBackground, captureLater } from "../_lib/sentry.ts";
import { assessSeverity } from "../_lib/severity.ts";
import { parseIntake, trafficSource, ValidationError } from "../_lib/intake.ts";

import type { Env } from "../_lib/env.ts";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function supabase(env: Env, path: string, init: RequestInit = {}) {
  const res = await fetch(`${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) throw new Error(`Supabase ${path}: ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil, data }) => {
  if (Number(request.headers.get("content-length") ?? 0) > 20_000) return json({ error: "Request too large." }, 413);
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "Intake is not configured yet." }, 503);

  let parsed;
  try {
    parsed = parseIntake(await request.json());
  } catch (e) {
    const msg = e instanceof ValidationError ? e.message : "Invalid request.";
    return json({ error: msg }, 400);
  }

  // Recomputed here from the answers and the description flag; any level the preview showed is never trusted.
  const severity = assessSeverity({ ...parsed.answers, ai_risk: parsed.extras.ai_risk });
  // Bots that fill the hidden field get the same reply but nothing is stored.
  if (parsed.isBot) return json({ ok: true, level: severity.level, notices: severity.notices });

  try {
    const metroSlug = env.METRO_SLUG || "austin-tx";
    const metros = await supabase(env, `metros?slug=eq.${encodeURIComponent(metroSlug)}&select=id`);
    const [row] = await supabase(env, "intakes?select=id", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        metro_id: metros?.[0]?.id ?? null,
        // The extras live in answers jsonb, so ops calls to assessSeverity(intake.answers) see ai_risk too.
        answers: { ...parsed.answers, ...parsed.extras, requested_trainer: parsed.requestedTrainer, severity_reasons: severity.reasons },
        problems: parsed.answers.problems,
        zip: parsed.answers.zip,
        travel_miles: parsed.answers.travel_miles,
        severity_level: severity.level,
        vet_note: severity.vetNote,
        owner_name: parsed.contact.name,
        owner_email: parsed.contact.email,
        owner_phone: parsed.contact.phone,
        consent: true,
        traffic_source: trafficSource(parsed.utm, parsed.referrer),
        utm: Object.keys(parsed.utm).length ? parsed.utm : null,
        variant: parsed.variant,
      }),
    });

    if (env.RESEND_API_KEY && env.OPS_EMAIL && env.MAIL_FROM) {
      waitUntil(notifyOps(env, row.id, severity.level, parsed.answers.problems, parsed.answers.zip).catch((e) => captureInBackground(data, e)));
    }
    return json({ ok: true, id: row.id, level: severity.level, notices: severity.notices });
  } catch (e) {
    return captureLater(json({ error: "We couldn't save your request." }, 502), e);
  }
};

// Ops alert with no owner contact details (those stay in Supabase).
async function notifyOps(env: Env, id: string, level: number, problems: string[], zip: string) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [env.OPS_EMAIL],
      subject: `New intake (level ${level}) ${zip}`,
      text: `Intake ${id}\nLevel: ${level}\nProblems: ${problems.join(", ")}\nZIP: ${zip}\n\nOpen it in Supabase Studio to match by hand. Reply to the owner within 1 business day.`,
    }),
  });
  if (!res.ok) throw new Error(`Resend: ${res.status} ${await res.text()}`);
}
