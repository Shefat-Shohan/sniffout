// The owner's answers on /match, where each one came from, and the tab-only draft that lets a reload
// or the phone's Back button pick up where the owner left off.
// Pure apart from the Storage object passed in, so planner.test.ts runs it under Node.
import {
  BITE_DETAIL, BITE_DETAIL_FOR, OPTIONS, RISK_FLAGS, SOURCES,
  type OptionField, type RiskFlag, type Source,
} from "../../lib/intake-labels.ts";
import { setSingle, toggleMulti } from "./planner.ts";

export interface Answers {
  problems: string[];
  bite: string;
  household: string[];
  onset: string;
  age: string;
  weight: string;
  breed: string;
  format: string;
  method: string;
  budget: string;
  zip: string;
  travel_miles: number | null;
  timing: string;
  dog_name: string;
  bite_who: string;
  bite_when: string;
}

/** Fields whose origin is tracked. Only OPTIONS keys are sent; zip and breed drive the "from your words" dot. */
export type SourceField = OptionField | "zip" | "breed";

export interface IntakeState {
  answers: Answers;
  sources: Partial<Record<SourceField, Source>>;
}

export const emptyAnswers = (): Answers => ({
  problems: [], bite: "", household: [], onset: "", age: "", weight: "", breed: "", format: "", method: "",
  budget: "", zip: "", travel_miles: null, timing: "", dog_name: "", bite_who: "", bite_when: "",
});

export const emptyState = (): IntakeState => ({ answers: emptyAnswers(), sources: {} });

/** Never written to sessionStorage: contact details, the note and the owner's own words. */
export const PRIVATE: ReadonlySet<string> = new Set(["name", "email", "phone", "consent", "website", "notes", "owner_words"]);

export const SAVE_KEY = "intake_answers";

// The draft is written from this list, never from the state object itself, so nothing outside it
// (a contact field, the note) can ever reach storage by accident.
const SAVE_FIELDS: readonly (keyof Answers)[] = [
  "problems", "bite", "household", "onset", "age", "weight", "breed", "format", "method", "budget", "zip",
  "travel_miles", "timing", "dog_name", "bite_who", "bite_when",
];
const SOURCE_FIELDS: readonly SourceField[] = [...(Object.keys(OPTIONS) as OptionField[]), "zip", "breed"];

/** 1 to 3 are the question screens; 4 is the brief, matches and contact screen. */
export type SavedScreen = 1 | 2 | 3 | 4;

/** The v2 draft: { v: 2, data, sources, screen }. */
export function serialise(state: IntakeState, screen: SavedScreen): string {
  const data: Record<string, unknown> = {};
  for (const k of SAVE_FIELDS) {
    if (PRIVATE.has(k)) continue;
    const v = state.answers[k];
    if (Array.isArray(v) ? v.length : v !== "" && v !== null) data[k] = v;
  }
  const sources: Record<string, Source> = {};
  for (const k of SOURCE_FIELDS) {
    const s = state.sources[k];
    if (s) sources[k] = s;
  }
  return JSON.stringify({ v: 2, data, sources, screen });
}

// Today's 11-step form saved { data, step } with the distance under "travel". Its steps map onto the
// new screens so an owner mid-way through when this ships resumes in the right place.
const V1_STEP_SCREEN: SavedScreen[] = [1, 2, 2, 1, 1, 3, 3, 3, 3, 3, 4];

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const pick = (v: unknown, allowed: readonly string[]): string => (typeof v === "string" && allowed.includes(v) ? v : "");

/**
 * Rebuilds answers from anything (a draft, a URL), keeping only allowed values and the same rules the
 * question rows enforce: at most 3 problems, "none" alone, budget bands that match the format.
 */
export function sanitiseAnswers(raw: Record<string, unknown>): Answers {
  const a = emptyAnswers();
  if (Array.isArray(raw.problems)) a.problems = [...new Set(raw.problems.filter((p): p is string => OPTIONS.problems.includes(p)))].slice(0, 3);
  if (Array.isArray(raw.household)) {
    const h = [...new Set(raw.household.filter((x): x is string => OPTIONS.household.includes(x)))];
    a.household = h.includes("none") && h.length > 1 ? h.filter((x) => x !== "none") : h;
  }
  a.bite = pick(raw.bite, OPTIONS.bite);
  a.onset = pick(raw.onset, OPTIONS.onset);
  a.age = pick(raw.age, OPTIONS.age);
  a.weight = pick(raw.weight, OPTIONS.weight);
  a.format = pick(raw.format, OPTIONS.format);
  a.method = pick(raw.method, OPTIONS.method);
  a.timing = pick(raw.timing, OPTIONS.timing);
  a.budget = pick(raw.budget, OPTIONS.budget);
  if (a.budget && a.format && a.budget.startsWith("bt_") !== (a.format === "board_and_train")) a.budget = "";
  a.breed = str(raw.breed, 80);
  a.dog_name = str(raw.dog_name, 40);
  const zip = typeof raw.zip === "string" ? raw.zip.replace(/\D/g, "").slice(0, 5) : "";
  a.zip = zip;
  const miles = Number(raw.travel_miles);
  a.travel_miles = (OPTIONS.travel_miles as readonly number[]).includes(miles) ? miles : null;
  if (BITE_DETAIL_FOR.includes(a.bite)) {
    a.bite_who = pick(raw.bite_who, BITE_DETAIL.who);
    a.bite_when = pick(raw.bite_when, BITE_DETAIL.when);
  }
  return a;
}

/** Reads a saved draft (v2, or today's v1 shape). Anything unreadable is treated as no draft. */
export function deserialise(raw: string | null): { state: IntakeState; screen: SavedScreen } | null {
  if (!raw) return null;
  let saved: any;
  try {
    saved = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!saved || typeof saved !== "object" || !saved.data || typeof saved.data !== "object") return null;
  const data = { ...saved.data } as Record<string, unknown>;
  let screen: SavedScreen = 1;
  if (saved.v === 2) {
    if ([1, 2, 3, 4].includes(saved.screen)) screen = saved.screen;
  } else {
    if (data.travel !== undefined && data.travel_miles === undefined) data.travel_miles = data.travel;
    screen = V1_STEP_SCREEN[Number(saved.step)] ?? 1;
  }
  const answers = sanitiseAnswers(data);
  const sources: IntakeState["sources"] = {};
  if (saved.v === 2 && saved.sources && typeof saved.sources === "object") {
    for (const k of SOURCE_FIELDS) {
      const s = saved.sources[k];
      if ((SOURCES as readonly string[]).includes(s)) sources[k] = s as Source;
    }
  }
  return { state: { answers, sources }, screen };
}

/** Writes the draft. Storage can be full or blocked (private mode); the form works without it. */
export function saveDraft(storage: Storage | null, state: IntakeState, screen: SavedScreen): void {
  try {
    storage?.setItem(SAVE_KEY, serialise(state, screen));
  } catch {
    /* no draft this time */
  }
}

export function loadDraft(storage: Storage | null): { state: IntakeState; screen: SavedScreen } | null {
  try {
    return deserialise(storage?.getItem(SAVE_KEY) ?? null);
  } catch {
    return null;
  }
}

export function clearDraft(storage: Storage | null): void {
  try {
    storage?.removeItem(SAVE_KEY);
  } catch {
    /* nothing to clear */
  }
}

// ---- The AI path's reading of the owner's words.

/** The parse fields the client accepts. Bite and household are not among them, whatever the server sends. */
export const PARSED_FIELDS = ["problems", "onset", "age", "breed", "weight", "format", "method", "budget", "zip", "timing"] as const;
export type ParsedField = (typeof PARSED_FIELDS)[number];

/** Fields the model may name as the first follow-up. travel_miles is never asked by the model. */
export const CLARIFY_FIELDS = ["problems", "bite", "household", "onset", "age", "weight", "format", "method", "budget", "zip", "timing"] as const;

export interface ParseResult {
  answers: Partial<Record<ParsedField, unknown>>;
  answer_line: string | null;
  clarify: string | null;
  risk_flag: RiskFlag;
}

/**
 * Reads a /api/parse-intake reply. Anything but a well-formed { fallback: false } reply is null, which
 * sends the owner to the quick questions.
 */
export function readParse(raw: unknown): ParseResult | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.fallback !== false || !r.answers || typeof r.answers !== "object" || Array.isArray(r.answers)) return null;
  const src = r.answers as Record<string, unknown>;
  const answers: ParseResult["answers"] = {};
  for (const k of PARSED_FIELDS) if (src[k] !== undefined && src[k] !== null) answers[k] = src[k];
  return {
    answers,
    answer_line: typeof r.answer_line === "string" ? r.answer_line : null,
    clarify: typeof r.clarify === "string" && (CLARIFY_FIELDS as readonly string[]).includes(r.clarify) ? r.clarify : null,
    risk_flag: (RISK_FLAGS as readonly string[]).includes(r.risk_flag as string) ? (r.risk_flag as RiskFlag) : "none",
  };
}

const DESCRIBED_FIELDS: readonly SourceField[] = ["problems", "onset", "age", "breed", "weight", "format", "method", "budget", "zip", "timing"];

/**
 * Applies the model's reading with source "described". It never sets bite, household or the distance:
 * those are always the owner's own taps. An answer the owner gave themselves (the inline ZIP, an edit)
 * is never overwritten, and a re-read first clears what the previous reading filled in.
 */
export function applyParsed(state: IntakeState, parsed: ParseResult["answers"]): void {
  const a = state.answers;
  for (const f of DESCRIBED_FIELDS) {
    if (state.sources[f] !== "described") continue;
    if (f === "problems") a.problems = [];
    else (a as unknown as Record<string, string>)[f] = "";
    delete state.sources[f];
    // A distance implied by a described "online" goes with it.
    if (f === "format" && state.sources.travel_miles === "implied_virtual") {
      a.travel_miles = null;
      delete state.sources.travel_miles;
    }
  }
  const clean = sanitiseAnswers(parsed as Record<string, unknown>);
  const free = (f: SourceField) => {
    const v = (a as unknown as Record<string, unknown>)[f];
    return Array.isArray(v) ? v.length === 0 : !v;
  };
  // Format before budget, so the budget band is checked against the format it belongs to.
  for (const f of ["format", "onset", "age", "weight", "method", "timing", "budget"] as const) {
    if (!clean[f] || !free(f)) continue;
    if (f === "budget" && a.format && clean.budget.startsWith("bt_") !== (a.format === "board_and_train")) continue;
    setSingle(state, f, clean[f], "described");
  }
  if (clean.problems.length && free("problems")) {
    for (const p of clean.problems) toggleMulti(state, "problems", p, true, "described");
  }
  if (clean.breed && free("breed")) {
    a.breed = clean.breed;
    state.sources.breed = "described";
  }
  if (/^\d{5}$/.test(clean.zip) && free("zip")) {
    a.zip = clean.zip;
    state.sources.zip = "described";
  }
}

/**
 * Applies a "widen your search" patch from the preview. Only the distance and the format can be
 * widened, and only to allowed values; anything else in the patch is ignored. Returns whether it applied.
 */
export function applyPatch(state: IntakeState, patch: unknown): boolean {
  if (!patch || typeof patch !== "object") return false;
  const p = patch as Record<string, unknown>;
  let applied = false;
  if (typeof p.format === "string" && OPTIONS.format.includes(p.format as never)) {
    setSingle(state, "format", p.format, "widen");
    applied = true;
  }
  if (typeof p.travel_miles === "number" && (OPTIONS.travel_miles as readonly number[]).includes(p.travel_miles)) {
    setSingle(state, "travel_miles", p.travel_miles, "widen");
    applied = true;
  }
  return applied;
}

/** The sources record /api/intake accepts: OPTIONS keys only. */
export function submitSources(state: IntakeState): Partial<Record<OptionField, Source>> {
  const out: Partial<Record<OptionField, Source>> = {};
  for (const k of Object.keys(OPTIONS) as OptionField[]) {
    const s = state.sources[k];
    if (s) out[k] = s;
  }
  return out;
}
