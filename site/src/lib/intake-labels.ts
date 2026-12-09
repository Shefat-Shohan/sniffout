// The intake's fixed answer options and their human labels, shared by the /match page (chips, the brief),
// the Functions (validation, the AI parse schema) and the trainer-facing summary, so a code can never mean
// two things in two places. Pure: no Node, Cloudflare or DOM imports, so it runs in the browser too.
import { FORMATS, PROBLEMS } from "./config.ts";

/** Every value /api/intake accepts for each answer (spec, problem-first intake). */
export const OPTIONS = {
  problems: ["puppy_basics", "leash_pulling", "barking", "manners", "recall", "leash_reactivity", "fear_anxiety", "separation",
    "resource_guarding", "puppy_biting", "aggression_people", "aggression_dogs", "advanced_sport", "service_therapy"],
  bite: ["no", "no_break", "skin_broken", "deep_repeated", "not_sure"],
  household: ["children", "vulnerable_adults", "other_dogs", "cats_other", "none"],
  onset: ["always", "gradual", "sudden"],
  age: ["under_6m", "6_12m", "1_3y", "3_8y", "over_8y"],
  weight: ["under_25", "25_60", "over_60"],
  format: ["in_home", "facility", "virtual", "board_and_train", "group", "any"],
  method: ["reward_only", "any", "not_sure"],
  budget: ["session_under_100", "session_100_150", "session_over_150", "bt_under_2000", "bt_2000_3500", "bt_over_3500"],
  travel_miles: [10, 20, 30],
  timing: ["week", "month", "flexible"],
} as const;

export type OptionField = keyof typeof OPTIONS;
export const OPTION_FIELDS = Object.keys(OPTIONS) as OptionField[];

// Bite answers that open the optional "who was bitten / how recently" detail. A "no" or "not sure"
// has nothing to describe, so detail sent with those is dropped.
export const BITE_DETAIL_FOR: readonly string[] = ["no_break", "skin_broken", "deep_repeated"];

/** Optional bite detail. Context for the professional only; it never changes severity. */
export const BITE_DETAIL = {
  who: ["person", "dog", "both"],
  when: ["last_month", "1_6_months", "over_6_months"],
} as const;

export type BiteWho = (typeof BITE_DETAIL.who)[number];
export type BiteWhen = (typeof BITE_DETAIL.when)[number];

/**
 * Where each answer came from, so ops can tell an owner's tap from a default or a model's reading:
 * owner = tapped; described = filled from the owner's words on the AI path; trainer_default = preset
 * because the chosen trainer offers one format; implied_virtual = travel set to 30 because online
 * training ignores distance; widen = applied from a "widen your search" button.
 */
export const SOURCES = ["owner", "described", "trainer_default", "implied_virtual", "widen"] as const;
export type Source = (typeof SOURCES)[number];

/** The one risk enum the AI parse may return. Bite and household themselves are always owner taps. */
export const RISK_FLAGS = ["none", "bite_mentioned", "injury_mentioned", "aggression_people", "sudden_change"] as const;
export type RiskFlag = (typeof RISK_FLAGS)[number];

// Short answer labels, as trainers and ops read them in the lead email, the ops panel and the portal.
// Also the folded one-line answer and the brief's chips on /match.
export const ANSWER_LABELS: Record<string, Record<string, string>> = {
  bite: { no: "No", no_break: "Yes, skin not broken", skin_broken: "Yes, skin broken", deep_repeated: "Yes, deep or repeated bites", not_sure: "Not sure" },
  household: { children: "Children", vulnerable_adults: "Older or vulnerable adults", other_dogs: "Other dogs", cats_other: "Cats or other pets", none: "None of these" },
  onset: { always: "Always been this way", gradual: "Built up over time", sudden: "Suddenly, in the last few weeks" },
  age: { under_6m: "Under 6 months", "6_12m": "6–12 months", "1_3y": "1–3 years", "3_8y": "3–8 years", over_8y: "Over 8 years" },
  weight: { under_25: "Under 25 lb", "25_60": "25–60 lb", over_60: "Over 60 lb" },
  method: { reward_only: "Reward-based only", any: "Open to any method", not_sure: "Not sure" },
  budget: {
    session_under_100: "Under $100 a session", session_100_150: "$100–150 a session", session_over_150: "Over $150 a session",
    bt_under_2000: "Under $2,000 (board-and-train)", bt_2000_3500: "$2,000–3,500 (board-and-train)", bt_over_3500: "Over $3,500 (board-and-train)",
  },
  timing: { week: "Within a week", month: "Within a month", flexible: "Flexible" },
};

const problemLabels: Record<string, string> = Object.fromEntries(PROBLEMS.map((p) => [p.code, p.label]));
const formatLabels: Record<string, string> = { ...Object.fromEntries(FORMATS.map((f) => [f.code, f.label])), any: "No preference" };

// The text on each option the owner taps, worded as a reply to the question. Kept exactly as the
// /match page has always shown them, so owners who return mid-way see the same choices.
export const CHIP_LABELS: Record<OptionField, Record<string, string>> = {
  problems: problemLabels,
  bite: { no: "No", no_break: "Yes, but the skin wasn't broken", skin_broken: "Yes, and the skin was broken", deep_repeated: "Yes, deep or repeated bites", not_sure: "Not sure" },
  household: ANSWER_LABELS.household,
  onset: { always: "It's always been this way", gradual: "It built up over time", sudden: "Suddenly, in the last few weeks" },
  age: ANSWER_LABELS.age,
  weight: ANSWER_LABELS.weight,
  format: formatLabels,
  method: ANSWER_LABELS.method,
  budget: {
    session_under_100: "Under $100 a session", session_100_150: "$100–150 a session", session_over_150: "Over $150 a session",
    bt_under_2000: "Under $2,000 for the program", bt_2000_3500: "$2,000–3,500", bt_over_3500: "Over $3,500",
  },
  travel_miles: { "10": "10 miles", "20": "20 miles", "30": "30 miles" },
  timing: { week: "Within a week", month: "Within a month", flexible: "I'm flexible" },
};

// Bite detail. Draft wording, pending the advisor's sign-off with the rest of the safety copy.
export const BITE_DETAIL_LABELS = {
  who: { person: "A person", dog: "Another dog", both: "A person and a dog" },
  when: { last_month: "In the last month", "1_6_months": "1–6 months ago", over_6_months: "Over 6 months ago" },
} as const satisfies { who: Record<BiteWho, string>; when: Record<BiteWhen, string> };

/** Short badges for where an answer came from (ops view, and the brief's "from your words" marker). */
export const SOURCE_LABELS: Record<Source, string> = {
  owner: "Owner's answer",
  described: "From their words",
  trainer_default: "Trainer's only format",
  implied_virtual: "Online, so distance doesn't matter",
  widen: "Widened search",
};

/** What the owner's description mentioned, as trainers and ops read it. */
export const RISK_FLAG_LABELS: Record<RiskFlag, string> = {
  none: "Nothing flagged",
  bite_mentioned: "Mentioned a bite",
  injury_mentioned: "Mentioned an injury",
  aggression_people: "Mentioned aggression toward people",
  sudden_change: "Mentioned a sudden change",
};

/** The short label for one answer value, falling back to the code so nothing renders blank. */
export function answerLabel(field: OptionField, value: string | number): string {
  const v = String(value);
  if (field === "problems") return problemLabels[v] ?? v;
  if (field === "format") return formatLabels[v] ?? v;
  if (field === "travel_miles") return CHIP_LABELS.travel_miles[v] ?? `${v} miles`;
  return ANSWER_LABELS[field]?.[v] ?? v;
}

/** The label on the option the owner taps for one answer value. */
export function chipLabel(field: OptionField, value: string | number): string {
  return CHIP_LABELS[field][String(value)] ?? answerLabel(field, value);
}
