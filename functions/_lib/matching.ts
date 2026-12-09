// Matching engine v1 (Build Plan): rules first, a weighted score second; ops checks every match in the test metro.
// Pure functions: the ops API loads the data and passes it in, so this is unit-tested.
import { problemLabel } from "../../site/src/lib/config.ts";

export interface MatchIntake {
  problems: string[];
  severity_level: 1 | 2 | 3;
  format: string; // in_home | facility | virtual | board_and_train | group | any
  method: string; // reward_only | any | not_sure
  budget: string;
  travel_miles: number;
  timing: string; // week | month | flexible
  lat: number | null;
  lng: number | null;
}

export interface MatchCandidate {
  id: string;
  slug: string;
  business_name: string;
  website: string | null;
  phone: string | null;
  lat: number | null;
  lng: number | null;
  service_radius_miles: number | null;
  formats: string[];
  specialties: { problem_code: string; evidence_quote?: string | null; source?: string }[];
  methods: { declared_approach: string | null; tools_used: string[] } | null;
  credentials: { type: string; tier: string; status: string }[];
  prices: { item: string; amount_cents: number; all_in: boolean; verified_at: string | null }[];
  availability: { status: "accepting" | "waitlist" | "full"; next_opening: string | null; checked_in_at: string } | null;
  reviews: { problem_code: string | null; outcome: string }[];
  plan: "free" | "pro";
  leads_this_month: number;
  median_reply_hours: number | null;
  publish_status: string;
  // Shown publicly ("South Austin"). Optional because ops matching never needs it; the /match preview
  // shows it instead of coordinates, since many trainers work from home.
  base_area?: string | null;
}

export interface Scored {
  trainer: MatchCandidate;
  score: number; // 0-100
  parts: Record<string, number>; // each 0-1, before weights
  distance_miles: number | null;
  reason_text: string;
}

export interface Excluded {
  trainer: MatchCandidate;
  reasons: string[];
}

export const WEIGHTS = { specialty: 0.35, reviews: 0.2, budget: 0.15, openings: 0.15, response: 0.15 };
export const FREE_LEADS_PER_MONTH = 2;
const AVAILABILITY_HIDE_DAYS = 45;

// Credentials that qualify a trainer for Level 3 (behaviour professionals). Draft for the advisor.
const BEHAVIOUR_CREDENTIAL = /\b(CBCC-KA|CDBC|IAABC[- ]?CDBC|CAAB|ACAAB|DACVB|veterinary behaviou?rist)\b/i;
const REWARD_APPROACH = /reward|positive|force[- ]?free|fear[- ]?free|lima/i;
const AVERSIVE_TOOLS = new Set(["prong", "e_collar"]);

export function haversineMiles(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 3958.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const fresh = (t: MatchCandidate, now: Date) =>
  t.availability && (now.getTime() - new Date(t.availability.checked_in_at).getTime()) / 86_400_000 <= AVAILABILITY_HIDE_DAYS
    ? t.availability
    : null;

// Exported so the /match preview's card headline uses the same test for "behaviour consultant".
export const isBehaviourPro = (t: MatchCandidate) => t.credentials.some((c) => c.status === "verified" && BEHAVIOUR_CREDENTIAL.test(c.type));
const hasTierA = (t: MatchCandidate) => t.credentials.some((c) => c.status === "verified" && c.tier === "A");
const covered = (t: MatchCandidate, problems: string[]) => problems.filter((p) => t.specialties.some((s) => s.problem_code === p));

function sessionCents(t: MatchCandidate): number | null {
  const s = t.prices.filter((p) => p.item === "session" && p.all_in).map((p) => p.amount_cents);
  return s.length ? Math.min(...s) : null;
}
function btCents(t: MatchCandidate): number | null {
  const s = t.prices.filter((p) => p.item === "board_and_train").map((p) => p.amount_cents);
  return s.length ? Math.min(...s) : null;
}

/** Hard filters (a trainer failing any one is out). Returns the reasons it fails, empty when eligible. */
export function hardFilters(t: MatchCandidate, intake: MatchIntake, now = new Date()): { reasons: string[]; distance: number | null } {
  const reasons: string[] = [];

  // 6. Published and not full.
  if (t.publish_status !== "published") reasons.push("profile not published");
  if (fresh(t, now)?.status === "full") reasons.push("full");

  // 1. Severity level.
  const bt = intake.format === "board_and_train";
  if (intake.severity_level === 3 && !isBehaviourPro(t)) {
    reasons.push(bt ? "level 3: board-and-train lead trainer needs a behaviour-consultant credential" : "level 3: needs a verified behaviour-consultant credential");
  }
  if (intake.severity_level === 2 && !hasTierA(t) && !isBehaviourPro(t)) {
    const reviewed = t.reviews.some((r) => r.problem_code && intake.problems.includes(r.problem_code));
    if (!reviewed) reasons.push("level 2: needs reviews for this problem or a Tier A credential");
  }

  // 3. Offers the chosen format.
  if (intake.format !== "any" && !t.formats.includes(intake.format)) reasons.push(`doesn't offer ${intake.format.replace(/_/g, "-")}`);

  // 2. Distance: in-home within the trainer's radius; facility-type formats within the owner's travel limit.
  let distance: number | null = null;
  if (intake.lat != null && intake.lng != null && t.lat != null && t.lng != null) {
    distance = Math.round(haversineMiles(intake.lat, intake.lng, t.lat, t.lng) * 10) / 10;
  }
  if (intake.format !== "virtual" && distance != null) {
    const inHomeOk = t.formats.includes("in_home") && distance <= (t.service_radius_miles ?? 0);
    const travelOk = distance <= intake.travel_miles;
    const ok =
      intake.format === "in_home" ? inHomeOk
      : intake.format === "any" ? inHomeOk || travelOk || t.formats.includes("virtual")
      : travelOk;
    if (!ok) reasons.push(`too far (${distance} miles)`);
  }

  // 4. Covers at least one of the chosen problems.
  if (!covered(t, intake.problems).length) reasons.push("doesn't list these problems");

  // 5. Method filter, if the owner set one.
  if (intake.method === "reward_only") {
    const m = t.methods;
    if (!m || !m.declared_approach) reasons.push("method not declared");
    else if (!REWARD_APPROACH.test(m.declared_approach) || m.tools_used.some((x) => AVERSIVE_TOOLS.has(x))) reasons.push("not reward-based only");
  }

  // Free plan: up to 2 leads a month; the lead goes to the next best eligible trainer.
  if (t.plan === "free" && t.leads_this_month >= FREE_LEADS_PER_MONTH) reasons.push(`free plan: ${FREE_LEADS_PER_MONTH} leads already this month`);

  return { reasons, distance };
}

function budgetFit(t: MatchCandidate, budget: string): number {
  const bands: Record<string, [number, number]> = {
    session_under_100: [0, 100], session_100_150: [0, 150], session_over_150: [0, Infinity],
    bt_under_2000: [0, 2000], bt_2000_3500: [0, 3500], bt_over_3500: [0, Infinity],
  };
  const band = bands[budget];
  const cents = budget.startsWith("bt_") ? btCents(t) : sessionCents(t);
  if (!band || cents == null) return 0.5; // unknown price: neutral
  const dollars = cents / 100;
  if (dollars <= band[1]) return 1;
  const over = (dollars - band[1]) / band[1];
  return over <= 0.2 ? 0.5 : 0;
}

function openingsFit(t: MatchCandidate, timing: string, now: Date): number {
  const a = fresh(t, now);
  if (!a) return 0.3; // no recent check-in
  if (a.status === "waitlist") return 0.4;
  if (a.status === "full") return 0;
  if (!a.next_opening) return 0.9;
  const days = (new Date(a.next_opening).getTime() - now.getTime()) / 86_400_000;
  const want = timing === "week" ? 7 : timing === "month" ? 31 : 60;
  return days <= want ? 1 : 0.7;
}

function responseFit(hours: number | null): number {
  if (hours == null) return 0.5; // new trainer: neutral
  if (hours <= 4) return 1;
  if (hours <= 24) return 0.8;
  if (hours <= 48) return 0.5;
  return 0.2;
}

function reviewsFit(t: MatchCandidate, problems: string[]): number {
  const rs = t.reviews.filter((r) => r.problem_code && problems.includes(r.problem_code));
  if (!rs.length) return 0.5; // no history: neutral
  const better = rs.filter((r) => r.outcome === "much_better").length / rs.length;
  return Math.min(1, rs.length / 5) * 0.5 + better * 0.5;
}

const money = (cents: number) => "$" + Math.round(cents / 100).toLocaleString("en-US");

/** "Lists leash reactivity · CPDT-KA · $120 a session · 6 miles", at most 90 characters. */
export function reasonLine(t: MatchCandidate, intake: MatchIntake, distance: number | null): string {
  const parts: string[] = [];
  const cov = covered(t, intake.problems);
  if (cov.length) parts.push(`Lists ${problemLabel(cov[0]).toLowerCase()}`);
  const cred = t.credentials.find((c) => c.status === "verified" && c.tier === "A") ?? t.credentials.find((c) => c.status === "verified");
  if (cred) parts.push(cred.type);
  const price = intake.format === "board_and_train" ? btCents(t) : sessionCents(t);
  if (price != null) parts.push(intake.format === "board_and_train" ? `from ${money(price)}` : `${money(price)} a session`);
  if (distance != null && intake.format !== "virtual") parts.push(`${Math.round(distance)} miles`);
  let line = parts.join(" · ");
  while (line.length > 90 && parts.length > 1) {
    parts.splice(1, 1);
    line = parts.join(" · ");
  }
  return line.slice(0, 90);
}

function businessKey(t: MatchCandidate): string {
  const domain = t.website?.replace(/^https?:\/\/(www\.)?/i, "").split("/")[0].toLowerCase();
  return domain || t.phone || t.id;
}

/** Ranks every candidate. Pro plan never changes the score. No two matches from the same business. */
export function rankCandidates(intake: MatchIntake, candidates: MatchCandidate[], now = new Date()): { eligible: Scored[]; excluded: Excluded[] } {
  const eligible: Scored[] = [];
  const excluded: Excluded[] = [];
  for (const t of candidates) {
    const { reasons, distance } = hardFilters(t, intake, now);
    if (reasons.length) {
      excluded.push({ trainer: t, reasons });
      continue;
    }
    const parts = {
      specialty: covered(t, intake.problems).length / Math.max(1, intake.problems.length),
      reviews: reviewsFit(t, intake.problems),
      budget: budgetFit(t, intake.budget),
      openings: openingsFit(t, intake.timing, now),
      response: responseFit(t.median_reply_hours),
    };
    const score =
      Math.round(
        (parts.specialty * WEIGHTS.specialty + parts.reviews * WEIGHTS.reviews + parts.budget * WEIGHTS.budget +
          parts.openings * WEIGHTS.openings + parts.response * WEIGHTS.response) * 1000,
      ) / 10;
    eligible.push({ trainer: t, score, parts, distance_miles: distance, reason_text: reasonLine(t, intake, distance) });
  }
  eligible.sort((a, b) => b.score - a.score || (a.distance_miles ?? 999) - (b.distance_miles ?? 999));

  // No two matches from the same business: keep the best-scoring listing.
  const seen = new Set<string>();
  const deduped: Scored[] = [];
  for (const s of eligible) {
    const key = businessKey(s.trainer);
    if (seen.has(key)) excluded.push({ trainer: s.trainer, reasons: ["same business as a higher-ranked trainer"] });
    else {
      seen.add(key);
      deduped.push(s);
    }
  }
  return { eligible: deduped, excluded };
}

/** Ways to widen the search when fewer than 3 are eligible (shown to ops, and later to owners). */
export function widenSuggestions(intake: MatchIntake, excluded: Excluded[]): string[] {
  const out: string[] = [];
  const count = (re: RegExp) => excluded.filter((e) => e.reasons.length === 1 && re.test(e.reasons[0])).length;
  const far = count(/too far/);
  if (far) out.push(`${far} more within a wider distance`);
  if (intake.format !== "virtual") {
    const virt = excluded.filter((e) => e.trainer.formats.includes("virtual") && e.reasons.every((r) => /too far|doesn't offer/.test(r))).length;
    if (virt) out.push(`${virt} offer online training`);
  }
  const fmt = count(/doesn't offer/);
  if (fmt) out.push(`${fmt} more with a different format`);
  return out;
}

export interface WidenOption {
  kind: "travel" | "virtual" | "format_any";
  count: number; // trainers eligible after the patch who weren't before
  label: string;
  patch: { travel_miles?: number; format?: string };
}

/**
 * One-tap ways for an owner to widen their search (the /match preview). Unlike widenSuggestions, each
 * option is a real patch to the answers, re-ranked through every hard filter, so the count is exactly
 * what the owner gets if they tap it. Only options that add someone are returned.
 */
export function widenOptions(intake: MatchIntake, candidates: MatchCandidate[], now = new Date()): WidenOption[] {
  const before = new Set(rankCandidates(intake, candidates, now).eligible.map((s) => s.trainer.id));
  const extra = (patch: WidenOption["patch"]) =>
    rankCandidates({ ...intake, ...patch }, candidates, now).eligible.filter((s) => !before.has(s.trainer.id)).length;
  const bt = intake.format === "board_and_train";
  const out: WidenOption[] = [];

  // Distance doesn't apply to online training, and 30 miles is the widest travel answer.
  if (intake.travel_miles < 30 && intake.format !== "virtual") {
    const count = extra({ travel_miles: 30 });
    if (count) out.push({ kind: "travel", count, label: `Include ${count} more within 30 miles`, patch: { travel_miles: 30 } });
  }
  // Board-and-train can't happen online, and its budget bands don't carry over to other formats.
  if (!bt && intake.format !== "virtual") {
    const count = extra({ format: "virtual" });
    if (count) out.push({ kind: "virtual", count, label: `Include ${count} more who ${count === 1 ? "trains" : "train"} online`, patch: { format: "virtual" } });
  }
  if (!bt && intake.format !== "any") {
    const count = extra({ format: "any" });
    if (count) out.push({ kind: "format_any", count, label: `Include ${count} more with any format`, patch: { format: "any" } });
  }
  return out;
}
