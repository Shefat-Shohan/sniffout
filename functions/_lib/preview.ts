// Likely matches on /match before the email step (POST /api/match-preview). Pure, so it is unit-tested:
// the handler loads the data and passes it in, as ops does with matching.ts.
//
// What an owner may see before they submit is deliberately less than a public profile shows:
// - no phone, email, website, coordinates, score or plan, and no slug unless the trainer is named;
// - anonymous cards by default ("Certified behaviour consultant · Cedar Park"), named only in named mode
//   or for the trainer the owner came from;
// - whole-mile distances and the public base_area only (many trainers work from home);
// - count only for level 3, an unknown ZIP or a ZIP outside the metro, so the most sensitive cases meet
//   no trainer before ops has looked.
// Ops still picks and emails the final 3 by hand; the page says so.
import { FRESHNESS, problemLabel, type Metro } from "../../site/src/lib/config.ts";
import { avatarColour, initials } from "../../site/src/lib/format.ts";
import { isPriceStale, median, type Price } from "../../site/src/lib/trainers.ts";
import type { Notice, Severity } from "../../site/src/lib/severity.ts";
import {
  haversineMiles, hardFilters, isBehaviourPro, rankCandidates, reasonLine, widenOptions,
  type MatchCandidate, type MatchIntake, type WidenOption,
} from "./matching.ts";
import type { IntakeAnswers } from "./intake.ts";
import { hmacHex } from "./tokens.ts";

export type PreviewMode = "off" | "count" | "anonymous" | "named";
export type PreviewLocation = "ok" | "unknown" | "outside_metro";
export type Fit = "good" | "check" | "not_fit" | "redirected";

export interface Card {
  ref: string;
  requested: boolean;
  slug?: string; // only on named cards
  name: string | null;
  headline: string;
  initials: string | null;
  colour: string | null;
  reason: string;
  distance_miles: number | null;
  price: { text: string; all_in: boolean; checked: string | null } | null;
  opening: { status: "accepting" | "waitlist"; next_opening: string | null } | null;
  credential: { type: string; tier: string } | null;
  outcomes: { count: number; much_better_pct: number } | null;
  formats: string[];
}

export interface CostRange {
  label: string;
  unit: "session" | "board_and_train";
  min: number;
  median: number;
  max: number;
  n: number;
  checked: string | null;
}

export interface Preview {
  ok: true;
  mode: "count" | "anonymous" | "named";
  level: 1 | 2 | 3;
  notices: Notice[];
  location: PreviewLocation;
  eligible_count: number | null;
  cards: Card[];
  requested: { slug: string; name: string; fit: Fit; owner_reasons: string[]; card: Card | null } | null;
  widen: WidenOption[];
  cost: CostRange | null;
}

export interface PreviewInput {
  intake: MatchIntake;
  severity: Severity;
  location: PreviewLocation;
  candidates: MatchCandidate[];
  requestedSlug: string | null;
  mode: "count" | "anonymous" | "named";
  now: Date;
  reviewsOn: boolean;
  refOf: (slug: string) => string;
  metroName: string;
}

const MAX_CARDS = 3;
const MIN_PRICES = 3;
const MIN_REVIEWS = 3;

/** MATCH_PREVIEW, read leniently: anything unrecognised means the default, anonymous. */
export function previewMode(v: string | undefined): PreviewMode {
  const m = (v ?? "").trim().toLowerCase();
  return m === "off" || m === "count" || m === "anonymous" || m === "named" ? m : "anonymous";
}

const isLocalUrl = (url: string | undefined): boolean => {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url ?? "").hostname);
  } catch {
    return false;
  }
};

/**
 * The key for card refs. A fixed key is allowed only against a local Supabase, so a deployed site with
 * no secret set can't hand out refs anyone could recompute from a slug; it shows counts instead.
 */
export function previewSecret(env: { PREVIEW_SECRET?: string; CHECKIN_SECRET?: string; SUPABASE_URL?: string }): string | null {
  return env.PREVIEW_SECRET || env.CHECKIN_SECRET || (isLocalUrl(env.SUPABASE_URL) ? "sniffout-local-preview-only" : null);
}

/** A card's public id: the first 16 hex characters of HMAC(secret, slug). Ops turns it back into a slug. */
export async function previewRef(secret: string, slug: string): Promise<string> {
  return (await hmacHex(secret, slug)).slice(0, 16);
}

// Refs never change for a given secret, so each isolate computes each one once.
const refMemo = new Map<string, Map<string, string>>();

/** slug -> ref for every slug given, memoised per secret. */
export async function previewRefs(secret: string, slugs: string[]): Promise<Map<string, string>> {
  let memo = refMemo.get(secret);
  if (!memo) refMemo.set(secret, (memo = new Map()));
  if (memo.size > 20_000) memo.clear(); // never grows without bound
  const out = new Map<string, string>();
  for (const slug of slugs) {
    let ref = memo.get(slug);
    if (!ref) memo.set(slug, (ref = await previewRef(secret, slug)));
    out.set(slug, ref);
  }
  return out;
}

/** ok, unknown (no centroid for the ZIP), or outside_metro (farther from the centre than the metro radius). */
export function locationOf(point: { lat: number; lng: number } | null, metro: Metro): PreviewLocation {
  if (!point) return "unknown";
  return haversineMiles(point.lat, point.lng, metro.lat, metro.lng) > metro.radiusMiles ? "outside_metro" : "ok";
}

/** The matching engine's view of the owner's answers. */
export function matchIntakeFrom(a: IntakeAnswers, level: 1 | 2 | 3, point: { lat: number; lng: number } | null): MatchIntake {
  return {
    problems: a.problems, severity_level: level, format: a.format, method: a.method, budget: a.budget,
    travel_miles: a.travel_miles, timing: a.timing, lat: point?.lat ?? null, lng: point?.lng ?? null,
  };
}

const stripSample = (name: string) => name.replace(/^\[Sample\]\s*/, "");

const monthLabel = (iso: string | null | undefined): string | null =>
  iso ? new Date(iso.length === 10 ? iso + "T12:00:00Z" : iso).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) : null;

const dollars = (cents: number) => "$" + Math.round(cents / 100).toLocaleString("en-US");

const verifiedCredential = (t: MatchCandidate) =>
  t.credentials.find((c) => c.status === "verified" && c.tier === "A") ?? t.credentials.find((c) => c.status === "verified") ?? null;

/** "Certified behaviour consultant · Cedar Park": what kind of professional, and roughly where. */
export function headlineFor(t: MatchCandidate): string {
  const tier = verifiedCredential(t)?.tier;
  const kind = isBehaviourPro(t) ? "Certified behaviour consultant"
    : tier === "A" ? "Certified trainer"
    : tier === "B" ? "Trainer with a training-school credential"
    : tier === "C" ? "Company-trained trainer"
    : "Dog trainer";
  return t.base_area ? `${kind} · ${t.base_area}` : kind;
}

/**
 * Turns a hard-filter reason into words an owner may see, or null to show nothing. The free-plan cap and
 * anything unrecognised are never shown: owners must not learn about plans, and an unknown reason could
 * carry text we didn't write for them.
 */
export function ownerSafeReason(reason: string): string | null {
  if (/^doesn't offer /.test(reason)) return reason;
  if (/^too far/.test(reason)) return "is outside the distance you chose";
  if (/^doesn't list/.test(reason)) return "doesn't list this problem";
  if (/^method not declared/.test(reason)) return "hasn't told us their training methods yet";
  if (/^not reward-based/.test(reason)) return "doesn't use reward-based methods only";
  if (reason === "full") return "has no openings right now";
  if (/^level 2/.test(reason)) return "we'll check their experience with this problem";
  return null;
}

function fitOf(reasons: string[]): { fit: Fit; owner_reasons: string[] } {
  if (!reasons.length) return { fit: "good", owner_reasons: [] };
  // Level 3 goes to behaviour professionals only; the page shows the fixed notice instead of a reason.
  if (reasons.some((r) => /^level 3/.test(r))) return { fit: "redirected", owner_reasons: [] };
  // When the format doesn't match, distance is judged against a format they don't offer (in-home with
  // no in-home service always reads "too far"), so the format is the only honest reason to give.
  const wrongFormat = reasons.some((r) => /^doesn't offer /.test(r));
  const owner_reasons = [...new Set(reasons.filter((r) => !(wrongFormat && /^too far/.test(r))).map(ownerSafeReason).filter((r): r is string => !!r))];
  // Only things ops can sort out (the lead cap, experience with the problem) make it a "check".
  const soft = reasons.every((r) => /^level 2/.test(r) || /^free plan/.test(r));
  return { fit: soft ? "check" : "not_fit", owner_reasons };
}

function cardPrice(t: MatchCandidate, bt: boolean): Card["price"] {
  const ps = t.prices
    .filter((p) => (bt ? p.item === "board_and_train" : p.item === "session" && p.all_in))
    .sort((a, b) => a.amount_cents - b.amount_cents);
  const p = ps[0];
  if (!p) return null;
  return { text: bt ? `from ${dollars(p.amount_cents)}` : `${dollars(p.amount_cents)} a session`, all_in: p.all_in, checked: monthLabel(p.verified_at) };
}

function cardOutcomes(t: MatchCandidate, problems: string[]): Card["outcomes"] {
  const rs = t.reviews.filter((r) => r.problem_code && problems.includes(r.problem_code));
  if (rs.length < MIN_REVIEWS) return null;
  return { count: rs.length, much_better_pct: Math.round((100 * rs.filter((r) => r.outcome === "much_better").length) / rs.length) };
}

/** One slim card. Built field by field so nothing the candidate carries can slip through. */
export function cardFor(
  t: MatchCandidate, intake: MatchIntake, distance: number | null,
  opts: { ref: string; named: boolean; requested: boolean; reviewsOn: boolean; now: Date },
): Card {
  const name = opts.named ? stripSample(t.business_name) : null;
  const age = t.availability ? (opts.now.getTime() - new Date(t.availability.checked_in_at).getTime()) / 86_400_000 : Infinity;
  const a = t.availability;
  const cred = verifiedCredential(t);
  return {
    ref: opts.ref,
    requested: opts.requested,
    ...(opts.named ? { slug: t.slug } : {}),
    name,
    headline: headlineFor(t),
    initials: name ? initials(name) : null,
    colour: name ? avatarColour(t.slug) : null,
    reason: reasonLine(t, intake, distance),
    distance_miles: distance != null && intake.format !== "virtual" ? Math.round(distance) : null,
    price: cardPrice(t, intake.format === "board_and_train"),
    // Openings older than 45 days are hidden everywhere on the site (spec principle 8).
    opening: a && a.status !== "full" && age <= FRESHNESS.availabilityHideDays ? { status: a.status, next_opening: a.next_opening } : null,
    credential: cred ? { type: cred.type, tier: cred.tier } : null,
    outcomes: opts.reviewsOn ? cardOutcomes(t, intake.problems) : null,
    formats: [...t.formats],
  };
}

/**
 * The local price range for this problem and format: fresh prices only (verified in the last 12 months),
 * all-in for sessions, from trainers who pass the severity, format and problem filters. Distance, method
 * and openings are left out on purpose: this is "what it costs here", not "what your matches charge".
 * Null with fewer than 3 prices, where a range would mislead.
 */
export function costRange(intake: MatchIntake, candidates: MatchCandidate[], metroName: string, now = new Date()): CostRange | null {
  const bt = intake.format === "board_and_train";
  const amounts: number[] = [];
  let latest: string | null = null;
  for (const t of candidates) {
    const { reasons } = hardFilters(t, intake, now);
    if (reasons.some((r) => /^(level [23]|doesn't offer|doesn't list)/.test(r))) continue;
    const ps = t.prices.filter(
      (p) => (bt ? p.item === "board_and_train" : p.item === "session" && p.all_in) && !isPriceStale(p as Price, now),
    );
    if (!ps.length) continue;
    const cheapest = ps.reduce((m, p) => (p.amount_cents < m.amount_cents ? p : m));
    amounts.push(Math.round(cheapest.amount_cents / 100));
    if (cheapest.verified_at && (!latest || cheapest.verified_at > latest)) latest = cheapest.verified_at;
  }
  if (amounts.length < MIN_PRICES) return null;
  const problem = problemLabel(intake.problems[0]).toLowerCase();
  return {
    label: `${bt ? "Board-and-train programs" : "Private sessions"} for ${problem} in ${metroName}`,
    unit: bt ? "board_and_train" : "session",
    min: Math.min(...amounts),
    median: median(amounts)!,
    max: Math.max(...amounts),
    n: amounts.length,
    checked: monthLabel(latest),
  };
}

const domainOf = (t: MatchCandidate) => t.website?.replace(/^https?:\/\/(www\.)?/i, "").split("/")[0].toLowerCase() || null;
const sameBusiness = (a: MatchCandidate, b: MatchCandidate) =>
  a.id === b.id || (!!domainOf(a) && domainOf(a) === domainOf(b)) || (!!a.phone && a.phone === b.phone);

/** The whole preview response. Every hard filter (and the free-plan cap) comes from rankCandidates(). */
export function buildPreview(p: PreviewInput): Preview {
  const intake: MatchIntake = { ...p.intake, severity_level: p.severity.level };
  const { eligible } = rankCandidates(intake, p.candidates, p.now);
  const showCards = p.mode !== "count" && p.severity.level !== 3 && p.location === "ok";
  const mode = showCards ? p.mode : "count";

  let requested: Preview["requested"] = null;
  const asked = p.requestedSlug ? p.candidates.find((t) => t.slug === p.requestedSlug) : undefined;
  if (asked) {
    // hardFilters directly, not the ranked list: a second listing of the same business shouldn't hide
    // the one the owner actually chose.
    const { reasons, distance } = hardFilters(asked, intake, p.now);
    const { fit, owner_reasons } = fitOf(reasons);
    const card = fit === "good" && showCards
      ? cardFor(asked, intake, distance, { ref: p.refOf(asked.slug), named: true, requested: true, reviewsOn: p.reviewsOn, now: p.now })
      : null;
    requested = { slug: asked.slug, name: stripSample(asked.business_name), fit, owner_reasons, card };
  }

  const cards: Card[] = [];
  if (showCards) {
    if (requested?.card) cards.push(requested.card);
    for (const s of eligible) {
      if (cards.length >= MAX_CARDS) break;
      if (asked && requested?.card && sameBusiness(s.trainer, asked)) continue;
      cards.push(cardFor(s.trainer, intake, s.distance_miles, {
        ref: p.refOf(s.trainer.slug), named: p.mode === "named", requested: false, reviewsOn: p.reviewsOn, now: p.now,
      }));
    }
  }

  const outside = p.location === "outside_metro";
  return {
    ok: true,
    mode,
    level: p.severity.level,
    notices: p.severity.notices,
    location: p.location,
    eligible_count: outside ? null : eligible.length,
    cards,
    requested,
    widen: !outside && eligible.length < MAX_CARDS ? widenOptions(intake, p.candidates, p.now) : [],
    cost: outside ? null : costRange(intake, p.candidates, p.metroName, p.now),
  };
}
