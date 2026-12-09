// Pure logic over trainer records: freshness rules, prices, page stats. No I/O, so it is unit-tested.
import { FRESHNESS } from "./config.ts";

export interface Price {
  item: "session" | "package" | "group_course" | "board_and_train" | "consult" | "travel";
  label: string | null;
  amount_cents: number;
  sessions?: number | null;
  program_weeks?: number | null;
  all_in: boolean;
  source: string;
  verified_at: string | null;
}

export interface Credential {
  type: string;
  issuer: string | null;
  year: number | null;
  tier: "A" | "B" | "C" | "related";
  status: "verified" | "submitted" | "unverified";
  verified_at: string | null;
}

export interface Review {
  problem_code: string | null;
  format: string | null;
  sessions: number | null;
  outcome: "much_better" | "somewhat_better" | "no_change" | "worse";
  would_rehire: boolean;
  value_rating: number | null;
  text: string | null;
  verification: "verified" | "invited" | "unverified";
  created_at: string;
}

export interface Availability {
  status: "accepting" | "waitlist" | "full";
  next_opening: string | null;
  checked_in_at: string;
}

export interface Trainer {
  id: string;
  slug: string;
  metro_slug: string;
  is_sample?: boolean;
  business_name: string;
  trainer_names: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
  instagram: string | null;
  base_area: string | null;
  address: string | null; // only set for non-home businesses
  lat: number | null;
  lng: number | null;
  is_home_business: boolean;
  service_radius_miles: number | null;
  years_in_business: number | null;
  training_main_job: boolean | null;
  franchise_tag: string | null;
  google_url: string | null;
  liability_insurance: boolean | null;
  claim_status: string;
  formats: { format: string; verified_at: string | null }[];
  specialties: { problem_code: string; source: string; evidence_quote: string | null }[];
  methods: { declared_approach: string | null; tools_used: string[] } | null;
  credentials: Credential[];
  prices: Price[];
  availability: Availability | null;
  scorecard: Record<string, { value: string; status: "self_reported" | "verified" }> | null;
  reviews: Review[];
  /** Pro plan: a labelled "Featured" place on browse pages only. Never used in matching. */
  is_featured: boolean;
  bio: string | null;
  photos: string[];
}

const DAY = 86_400_000;

/** Openings older than 45 days are hidden (spec principle 8). */
export function freshAvailability(t: Trainer, now = new Date()): Availability | null {
  const a = t.availability;
  if (!a) return null;
  const age = (now.getTime() - new Date(a.checked_in_at).getTime()) / DAY;
  return age <= FRESHNESS.availabilityHideDays ? a : null;
}

/** Prices verified more than 12 months ago are flagged, not hidden. */
export function isPriceStale(p: Price, now = new Date()): boolean {
  if (!p.verified_at) return true;
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - FRESHNESS.priceFlagMonths);
  return new Date(p.verified_at) < cutoff;
}

/** Cheapest all-in single private session, the headline price on cards. */
export function sessionPrice(t: Trainer): Price | null {
  const s = t.prices.filter((p) => p.item === "session" && p.all_in).sort((a, b) => a.amount_cents - b.amount_cents);
  return s[0] ?? null;
}

export function hasSpecialty(t: Trainer, code: string): boolean {
  return t.specialties.some((s) => s.problem_code === code);
}

export function hasFormat(t: Trainer, code: string): boolean {
  return t.formats.some((f) => f.format === code);
}

/** Best credential tier held (verified or submitted), A before B before C. */
export function bestTier(t: Trainer): "A" | "B" | "C" | null {
  for (const tier of ["A", "B", "C"] as const) {
    if (t.credentials.some((c) => c.tier === tier && c.status !== "unverified")) return tier;
  }
  for (const tier of ["A", "B", "C"] as const) {
    if (t.credentials.some((c) => c.tier === tier)) return tier;
  }
  return null;
}

export interface OutcomeSummary {
  problem_code: string;
  count: number;
  muchBetterPct: number;
  rehirePct: number;
}

/** "Leash reactivity: 23 owners, 78% much better" (spec, outcome reviews). */
export function outcomesByProblem(reviews: Review[]): OutcomeSummary[] {
  const by = new Map<string, Review[]>();
  for (const r of reviews) {
    if (!r.problem_code) continue;
    by.set(r.problem_code, [...(by.get(r.problem_code) ?? []), r]);
  }
  return [...by.entries()]
    .map(([problem_code, rs]) => ({
      problem_code,
      count: rs.length,
      muchBetterPct: Math.round((100 * rs.filter((r) => r.outcome === "much_better").length) / rs.length),
      rehirePct: Math.round((100 * rs.filter((r) => r.would_rehire).length) / rs.length),
    }))
    .sort((a, b) => b.count - a.count);
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : Math.round((v[mid - 1] + v[mid]) / 2);
}

export interface PageStats {
  trainerCount: number;
  sessionMin: number | null;
  sessionMax: number | null;
  sessionMedian: number | null;
  pricedCount: number;
  tierACount: number;
  accepting: number;
  reviewCount: number;
  muchBetterPct: number | null;
  latestPriceCheck: string | null;
}

/** Numbers computed from our data, so no two pages share text (build plan, page formulas). */
export function pageStats(trainers: Trainer[], problem?: string, now = new Date()): PageStats {
  const sessions = trainers
    .map((t) => sessionPrice(t))
    .filter((p): p is Price => !!p && !isPriceStale(p, now))
    .map((p) => p.amount_cents);
  const reviews = trainers.flatMap((t) => t.reviews).filter((r) => !problem || r.problem_code === problem);
  const checks = trainers.flatMap((t) => t.prices.map((p) => p.verified_at)).filter((d): d is string => !!d).sort();
  return {
    trainerCount: trainers.length,
    sessionMin: sessions.length ? Math.min(...sessions) : null,
    sessionMax: sessions.length ? Math.max(...sessions) : null,
    sessionMedian: median(sessions),
    pricedCount: sessions.length,
    tierACount: trainers.filter((t) => bestTier(t) === "A").length,
    accepting: trainers.filter((t) => freshAvailability(t, now)?.status === "accepting").length,
    reviewCount: reviews.length,
    muchBetterPct: reviews.length
      ? Math.round((100 * reviews.filter((r) => r.outcome === "much_better").length) / reviews.length)
      : null,
    latestPriceCheck: checks.at(-1) ?? null,
  };
}

/** Default list order on browse pages: fresh openings first, then evidence, then name. Never paid. */
export function browseOrder(a: Trainer, b: Trainer, now = new Date()): number {
  // Accepting, then waitlist, then unknown (no fresh check-in), then full.
  const rank = (t: Trainer) => {
    const s = freshAvailability(t, now)?.status;
    return s ? { accepting: 0, waitlist: 1, full: 3 }[s] : 2;
  };
  return (
    rank(a) - rank(b) ||
    b.reviews.length - a.reviews.length ||
    a.business_name.replace(/^\[Sample\]\s*/, "").localeCompare(b.business_name.replace(/^\[Sample\]\s*/, ""))
  );
}

export interface CostRow {
  key: string;
  label: string;
  count: number; // trainers with a verified, fresh price of this kind
  median: number;
  min: number;
  max: number;
  unit: string;
}

/** Verified prices by type for cost pages: private, package (per session), group, board-and-train by length. */
export function costTable(trainers: Trainer[], now = new Date()): { rows: CostRow[]; pricedTrainers: number; latest: string | null; freeConsultPct: number | null } {
  const fresh = (t: Trainer) => t.prices.filter((p) => p.all_in && p.verified_at && !isPriceStale(p, now));
  const groups = new Map<string, { label: string; unit: string; values: number[] }>();
  const add = (key: string, label: string, unit: string, cents: number) => {
    const g = groups.get(key) ?? { label, unit, values: [] };
    g.values.push(cents);
    groups.set(key, g);
  };
  for (const t of trainers) {
    const ps = fresh(t);
    const cheapest = (item: string, f: (p: Price) => number = (p) => p.amount_cents, filter: (p: Price) => boolean = () => true) => {
      const v = ps.filter((p) => p.item === item && filter(p)).map(f);
      return v.length ? Math.min(...v) : null;
    };
    const s = cheapest("session");
    if (s !== null) add("session", "Private session", "a session", s);
    const pk = cheapest("package", (p) => Math.round(p.amount_cents / (p.sessions || 1) / 100) * 100, (p) => !!p.sessions);
    if (pk !== null) add("package", "Package, per session", "a session", pk);
    const g = cheapest("group_course");
    if (g !== null) add("group", "Group course", "a course", g);
    for (const weeks of [1, 2, 3, 4]) {
      const bt = cheapest("board_and_train", undefined, (p) => p.program_weeks === weeks);
      if (bt !== null) add(`bt${weeks}`, `Board-and-train, ${weeks} ${weeks === 1 ? "week" : "weeks"}`, "a program", bt);
    }
  }
  const order = ["session", "package", "group", "bt1", "bt2", "bt3", "bt4"];
  const rows = [...groups.entries()]
    .map(([key, g]) => ({ key, label: g.label, unit: g.unit, count: g.values.length, median: median(g.values)!, min: Math.min(...g.values), max: Math.max(...g.values) }))
    .sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  const priced = trainers.filter((t) => fresh(t).length > 0);
  const dates = trainers.flatMap((t) => fresh(t).map((p) => p.verified_at!)).sort();
  const withConsult = trainers.filter((t) => fresh(t).some((p) => p.item === "consult"));
  const freeConsult = withConsult.filter((t) => fresh(t).some((p) => p.item === "consult" && p.amount_cents === 0));
  return {
    rows,
    pricedTrainers: priced.length,
    latest: dates.at(-1) ?? null,
    freeConsultPct: withConsult.length ? Math.round((100 * freeConsult.length) / withConsult.length) : null,
  };
}
