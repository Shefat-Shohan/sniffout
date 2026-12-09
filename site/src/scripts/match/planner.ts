// The rules behind /match, kept pure so they are tested under Node (planner.test.ts):
// - the answer rules each tap must keep (3 problems at most, "none" alone, budget bands that follow
//   the format, online implying any distance);
// - what each screen needs before Continue, and where a restored draft resumes;
// - the AI path's gaps and the order they are asked in;
// - which result blocks the brief shows, in what order (planBlocks). Code plans every block: a model
//   never chooses the layout, and safety always sits right under the header.
import { problemLabel } from "../../lib/config.ts";
import { ANSWER_LABELS, BITE_DETAIL_FOR, BITE_DETAIL_LABELS, OPTIONS, RISK_FLAG_LABELS, answerLabel, type RiskFlag, type Source } from "../../lib/intake-labels.ts";
import { RAISING_RISK_FLAGS, assessSeverity, type Notice, type Severity } from "../../lib/severity.ts";
import type { QuestionId } from "./questions.ts";
import type { Answers, IntakeState, ParseResult, SourceField } from "./state.ts";

// ---- Answer rules.

export type RequiredField =
  | "problems" | "bite" | "household" | "onset" | "age" | "weight"
  | "format" | "budget" | "method" | "zip" | "travel_miles" | "timing";

/** Everything /api/intake requires, in question order. */
export const REQUIRED_FIELDS: readonly RequiredField[] = [
  "problems", "onset", "age", "weight", "bite", "household", "format", "budget", "method", "zip", "travel_miles", "timing",
];

export const MAX_PROBLEMS = 3;

export interface SetResult {
  ok: boolean;
  /** cap: a 4th problem was refused. budget_reset: a format change cleared a band that no longer fits. */
  note?: "cap" | "budget_reset";
}

const isBt = (format: string) => format === "board_and_train";
const bandFits = (budget: string, format: string) => !format || budget.startsWith("bt_") === isBt(format);

type SingleField = "bite" | "onset" | "age" | "weight" | "format" | "method" | "budget" | "timing" | "travel_miles";

/** Sets a one-answer field, keeping the rules that tie answers together. */
export function setSingle(state: IntakeState, field: SingleField, value: string | number, source: Source): SetResult {
  const a = state.answers;
  if (field === "travel_miles") {
    const miles = Number(value);
    if (!(OPTIONS.travel_miles as readonly number[]).includes(miles)) return { ok: false };
    a.travel_miles = miles;
    state.sources.travel_miles = source;
    return { ok: true };
  }
  const v = String(value);
  if (!(OPTIONS[field] as readonly string[]).includes(v)) return { ok: false };
  if (field === "budget" && !bandFits(v, a.format)) return { ok: false };

  const result: SetResult = { ok: true };
  if (field === "format") {
    const was = a.format;
    // A band from the other side of board-and-train can't be sent (the server refuses the pair), so
    // it is cleared, and the page says so.
    if (a.budget && !bandFits(a.budget, v)) {
      a.budget = "";
      delete state.sources.budget;
      result.note = "budget_reset";
    }
    // Online training doesn't depend on distance: send the widest band and say where it came from.
    if (v === "virtual") {
      a.travel_miles = 30;
      state.sources.travel_miles = "implied_virtual";
    } else if (was === "virtual" && state.sources.travel_miles === "implied_virtual") {
      a.travel_miles = null;
      delete state.sources.travel_miles;
    }
  }
  if (field === "bite" && !BITE_DETAIL_FOR.includes(v)) {
    a.bite_who = "";
    a.bite_when = "";
  }
  a[field] = v;
  state.sources[field] = source;
  return result;
}

/** Ticks or unticks one problem or household answer. */
export function toggleMulti(state: IntakeState, field: "problems" | "household", value: string, on: boolean, source: Source): SetResult {
  const a = state.answers;
  if (!(OPTIONS[field] as readonly string[]).includes(value)) return { ok: false };
  let list = a[field].filter((x) => x !== value);
  if (on) {
    if (field === "problems" && list.length >= MAX_PROBLEMS) return { ok: false, note: "cap" };
    // "None of these" can't sit next to an answer that says someone does live there.
    if (field === "household") list = value === "none" ? [] : list.filter((x) => x !== "none");
    list.push(value);
  }
  a[field] = list;
  if (list.length) state.sources[field] = source;
  else delete state.sources[field];
  return { ok: true };
}

/** Sets breed, the dog's name or the ZIP from a text field. */
export function setText(state: IntakeState, field: "breed" | "dog_name" | "zip", value: string, source: Source): void {
  const a = state.answers;
  if (field === "zip") a.zip = value.replace(/\D/g, "").slice(0, 5);
  else a[field] = value.slice(0, field === "breed" ? 80 : 40);
  if (field === "dog_name") return; // not an intake answer, so no source
  const key: SourceField = field;
  if (a[field].trim()) state.sources[key] = source;
  else delete state.sources[key];
}

export function isAnswered(a: Answers, f: RequiredField): boolean {
  switch (f) {
    case "problems": return a.problems.length > 0 && a.problems.length <= MAX_PROBLEMS;
    case "household": return a.household.length > 0;
    case "zip": return /^\d{5}$/.test(a.zip);
    case "travel_miles": return a.travel_miles !== null;
    case "budget": return Boolean(a.budget) && bandFits(a.budget, a.format);
    default: return Boolean(a[f]);
  }
}

export function missingFields(state: IntakeState): RequiredField[] {
  return REQUIRED_FIELDS.filter((f) => !isAnswered(state.answers, f));
}

// ---- What each screen needs.

export type QuestionScreen = 1 | 2 | 3;

export const SCREEN_FIELDS: Record<QuestionScreen, readonly RequiredField[]> = {
  1: ["problems", "onset", "age", "weight"],
  2: ["bite", "household"],
  3: ["format", "budget", "method", "zip", "travel_miles", "timing"],
};

// The same words the 11-step form used, so the help an owner gets doesn't change with the layout.
const MESSAGES: Record<RequiredField, string> = {
  problems: "Pick at least one thing you'd like help with.",
  onset: "Please choose an answer.",
  age: "Please choose an age and a weight.",
  weight: "Please choose an age and a weight.",
  bite: "Please choose an answer.",
  household: "Choose at least one, or \"None of these\".",
  format: "Please choose one.",
  budget: "Please choose a budget.",
  method: "Please choose one.",
  zip: "Enter a 5-digit ZIP code and a distance.",
  travel_miles: "Enter a 5-digit ZIP code and a distance.",
  timing: "Please choose one.",
};

export const messageFor = (f: RequiredField): string => MESSAGES[f];

export interface Contact {
  email: string;
  consent: boolean;
}

export interface CheckFailure {
  field: RequiredField | "email" | "consent";
  message: string;
}

export const validEmail = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

/** The first thing screen 1, 2 or 3 still needs (or, on screen 4, the contact details), or null. */
export function check(screen: QuestionScreen | 4, state: IntakeState, contact?: Contact): CheckFailure | null {
  if (screen === 4) {
    for (const s of [1, 2, 3] as const) {
      const f = check(s, state);
      if (f) return f;
    }
    if (!contact || !validEmail(contact.email)) return { field: "email", message: "Enter a valid email address." };
    if (!contact.consent) return { field: "consent", message: "Please agree so we can share your answers with your matches." };
    return null;
  }
  for (const f of SCREEN_FIELDS[screen]) if (!isAnswered(state.answers, f)) return { field: f, message: MESSAGES[f] };
  return null;
}

/** The first screen up to `upTo` that still has a gap, so a restored draft never skips past one. */
export function firstGap(state: IntakeState, upTo: 1 | 2 | 3 | 4): 1 | 2 | 3 | 4 {
  for (const s of [1, 2, 3] as const) if (s < upTo && check(s, state)) return s;
  return upTo;
}

// ---- The AI path's gaps.

// After the model's nomination and the distance, the order that gets an owner to a preview fastest:
// place and format decide who can be shown at all.
const GAP_PRIORITY: readonly RequiredField[] = ["zip", "format", "budget", "onset", "age", "weight", "method", "timing", "problems"];

/**
 * The order the AI path asks for missing answers, one card at a time. Bite and household are left out:
 * the safety card always asks them, whatever the model said. A sudden change puts "when did it start"
 * first, then the model's nomination if it is valid and still missing, then the distance (never filled
 * by the model), then the fixed priority.
 */
export function gapOrder(missing: readonly RequiredField[], clarify: string | null, risk: RiskFlag | null = null): RequiredField[] {
  const gaps: RequiredField[] = missing.filter((f) => f !== "bite" && f !== "household");
  const out: RequiredField[] = [];
  const add = (f: RequiredField) => {
    if (gaps.includes(f) && !out.includes(f)) out.push(f);
  };
  if (risk === "sudden_change") add("onset");
  if (clarify && clarify !== "travel_miles" && (gaps as string[]).includes(clarify)) add(clarify as RequiredField);
  add("travel_miles");
  for (const f of GAP_PRIORITY) add(f);
  return out;
}

/** Risk flags that put the safety card before every other follow-up. */
export const SAFETY_FIRST_FLAGS: ReadonlySet<string> = new Set(["bite_mentioned", "injury_mentioned", "aggression_people"]);
/** Risk flags that show the fixed "you mentioned a bite or an injury" hint above the bite options. */
export const BITE_HINT_FLAGS: ReadonlySet<string> = new Set(["bite_mentioned", "injury_mentioned"]);

// ---- The one-line header.

export const ANSWER_LINE_MAX = 140;

const clip = (s: string, max: number): string => {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,·:]+$/, "")}…`;
};

/**
 * The model's answer line, only if it is plain enough to show: no prices, emails, links or long numbers
 * (a model can misread a ZIP or a price; the brief shows the real ones). Null means use answerLine().
 */
export function guardAnswerLine(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const t = s.replace(/\s+/g, " ").trim();
  if (!t || /[$@]|https?:|www\.|\d{3,}/i.test(t)) return null;
  return clip(t, ANSWER_LINE_MAX);
}

const FORMAT_PHRASE: Record<string, string> = {
  in_home: "in your home",
  facility: "at a trainer's place",
  virtual: "online",
  board_and_train: "board-and-train",
  group: "in a group class",
  any: "",
};

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** "Help for Biscuit: reacting to dogs or people on leash · 1–3 years · 25–60 lb, in your home near 78704". */
export function answerLine(a: Answers): string {
  const name = a.dog_name.trim();
  const problems = a.problems.map((p) => lowerFirst(problemLabel(p)));
  let head = name ? `Help for ${name}` : "Help";
  if (problems.length) head += `${name ? ":" : " with"} ${problems.join(", ")}`;
  else if (!name) head = "Help for your dog";
  const parts = [head];
  if (a.age) parts.push(answerLabel("age", a.age));
  if (a.weight) parts.push(answerLabel("weight", a.weight));
  let line = parts.join(" · ");
  const place = [FORMAT_PHRASE[a.format] ?? "", /^\d{5}$/.test(a.zip) && a.format !== "virtual" ? `near ${a.zip}` : ""].filter(Boolean).join(" ");
  if (place) line += `, ${place}`;
  return clip(line, ANSWER_LINE_MAX);
}

// ---- Severity, as the browser sees it (advisory: the server decides again).

export function severityFor(state: IntakeState, aiRisk: RiskFlag | null): Severity {
  const a = state.answers;
  return assessSeverity({ problems: a.problems, bite: a.bite, household: a.household, onset: a.onset, ai_risk: aiRisk });
}

// ---- The /api/match-preview reply, read defensively: a malformed reply is treated as no preview.

export interface PreviewCard {
  ref: string;
  requested: boolean;
  name: string | null;
  slug: string | null;
  headline: string;
  initials: string | null;
  colour: string | null;
  reason: string;
  distance_miles: number | null;
  price: { text: string; all_in: boolean; checked: string | null } | null;
  opening: { status: "accepting" | "waitlist"; next_opening: string | null } | null;
  credential: { type: string; tier: string | null } | null;
  outcomes: { count: number; much_better_pct: number } | null;
  formats: string[];
}

export interface WidenOption {
  kind: "travel" | "virtual" | "format_any";
  count: number;
  label: string;
  patch: Record<string, unknown>;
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

export interface RequestedFit {
  slug: string | null;
  name: string;
  fit: "good" | "check" | "not_fit" | "redirected";
  owner_reasons: string[];
  card: PreviewCard | null;
}

export interface Preview {
  mode: "anonymous" | "named" | "count";
  level: 1 | 2 | 3;
  notices: Notice[];
  location: "ok" | "unknown" | "outside_metro";
  eligible_count: number | null;
  cards: PreviewCard[];
  requested: RequestedFit | null;
  widen: WidenOption[];
  cost: CostRange | null;
}

const text = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | null => (allowed.includes(v as T) ? (v as T) : null);
const whole = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : null;
const obj = (v: unknown): Record<string, any> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : null);

const stripSample = (s: string) => s.replace(/^\[Sample\]\s*/, "");

function readCard(v: unknown): PreviewCard | null {
  const c = obj(v);
  if (!c || typeof c.ref !== "string" || !/^[0-9a-f]{16}$/.test(c.ref)) return null;
  const headline = text(c.headline, 120);
  if (!headline) return null;
  const price = obj(c.price);
  const opening = obj(c.opening);
  const credential = obj(c.credential);
  const outcomes = obj(c.outcomes);
  const name = text(c.name, 80);
  const priceText = price ? text(price.text, 60) : null;
  const openingStatus = opening ? oneOf(opening.status, ["accepting", "waitlist"] as const) : null;
  const credentialType = credential ? text(credential.type, 40) : null;
  const outcomeCount = outcomes ? whole(outcomes.count, 0, 100000) : null;
  const outcomePct = outcomes ? whole(outcomes.much_better_pct, 0, 100) : null;
  return {
    ref: c.ref,
    requested: c.requested === true,
    name: name ? stripSample(name) : null,
    slug: typeof c.slug === "string" && /^[a-z0-9-]{1,80}$/.test(c.slug) ? c.slug : null,
    headline: stripSample(headline),
    initials: text(c.initials, 3),
    colour: typeof c.colour === "string" && /^#[0-9a-f]{6}$/i.test(c.colour) ? c.colour : null,
    reason: text(c.reason, 90) ?? "",
    distance_miles: whole(c.distance_miles, 0, 1000),
    price: priceText ? { text: priceText, all_in: price!.all_in === true, checked: text(price!.checked, 20) } : null,
    opening: openingStatus
      ? { status: openingStatus, next_opening: typeof opening!.next_opening === "string" && /^\d{4}-\d{2}-\d{2}$/.test(opening!.next_opening) ? opening!.next_opening : null }
      : null,
    credential: credentialType ? { type: credentialType, tier: text(credential!.tier, 10) } : null,
    outcomes: outcomeCount !== null && outcomePct !== null ? { count: outcomeCount, much_better_pct: outcomePct } : null,
    formats: Array.isArray(c.formats) ? c.formats.filter((f: unknown): f is string => (OPTIONS.format as readonly string[]).includes(f as string)) : [],
  };
}

export function readPreview(raw: unknown): Preview | null {
  const r = obj(raw);
  if (!r || r.ok !== true) return null;
  if (r.level !== 1 && r.level !== 2 && r.level !== 3) return null;
  const level: 1 | 2 | 3 = r.level;
  const notices: Notice[] = Array.isArray(r.notices)
    ? r.notices.flatMap((n: unknown) => {
        const o = obj(n);
        const kind = o ? oneOf(o.kind, ["danger", "warn"] as const) : null;
        const t = o ? text(o.text, 400) : null;
        return kind && t ? [{ kind, text: t }] : [];
      })
    : [];
  const cards = Array.isArray(r.cards) ? r.cards.map(readCard).filter((c: PreviewCard | null): c is PreviewCard => c !== null).slice(0, 3) : [];
  const req = obj(r.requested);
  const reqName = req ? text(req.name, 80) : null;
  const fit = req ? oneOf(req.fit, ["good", "check", "not_fit", "redirected"] as const) : null;
  const requested: RequestedFit | null = req && reqName && fit
    ? {
        slug: typeof req.slug === "string" && /^[a-z0-9-]{1,80}$/.test(req.slug) ? req.slug : null,
        name: stripSample(reqName),
        fit,
        owner_reasons: Array.isArray(req.owner_reasons) ? req.owner_reasons.map((x: unknown) => text(x, 80)).filter((x: string | null): x is string => !!x).slice(0, 4) : [],
        card: readCard(req.card),
      }
    : null;
  const widen: WidenOption[] = Array.isArray(r.widen)
    ? r.widen.flatMap((w: unknown) => {
        const o = obj(w);
        const kind = o ? oneOf(o.kind, ["travel", "virtual", "format_any"] as const) : null;
        const count = o ? whole(o.count, 1, 10000) : null;
        const label = o ? text(o.label, 80) : null;
        const patch = o ? obj(o.patch) : null;
        return kind && count && label && patch ? [{ kind, count, label, patch }] : [];
      }).slice(0, 3)
    : [];
  const c = obj(r.cost);
  const unit = c ? oneOf(c.unit, ["session", "board_and_train"] as const) : null;
  const cost: CostRange | null = c && unit
    ? (() => {
        const label = text(c.label, 160);
        const [min, median, max] = [whole(c.min, 0, 100000), whole(c.median, 0, 100000), whole(c.max, 0, 100000)];
        const n = whole(c.n, 0, 100000);
        // Fewer than 3 prices is an anecdote, not a range.
        if (!label || min === null || median === null || max === null || n === null || n < 3 || min > max) return null;
        return { label, unit, min, median, max, n, checked: text(c.checked, 20) };
      })()
    : null;
  return {
    mode: oneOf(r.mode, ["anonymous", "named", "count"] as const) ?? "count",
    level,
    notices,
    location: oneOf(r.location, ["ok", "unknown", "outside_metro"] as const) ?? "unknown",
    eligible_count: r.eligible_count === null ? null : whole(r.eligible_count, 0, 100000),
    cards,
    requested,
    widen,
    cost,
  };
}

/** Results are a count, not cards: serious cases, a location we can't place, or the count-only switch. */
export const isCountOnly = (p: Preview): boolean => p.level === 3 || p.location !== "ok" || p.mode === "count" || p.cards.length === 0;

/** Widen buttons (or the hand-search promise) when fewer than 3 trainers fit. */
export const showWiden = (p: Preview): boolean =>
  p.location !== "outside_metro" && p.eligible_count !== null && p.eligible_count < 3 && (p.widen.length > 0 || p.eligible_count === 0);

// ---- The brief's blocks.

/** Every block the registry can render. Anything else is dropped. */
export const BLOCKS = [
  "AnswerHeader", "SafetyNotice", "DogBrief", "MatchSkeleton", "MatchCards", "CountOnly", "SupplyLine",
  "RequestedTrainerFit", "WidenSearch", "FilterChips", "CostContext", "Explainer", "ContactCard",
] as const;
export type BlockName = (typeof BLOCKS)[number];

/** Blocks that describe the dog; on desktop they sit in the sticky left column. */
export const ASIDE_BLOCKS: ReadonlySet<BlockName> = new Set(["AnswerHeader", "SafetyNotice", "DogBrief"]);

export interface PreviewView {
  status: "idle" | "loading" | "ok" | "failed";
  data: Preview | null;
}

export interface GuideSnippet {
  title: string;
  short: string;
  slug: string;
}

/** Notices to show now: the server's once a preview is in, the browser's own until then. */
export function currentNotices(state: IntakeState, preview: PreviewView, parse: ParseResult | null): Notice[] {
  if (preview.status === "ok" && preview.data) return preview.data.notices;
  return severityFor(state, parse?.risk_flag ?? null).notices;
}

/**
 * The ordered blocks for the brief screen. Invariants: AnswerHeader first, SafetyNotice straight
 * after it whenever there is a notice, ContactCard last, count-only results for serious cases, and no
 * question cards once results show. Between them, code orders the optional blocks the same way on
 * both paths (so the AI test measures only the free-text fill): board-and-train puts the cost before
 * the fine-tune chips, and a behaviour case puts the explainer before the cost.
 * A parse never changes the plan beyond its risk flag, whatever else it carries.
 */
export function planBlocks(
  state: IntakeState,
  preview: PreviewView,
  parse: ParseResult | null,
  explainers: Record<string, GuideSnippet>,
): BlockName[] {
  const blocks: BlockName[] = ["AnswerHeader"];
  if (currentNotices(state, preview, parse).length) blocks.push("SafetyNotice");
  blocks.push("DogBrief");

  const p = preview.status === "ok" ? preview.data : null;
  if (preview.status === "loading") blocks.push("MatchSkeleton");
  else if (!p) blocks.push("SupplyLine");
  else {
    blocks.push(isCountOnly(p) ? "CountOnly" : "MatchCards");
    if (p.requested) blocks.push("RequestedTrainerFit");
    if (showWiden(p)) blocks.push("WidenSearch");
  }

  const level = p?.level ?? severityFor(state, parse?.risk_flag ?? null).level;
  const rank: Partial<Record<BlockName, number>> = { FilterChips: 1, CostContext: 2, Explainer: 3 };
  if (isBt(state.answers.format)) rank.CostContext = 0.5;
  if (level >= 2) rank.Explainer = rank.CostContext! - 0.25;
  const optional: BlockName[] = [];
  if (p) optional.push("FilterChips");
  if (p?.cost) optional.push("CostContext");
  optional.push("Explainer");
  optional.sort((x, y) => rank[x]! - rank[y]!);
  blocks.push(...optional);

  blocks.push("ContactCard");
  void explainers; // the explainer block always shows: a reviewed guide snippet, or the fixed process text
  return blocks;
}

/** A reviewed guide for the first problem (or the format), or null for the fixed "what happens next" text. */
export function pickExplainer(a: Answers, explainers: Record<string, GuideSnippet>): GuideSnippet | null {
  for (const p of a.problems) if (explainers[p]) return explainers[p];
  return explainers[a.format] ?? null;
}

/** The fine-tune chips: the answers that change results most. Budget replaces timing for board-and-train. */
export function filterChipRows(a: Answers): QuestionId[] {
  const rows: QuestionId[] = ["format", "method"];
  if (a.format !== "virtual") rows.push("zip");
  rows.push(isBt(a.format) ? "budget" : "timing");
  return rows.slice(0, 4);
}

// ---- The brief's chips and the done screen's summary.

export interface BriefChip {
  row: QuestionId;
  key: string;
  value: string;
  /** Filled from the owner's words on the AI path. */
  described: boolean;
}

/** One chip per answer given so far. Unanswered fields are left out (the AI path asks for them). */
export function briefChips(state: IntakeState): BriefChip[] {
  const a = state.answers;
  const s = state.sources;
  const chips: BriefChip[] = [];
  const add = (row: QuestionId, key: string, value: string, described = false) => {
    if (value) chips.push({ row, key, value, described });
  };
  if (a.dog_name.trim()) add("dog_name", "Name", a.dog_name.trim());
  add("problems", "Help with", a.problems.map(problemLabel).join(", "), s.problems === "described");
  add("onset", "Started", a.onset ? answerLabel("onset", a.onset) : "", s.onset === "described");
  add("age", "Age", a.age ? answerLabel("age", a.age) : "", s.age === "described");
  add("weight", "Size", a.weight ? answerLabel("weight", a.weight) : "", s.weight === "described");
  add("breed", "Breed", a.breed.trim(), s.breed === "described");
  add("bite", "Bites", a.bite ? answerLabel("bite", a.bite) : "");
  add("household", "At home", a.household.map((h) => answerLabel("household", h)).join(", "));
  add("format", "Format", a.format ? answerLabel("format", a.format) : "", s.format === "described");
  add("budget", "Budget", isAnswered(a, "budget") ? answerLabel("budget", a.budget) : "", s.budget === "described");
  add("method", "Methods", a.method ? answerLabel("method", a.method) : "", s.method === "described");
  const where = /^\d{5}$/.test(a.zip)
    ? a.format === "virtual" ? `${a.zip} · online` : a.travel_miles ? `${a.zip} · up to ${a.travel_miles} miles` : a.zip
    : "";
  add("zip", "Where", where, s.zip === "described");
  add("timing", "Start", a.timing ? answerLabel("timing", a.timing) : "", s.timing === "described");
  return chips;
}

/** The rows trainers will read (the server's answerSummary), shown back to the owner after sending. */
export function summaryRows(a: Answers, extra: { notes?: string; ownerWords?: string; aiRisk?: RiskFlag | null } = {}): [string, string][] {
  const L = ANSWER_LABELS;
  const rows: [string, string][] = [];
  if (a.dog_name.trim()) rows.push(["Dog's name", a.dog_name.trim()]);
  rows.push(["Wants help with", a.problems.map(problemLabel).join(", ")]);
  rows.push(["Bite history", L.bite[a.bite] ?? a.bite]);
  if (BITE_DETAIL_FOR.includes(a.bite) && (a.bite_who || a.bite_when)) {
    const who = a.bite_who ? `Bitten: ${(BITE_DETAIL_LABELS.who as Record<string, string>)[a.bite_who].toLowerCase()}` : "";
    const when = a.bite_when ? (BITE_DETAIL_LABELS.when as Record<string, string>)[a.bite_when].toLowerCase() : "";
    rows.push(["Bite details", [who, when].filter(Boolean).join(", ")]);
  }
  rows.push(["Lives with or visits", a.household.map((h) => L.household[h] ?? h).join(", ")]);
  rows.push(["Started", L.onset[a.onset] ?? a.onset]);
  rows.push(["Dog", [L.age[a.age], a.breed.trim(), L.weight[a.weight]].filter(Boolean).join(", ")]);
  rows.push(["Format", a.format ? answerLabel("format", a.format) : ""]);
  rows.push(["Methods", L.method[a.method] ?? a.method]);
  rows.push(["Budget", L.budget[a.budget] ?? a.budget]);
  rows.push(["Location", `ZIP ${a.zip}, up to ${a.travel_miles} miles`]);
  rows.push(["Start", L.timing[a.timing] ?? a.timing]);
  if (extra.notes?.trim()) rows.push(["Note from the owner", extra.notes.trim()]);
  if (extra.ownerWords?.trim()) rows.push(["In their words", extra.ownerWords.trim()]);
  if (extra.aiRisk && RAISING_RISK_FLAGS.has(extra.aiRisk)) rows.push(["Raised by description", RISK_FLAG_LABELS[extra.aiRisk]]);
  return rows;
}

// ---- Supply and consent wording.

export type Counts = Record<string, Record<string, number>>;

/**
 * Build-time "trainers who list this" for the chosen problems and format: the best of the chosen
 * problems, so the number is never a sum that counts a trainer twice. Null before any problem is picked.
 * It is a supply count, never a promise of fit.
 */
export function supplyCount(counts: Counts, a: Answers): number | null {
  if (!a.problems.length) return null;
  const fmt = a.format || "any";
  return Math.max(0, ...a.problems.map((p) => counts[p]?.[fmt] ?? counts[p]?.any ?? 0));
}

/** Supply for one format chip, for the chosen problems. */
export function formatCount(counts: Counts, a: Answers, format: string): number | null {
  if (!a.problems.length) return null;
  return Math.max(0, ...a.problems.map((p) => counts[p]?.[format] ?? 0));
}

export function supplyLine(n: number | null, metroName: string): string {
  if (n === null) return "";
  if (n === 0) return "We'll search by hand for this one";
  return `${n} ${n === 1 ? "trainer" : "trainers"} we've checked in ${metroName} ${n === 1 ? "lists" : "list"} this`;
}

/** The consent sentence: the generic one, the chosen-trainer one, or behaviour professionals after a redirect. */
export function consentText(siteName: string, chosenName: string | null, redirected: boolean): string {
  if (redirected) return `I agree that ${siteName} may share my answers and contact details with up to 3 matched behaviour professionals.`;
  if (chosenName) return `I agree that ${siteName} may share my answers and contact details with ${chosenName} and, if they can't help, up to 2 other matched trainers.`;
  return `I agree that ${siteName} may share my answers and contact details with up to 3 matched trainers.`;
}

/** Puppy owners who haven't picked a puppy problem get a soft offer, never an automatic add. */
export const offerPuppyBasics = (a: Answers): boolean =>
  a.age === "under_6m" && !a.problems.includes("puppy_basics") && !a.problems.includes("puppy_biting") && a.problems.length < MAX_PROBLEMS;
