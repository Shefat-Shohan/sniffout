// Ops API for the ops panel (/ops). Every route needs a signed-in member of ops_users.
//   GET  /api/ops/intakes?status=new        intake queue
//   GET  /api/ops/intake?id=                 one intake with ranked suggestions and exclusions
//   POST /api/ops/send                       send chosen matches (owner + trainer emails)
//   POST /api/ops/no-match                   reply that we're still searching / no match
//   GET  /api/ops/queue                      verification queue (draft profiles)
//   POST /api/ops/publish                    publish, hide or remove a profile
//   GET  /api/ops/reviews  POST /api/ops/review         moderate reviews
//   GET  /api/ops/claims   POST /api/ops/claim          approve phone claims
//   GET  /api/ops/requests POST /api/ops/request        corrections and removals
//   GET  /api/ops/stats                      gate metrics
import type { Env } from "../../_lib/env.ts";
import { requireOps } from "../../_lib/auth.ts";
import { db, eq, insert, rpc, update } from "../../_lib/db.ts";
import { HttpError, handleError, json, readJson, siteUrl } from "../../_lib/http.ts";
import { loadCandidates } from "../../_lib/candidates.ts";
import { rankCandidates, widenSuggestions, type MatchIntake } from "../../_lib/matching.ts";
import { assessSeverity } from "../../_lib/severity.ts";
import { answerSummary } from "../../_lib/summary.ts";
import { previewRefs, previewSecret } from "../../_lib/preview.ts";
import { ownerMatchesEmail, sendEmail, simpleEmail, trainerLeadEmail } from "../../_lib/email.ts";
import { approveClaim } from "../../_lib/claims.ts";

type Ctx = EventContext<Env, string, Record<string, unknown>>;

export const onRequest: PagesFunction<Env> = async (ctx) => {
  try {
    const ops = await requireOps(ctx.request, ctx.env);
    const route = `${ctx.request.method} ${new URL(ctx.request.url).pathname.replace(/^\/api\/ops\/?/, "")}`;
    const handler = ROUTES[route];
    if (!handler) throw new HttpError(404, "Unknown ops route.");
    return await handler(ctx as Ctx, ops);
  } catch (e) {
    return handleError(e);
  }
};

type Handler = (ctx: Ctx, ops: { id: string; name: string; email: string }) => Promise<Response>;
const q = (ctx: Ctx, k: string) => new URL(ctx.request.url).searchParams.get(k);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

const ROUTES: Record<string, Handler> = {
  "GET intakes": async ({ env, request }) => {
    const status = new URL(request.url).searchParams.get("status") || "new";
    const rows = await db(env, `intakes?select=id,created_at,status,severity_level,vet_note,problems,zip,owner_name,traffic_source,variant,replied_at,metros(slug),matches(count)&status=${eq(status)}&order=created_at.asc&limit=200`);
    return json(rows);
  },

  "GET intake": async (ctx) => {
    const id = q(ctx, "id");
    if (!id) throw new HttpError(400, "Missing id.");
    const [intake] = await db<any[]>(ctx.env, `intakes?id=${eq(id)}&select=*,lat,lng,metros(slug,name),matches(*,trainers(slug,business_name))`);
    if (!intake) throw new HttpError(404, "No such intake.");
    const a = intake.answers;
    const mi: MatchIntake = {
      problems: intake.problems, severity_level: intake.severity_level, format: a.format, method: a.method, budget: a.budget,
      travel_miles: intake.travel_miles ?? a.travel_miles, timing: a.timing, lat: intake.lat, lng: intake.lng,
    };
    const candidates = await loadCandidates(ctx.env, intake.metro_id);
    const { eligible, excluded } = rankCandidates(mi, candidates);
    const slim = (t: any) => ({ id: t.id, slug: t.slug, business_name: t.business_name, plan: t.plan, leads_this_month: t.leads_this_month, phone: t.phone });

    // The owner saw anonymous refs before submitting; turn them back into slugs so ops can see where
    // their picks differ from what was shown and hearted. A ref with no match (the trainer was
    // unpublished since, or the key changed) is only counted.
    let preview: { shown: string[]; liked: string[]; unresolved: number; level: number | null; eligible: number | null } | null = null;
    const shownRefs: string[] = Array.isArray(a.preview_shown) ? a.preview_shown : [];
    const likedRefs: string[] = Array.isArray(a.liked) ? a.liked : [];
    if (shownRefs.length) {
      const secret = previewSecret(ctx.env);
      const refs = secret ? await previewRefs(secret, candidates.map((c) => c.slug)) : new Map<string, string>();
      const slugOf = new Map([...refs].map(([slug, ref]) => [ref, slug]));
      const resolve = (xs: string[]) => xs.map((r) => slugOf.get(r)).filter((s): s is string => !!s);
      const shown = resolve(shownRefs);
      preview = { shown, liked: resolve(likedRefs), unresolved: shownRefs.length - shown.length, level: a.preview_level ?? null, eligible: a.preview_eligible ?? null };
    }

    return json({
      intake,
      summary: answerSummary({ ...a, travel_miles: mi.travel_miles }),
      preview,
      sources: a.sources ?? {},
      bite_detail: a.bite_detail ?? null,
      notes: a.notes ?? null,
      owner_words: a.owner_words ?? null,
      ai_risk: a.ai_risk ?? null,
      ai_risk_reason: (a.severity_reasons ?? []).find((r: string) => r.startsWith("raised by description:")) ?? null,
      location_known: mi.lat != null,
      eligible: eligible.slice(0, 15).map((s) => ({ ...slim(s.trainer), score: s.score, parts: s.parts, distance_miles: s.distance_miles, reason_text: s.reason_text })),
      excluded: excluded.filter((e) => e.trainer.specialties.some((s) => mi.problems.includes(s.problem_code))).map((e) => ({ ...slim(e.trainer), reasons: e.reasons })),
      widen: eligible.length < 3 ? widenSuggestions(mi, excluded) : [],
    });
  },

  "POST send": async ({ env, request }, ops) => {
    const b = await readJson(request);
    const intakeId = str(b.intake_id);
    const picks = Array.isArray(b.picks) ? (b.picks as any[]).slice(0, 3) : [];
    if (!intakeId || !picks.length) throw new HttpError(400, "Choose at least one trainer.");
    const [intake] = await db<any[]>(env, `intakes?id=${eq(intakeId)}&select=*`);
    if (!intake) throw new HttpError(404, "No such intake.");
    if (intake.status === "sent") throw new HttpError(409, "Matches were already sent for this intake.");

    const now = new Date().toISOString();
    await insert(env, "matches", picks.map((p, i) => ({
      intake_id: intakeId, trainer_id: str(p.trainer_id), rank: i + 1, score: typeof p.score === "number" ? p.score : null,
      reason_text: str(p.reason_text).slice(0, 90) || null, ops_note: str(p.ops_note) || null, sent_at: now,
    })));

    const candidates = await loadCandidates(env, intake.metro_id);
    const byId = new Map(candidates.map((c) => [c.id, c]));
    const site = siteUrl(env, request);
    const chosen = picks.map((p) => ({ p, t: byId.get(str(p.trainer_id)) })).filter((x) => x.t);
    const status = { accepting: "Accepting new clients", waitlist: "Waitlist", full: "Full" } as const;

    const owner = ownerMatchesEmail(env, site, {
      name: intake.owner_name,
      note: str(b.message) || null,
      notices: assessSeverity(intake.answers).notices.map((n) => n.text),
      matches: chosen.map(({ p, t }) => {
        const session = t!.prices.filter((x) => x.item === "session" && x.all_in).sort((a, b) => a.amount_cents - b.amount_cents)[0];
        return {
          business_name: t!.business_name, slug: t!.slug, reason_text: str(p.reason_text), phone: t!.phone, website: t!.website,
          price: session ? `$${Math.round(session.amount_cents / 100)} a session, all-in` : null,
          openings: t!.availability ? status[t!.availability.status] : null,
        };
      }),
    });
    await sendEmail(env, { to: intake.owner_email, replyTo: env.OPS_EMAIL, ...owner });

    const summary = answerSummary(intake.answers);
    for (const { t } of chosen) {
      if (!t!.email) continue;
      const lead = trainerLeadEmail(env, site, { business_name: t!.business_name, owner: { name: intake.owner_name, email: intake.owner_email, phone: intake.owner_phone }, summary });
      await sendEmail(env, { to: t!.email, replyTo: intake.owner_email, ...lead });
    }

    await update(env, "intakes", `id=${eq(intakeId)}`, { status: "sent", replied_at: now, ops_note: str(b.ops_note) || intake.ops_note });
    return json({ ok: true, sent_to: chosen.map(({ t }) => t!.business_name), sent_by: ops.name });
  },

  "POST no-match": async ({ env, request }) => {
    const b = await readJson(request);
    const intakeId = str(b.intake_id);
    const [intake] = await db<any[]>(env, `intakes?id=${eq(intakeId)}&select=*`);
    if (!intake) throw new HttpError(404, "No such intake.");
    const msg = str(b.message) || "We searched by hand and couldn't find a trainer who is a good fit near you right now. We'll keep looking and email you if one becomes available.";
    const email = ownerMatchesEmail(env, siteUrl(env, request), { name: intake.owner_name, matches: [], notices: assessSeverity(intake.answers).notices.map((n) => n.text), note: msg });
    await sendEmail(env, { to: intake.owner_email, replyTo: env.OPS_EMAIL, ...email });
    await update(env, "intakes", `id=${eq(intakeId)}`, { status: "no_match", replied_at: new Date().toISOString() });
    return json({ ok: true });
  },

  "GET queue": async ({ env }) =>
    json(await db(env, "verification_queue?select=*&order=completeness.desc,updated_at.asc&limit=300")),

  "POST publish": async ({ env, request }, ops) => {
    const b = await readJson(request);
    const status = str(b.status);
    if (!["published", "hidden", "removed", "draft"].includes(status)) throw new HttpError(400, "Unknown status.");
    try {
      await rpc(env, "ops_set_publish", { tid: str(b.trainer_id), status, who: `ops:${ops.name}` });
    } catch (e) {
      throw new HttpError(400, String((e as Error).message).replace(/^.*?"message":"([^"]+)".*$/, "$1"));
    }
    return json({ ok: true });
  },

  "GET reviews": async ({ env }) =>
    json(await db(env, "reviews?select=*,trainers(slug,business_name)&status=eq.pending&order=created_at.asc")),

  "POST review": async ({ env, request }) => {
    const b = await readJson(request);
    const status = str(b.status);
    if (!["published", "rejected"].includes(status)) throw new HttpError(400, "Unknown status.");
    await update(env, "reviews", `id=${eq(str(b.id))}`, { status });
    return json({ ok: true });
  },

  "GET claims": async ({ env }) =>
    json(await db(env, "claim_requests?select=*,trainers(slug,business_name,phone,email,website)&status=eq.pending&order=created_at.asc")),

  "POST claim": async ({ env, request }, ops) => {
    const b = await readJson(request);
    const [req] = await db<any[]>(env, `claim_requests?id=${eq(str(b.id))}&select=*`);
    if (!req || req.status !== "pending") throw new HttpError(404, "No pending claim with that id.");
    if (b.approve === true) await approveClaim(env, req.trainer_id, req.user_id, req.id, `ops:${ops.name}`);
    else await update(env, "claim_requests", `id=${eq(req.id)}`, { status: "rejected", decided_at: new Date().toISOString(), decided_by: `ops:${ops.name}` });
    return json({ ok: true });
  },

  "GET requests": async ({ env }) =>
    json(await db(env, "trainer_requests?select=*,trainers(slug,business_name)&status=eq.open&order=created_at.asc")),

  "POST request": async ({ env, request }) => {
    const b = await readJson(request);
    const status = str(b.status);
    if (!["done", "rejected"].includes(status)) throw new HttpError(400, "Unknown status.");
    const [row] = await update<any>(env, "trainer_requests", `id=${eq(str(b.id))}`, { status, done_at: new Date().toISOString() });
    if (row?.email && str(b.reply)) await sendEmail(env, { to: row.email, ...simpleEmail(env, "About your profile request", [str(b.reply)]) });
    return json({ ok: true });
  },

  // Gate metrics (build plan, goals): pilots paid, reply within 48 hours, consults and clients won, AI search test.
  "GET stats": async ({ env }) => {
    const [matches, intakes, pilots, starts] = await Promise.all([
      db<any[]>(env, "matches?select=sent_at,trainer_replied_at,consult_happened,client_won&sent_at=not.is.null"),
      db<any[]>(env, "intakes?select=status,variant,traffic_source,created_at"),
      db<any[]>(env, "pilots?select=offer,paid_at"),
      db<any[]>(env, "intake_starts?select=variant,count"),
    ]);
    const within48 = matches.filter((m) => m.trainer_replied_at && new Date(m.trainer_replied_at).getTime() - new Date(m.sent_at).getTime() <= 48 * 3_600_000).length;
    const by = <T,>(xs: T[], k: (x: T) => string) => xs.reduce<Record<string, number>>((acc, x) => ((acc[k(x)] = (acc[k(x)] ?? 0) + 1), acc), {});
    const started = starts.reduce<Record<string, number>>((acc, s) => ((acc[s.variant] = (acc[s.variant] ?? 0) + s.count), acc), {});
    const completed = by(intakes, (i) => i.variant);
    return json({
      intakes: { total: intakes.length, by_status: by(intakes, (i) => i.status), by_source: by(intakes, (i) => i.traffic_source ?? "unknown") },
      matches: {
        sent: matches.length,
        replied_within_48h_pct: matches.length ? Math.round((100 * within48) / matches.length) : null,
        consults: matches.filter((m) => m.consult_happened).length,
        clients_won: matches.filter((m) => m.client_won).length,
      },
      pilots: { signed: pilots.length, paid: pilots.filter((p) => p.paid_at).length, by_offer: by(pilots, (p) => p.offer) },
      ai_search_test: Object.fromEntries(["plain", "ai"].map((v) => [v, { started: started[v] ?? 0, completed: completed[v] ?? 0, completion_pct: started[v] ? Math.round((100 * (completed[v] ?? 0)) / started[v]) : null }])),
    });
  },
};
