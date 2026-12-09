// Loads published trainers with everything the matching engine needs (service role).
import type { Env } from "./env.ts";
import { db } from "./db.ts";
import type { MatchCandidate } from "./matching.ts";

const SELECT = [
  "id,slug,business_name,website,phone,email,service_radius_miles,publish_status,metro_id,lat,lng,base_area",
  "trainer_formats(format)",
  "trainer_specialties(problem_code,evidence_quote,source)",
  "methods(declared_approach,tools_used)",
  "credentials(type,tier,status)",
  "prices(item,amount_cents,all_in,verified_at)",
  "availability(status,next_opening,checked_in_at)",
  "reviews(problem_code,outcome,status)",
  "trainer_accounts(plan,subscription_status)",
].join(",");

const one = <T>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export async function loadCandidates(env: Env, metroId: string | null, now = new Date()): Promise<(MatchCandidate & { email: string | null })[]> {
  const metroFilter = metroId ? `&metro_id=eq.${metroId}` : "";
  const rows = await db<any[]>(env, `trainers?select=${encodeURIComponent(SELECT)}&publish_status=eq.published${metroFilter}`);
  if (!rows.length) return [];

  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const ids = rows.map((r) => r.id).join(",");
  const sentThisMonth = await db<{ trainer_id: string }[]>(env, `matches?select=trainer_id&sent_at=gte.${monthStart}&trainer_id=in.(${ids})`);
  const replies = await db<{ trainer_id: string; sent_at: string; trainer_replied_at: string }[]>(
    env,
    `matches?select=trainer_id,sent_at,trainer_replied_at&trainer_replied_at=not.is.null&sent_at=not.is.null&trainer_id=in.(${ids})`,
  );

  const leads = new Map<string, number>();
  for (const m of sentThisMonth) leads.set(m.trainer_id, (leads.get(m.trainer_id) ?? 0) + 1);
  const replyHours = new Map<string, number[]>();
  for (const m of replies) {
    const h = (new Date(m.trainer_replied_at).getTime() - new Date(m.sent_at).getTime()) / 3_600_000;
    replyHours.set(m.trainer_id, [...(replyHours.get(m.trainer_id) ?? []), h]);
  }

  return rows.map((r) => {
    const acct = one(r.trainer_accounts) as { plan: string; subscription_status: string } | null;
    return {
      id: r.id,
      slug: r.slug,
      business_name: r.business_name,
      website: r.website,
      phone: r.phone,
      email: r.email,
      lat: r.lat,
      lng: r.lng,
      base_area: r.base_area ?? null,
      service_radius_miles: r.service_radius_miles,
      formats: (r.trainer_formats ?? []).map((f: { format: string }) => f.format),
      specialties: r.trainer_specialties ?? [],
      methods: one(r.methods),
      credentials: r.credentials ?? [],
      prices: r.prices ?? [],
      availability: one(r.availability),
      reviews: (r.reviews ?? []).filter((x: { status: string }) => x.status === "published"),
      plan: acct?.plan === "pro" && acct.subscription_status === "active" ? "pro" : "free",
      leads_this_month: leads.get(r.id) ?? 0,
      median_reply_hours: median(replyHours.get(r.id) ?? []),
      publish_status: r.publish_status,
    };
  });
}

// Per-isolate cache for the owner-facing /match preview, which runs on every answer change. It caps
// Supabase at 3 queries per metro per 5 minutes per isolate. A lead counted in the last few minutes may
// not show yet; ops re-checks everything with loadCandidates() before sending, so the lag is harmless.
const CACHE_MS = 5 * 60_000;
const cache = new Map<string, { at: number; rows: Promise<Candidate[]> }>();
type Candidate = MatchCandidate & { email: string | null };

export function loadCandidatesCached(env: Env, metroId: string, now = new Date()): Promise<Candidate[]> {
  const hit = cache.get(metroId);
  if (hit && now.getTime() - hit.at < CACHE_MS) return hit.rows;
  // The promise is cached, so requests arriving together share one load; a failed load is not kept.
  const rows = loadCandidates(env, metroId, now);
  cache.set(metroId, { at: now.getTime(), rows });
  rows.catch(() => cache.get(metroId)?.rows === rows && cache.delete(metroId));
  return rows;
}
