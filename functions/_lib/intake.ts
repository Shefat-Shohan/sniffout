// Validates an intake submission against the fixed answer options (spec, problem-first intake).

import {
  BITE_DETAIL, BITE_DETAIL_FOR, OPTIONS, RISK_FLAGS, SOURCES,
  type BiteWhen, type BiteWho, type OptionField, type RiskFlag, type Source,
} from "../../site/src/lib/intake-labels.ts";

// OPTIONS moved to site/src/lib/intake-labels.ts so the /match page builds its chips from the same list.
export { OPTIONS };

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

/**
 * Optional context sent with the intake, stored inside intakes.answers (jsonb) so no column migration
 * is needed. Only keys the owner or the page actually sent are present.
 */
export interface IntakeExtras {
  dog_name?: string;
  bite_detail?: { who?: BiteWho; when?: BiteWhen };
  notes?: string;
  owner_words?: string; // AI path only
  sources?: Partial<Record<OptionField, Source>>;
  ai_risk?: RiskFlag;
  preview_shown?: string[]; // preview card refs (16 hex characters), never slugs
  liked?: string[]; // the shown refs the owner hearted
  preview_level?: 1 | 2 | 3;
  preview_eligible?: number;
}

export interface ParsedIntake {
  answers: IntakeAnswers;
  extras: IntakeExtras;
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

/**
 * Validates the answer fields alone (every OPTIONS field plus breed and ZIP). /api/intake and
 * /api/match-preview both use it, so the preview can never accept answers the intake would refuse.
 */
export function parseAnswers(body: unknown): IntakeAnswers {
  if (!body || typeof body !== "object") throw new ValidationError("Invalid request.");
  const b = body as Record<string, unknown>;

  const household = many("who lives with the dog", b.household, OPTIONS.household, 1, 5);
  if (household.includes("none") && household.length > 1) throw new ValidationError("Please check your answer: who lives with the dog.");

  const format = one("training format", b.format, OPTIONS.format);
  const budget = one("budget", b.budget, OPTIONS.budget);
  if ((format === "board_and_train") !== budget.startsWith("bt_")) throw new ValidationError("Please check your answer: budget.");

  const zip = typeof b.zip === "string" ? b.zip.trim() : "";
  if (!/^\d{5}$/.test(zip)) throw new ValidationError("Enter a 5-digit ZIP code.");

  return {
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
  };
}

const isRef = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{16}$/.test(v);
const pickOne = <T extends string>(v: unknown, allowed: readonly T[]): T | undefined => (allowed.includes(v as T) ? (v as T) : undefined);
const intIn = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : undefined;

/**
 * The optional extras. None of them is required and none can fail a submission: a bad value is
 * dropped rather than rejected, because the owner can't fix fields the page filled in. Only the keys
 * listed here are kept, so nothing else the client sends reaches the database.
 */
export function parseExtras(b: Record<string, unknown>, answers: IntakeAnswers, variant: "plain" | "ai"): IntakeExtras {
  const out: IntakeExtras = {};

  const dogName = str(b.dog_name, 40);
  if (dogName) out.dog_name = dogName;

  // Detail only makes sense for a bite that happened.
  if (BITE_DETAIL_FOR.includes(answers.bite) && b.bite_detail && typeof b.bite_detail === "object") {
    const d = b.bite_detail as Record<string, unknown>;
    const detail: { who?: BiteWho; when?: BiteWhen } = {};
    const who = pickOne(d.who, BITE_DETAIL.who);
    const when = pickOne(d.when, BITE_DETAIL.when);
    if (who) detail.who = who;
    if (when) detail.when = when;
    if (who || when) out.bite_detail = detail;
  }

  const notes = str(b.notes, 500);
  if (notes) out.notes = notes;

  // The owner's own description exists only on the AI path; a plain-path body carrying one is ignored.
  const words = variant === "ai" ? str(b.owner_words, 600) : null;
  if (words) out.owner_words = words;

  if (b.sources && typeof b.sources === "object" && !Array.isArray(b.sources)) {
    const sources: Partial<Record<OptionField, Source>> = {};
    for (const [k, v] of Object.entries(b.sources as Record<string, unknown>)) {
      const source = pickOne(v, SOURCES);
      if (k in OPTIONS && source) sources[k as OptionField] = source;
    }
    if (Object.keys(sources).length) out.sources = sources;
  }

  const risk = pickOne(b.ai_risk, RISK_FLAGS);
  if (risk) out.ai_risk = risk;

  // What the preview showed and which cards the owner hearted, so ops can see where their picks differ.
  const shown = Array.isArray(b.preview_shown) ? [...new Set(b.preview_shown.filter(isRef))].slice(0, 3) : [];
  if (shown.length) {
    out.preview_shown = shown;
    const liked = Array.isArray(b.liked) ? [...new Set(b.liked.filter((r): r is string => isRef(r) && shown.includes(r)))] : [];
    if (liked.length) out.liked = liked;
  }
  const level = intIn(b.preview_level, 1, 3);
  if (level) out.preview_level = level as 1 | 2 | 3;
  const eligible = intIn(b.preview_eligible, 0, 500);
  if (eligible !== undefined) out.preview_eligible = eligible;

  return out;
}

export function parseIntake(body: unknown): ParsedIntake {
  if (!body || typeof body !== "object") throw new ValidationError("Invalid request.");
  const b = body as Record<string, unknown>;

  const answers = parseAnswers(b);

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

  const variant = b.variant === "ai" ? "ai" : "plain";
  return {
    answers,
    extras: parseExtras(b, answers, variant),
    contact: { name: str(b.name, 80), email: email.toLowerCase(), phone: str(b.phone, 30) },
    consent: true,
    requestedTrainer: str(b.requested_trainer, 120),
    utm,
    referrer: str(b.referrer, 500),
    isBot: typeof b.website === "string" && b.website.trim() !== "", // honeypot field
    variant,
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
