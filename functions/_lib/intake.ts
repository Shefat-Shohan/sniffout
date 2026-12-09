// Validates an intake submission against the fixed answer options (spec, problem-first intake).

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

export interface IntakeAnswers {
  problems: string[];
  bite: string;
  household: string[];
  onset: string;
  age: string;
  breed: string | null;
  weight: string;
  format: string;
  method: string;
  budget: string;
  zip: string;
  travel_miles: number;
  timing: string;
}

export interface IntakeContact {
  name: string | null;
  email: string;
  phone: string | null;
}

export interface ParsedIntake {
  answers: IntakeAnswers;
  contact: IntakeContact;
  consent: true;
  requestedTrainer: string | null;
  utm: Record<string, string>;
  referrer: string | null;
  isBot: boolean;
  variant: "plain" | "ai";
}

export class ValidationError extends Error {}

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.trim().slice(0, max);
  return s || null;
};

function one<T extends string | number>(field: string, v: unknown, allowed: readonly T[]): T {
  if (!allowed.includes(v as T)) throw new ValidationError(`Please answer: ${field}.`);
  return v as T;
}

function many(field: string, v: unknown, allowed: readonly string[], min: number, max: number): string[] {
  if (!Array.isArray(v)) throw new ValidationError(`Please answer: ${field}.`);
  const out = [...new Set(v.filter((x): x is string => typeof x === "string" && allowed.includes(x)))];
  if (out.length < min || out.length > max || out.length !== v.length) throw new ValidationError(`Please check your answer: ${field}.`);
  return out;
}

export function parseIntake(body: unknown): ParsedIntake {
  if (!body || typeof body !== "object") throw new ValidationError("Invalid request.");
  const b = body as Record<string, unknown>;

  const household = many("who lives with the dog", b.household, OPTIONS.household, 1, 5);
  if (household.includes("none") && household.length > 1) throw new ValidationError("Please check your answer: who lives with the dog.");

  const format = one("training format", b.format, OPTIONS.format);
  const budget = one("budget", b.budget, OPTIONS.budget);
  if ((format === "board_and_train") !== budget.startsWith("bt_")) throw new ValidationError("Please check your answer: budget.");

  const zip = typeof b.zip === "string" ? b.zip.trim() : "";
  if (!/^\d{5}$/.test(zip)) throw new ValidationError("Enter a 5-digit ZIP code.");

  const email = str(b.email, 200);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError("Enter a valid email address.");
  if (b.consent !== true) throw new ValidationError("Please agree so we can share your answers with your matches.");

  const utm: Record<string, string> = {};
  if (b.utm && typeof b.utm === "object") {
    for (const [k, v] of Object.entries(b.utm as Record<string, unknown>).slice(0, 10)) {
      const s = str(v, 200);
      if (/^(utm_[a-z]+|fbclid|gclid)$/.test(k) && s) utm[k] = s;
    }
  }

  return {
    answers: {
      problems: many("what you want help with", b.problems, OPTIONS.problems, 1, 3),
      bite: one("bite history", b.bite, OPTIONS.bite),
      household,
      onset: one("when it started", b.onset, OPTIONS.onset),
      age: one("age", b.age, OPTIONS.age),
      breed: str(b.breed, 80),
      weight: one("weight", b.weight, OPTIONS.weight),
      format,
      method: one("training methods", b.method, OPTIONS.method),
      budget,
      zip,
      travel_miles: one("travel distance", b.travel_miles, OPTIONS.travel_miles),
      timing: one("how soon", b.timing, OPTIONS.timing),
    },
    contact: { name: str(b.name, 80), email: email.toLowerCase(), phone: str(b.phone, 30) },
    consent: true,
    requestedTrainer: str(b.requested_trainer, 120),
    utm,
    referrer: str(b.referrer, 500),
    isBot: typeof b.website === "string" && b.website.trim() !== "", // honeypot field
    variant: b.variant === "ai" ? "ai" : "plain",
  };
}

/** Where the owner came from, for cost per client won by channel. */
export function trafficSource(utm: Record<string, string>, referrer: string | null): string {
  if (utm.utm_source) return utm.utm_source.toLowerCase();
  if (utm.fbclid) return "meta";
  if (utm.gclid) return "google_ads";
  if (!referrer) return "direct";
  try {
    const host = new URL(referrer).hostname.replace(/^www\./, "");
    if (/google\./.test(host)) return "google_organic";
    if (/(facebook|instagram)\.com$/.test(host)) return "meta_organic";
    return host;
  } catch {
    return "unknown";
  }
}
