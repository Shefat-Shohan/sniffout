// Severity routing, decided in code (never by a model).
// DRAFT: a certified behaviour consultant or veterinary behaviourist must review these rules and
// the notice wording before routing goes live on 8 Jan 2027 (build plan, decisions; spec, severity routing).
//
// Level 1: everyday training (puppy basics, manners, leash pulling...). Any qualified trainer.
// Level 2: behaviour problems (reactivity, fear, separation, guarding, aggression) or a minor bite.
//          Trainers need reviews for the problem or a Tier A credential.
// Level 3: a bite that broke skin, or aggression toward people with children or vulnerable adults
//          in the home. Behaviour professionals only; board-and-train only from programs whose lead
//          trainer holds a behaviour-consultant credential.
//
// Shared by the browser (/match shows the notices live), /api/match-preview, /api/intake and ops,
// so it must stay pure: no Node, Cloudflare or DOM imports.

export type Level = 1 | 2 | 3;

export interface SeverityInput {
  problems: string[];
  bite: string; // no | no_break | skin_broken | deep_repeated | not_sure
  household: string[]; // children | vulnerable_adults | other_dogs | cats_other | none
  onset: string; // always | gradual | sudden
  // Risk flag from the AI path's reading of the owner's words (none | bite_mentioned | injury_mentioned |
  // aggression_people | sudden_change). Optional, and unknown values are ignored.
  ai_risk?: string | null;
}

// Flags that lift an everyday case to level 2. A model reading free text is not reliable enough to
// lower a level or to route to level 3: level 3 comes only from bite and household answers the owner taps.
// sudden_change is left out on purpose: the vet note already follows the owner's own onset answer.
export const RAISING_RISK_FLAGS: ReadonlySet<string> = new Set(["bite_mentioned", "injury_mentioned", "aggression_people"]);

export interface Notice {
  kind: "danger" | "warn";
  text: string;
}

export interface Severity {
  level: Level;
  vetNote: boolean;
  reasons: string[];
  notices: Notice[];
}

export const BEHAVIOUR_PROBLEMS = new Set([
  "leash_reactivity",
  "fear_anxiety",
  "separation",
  "resource_guarding",
  "aggression_people",
  "aggression_dogs",
]);

// Fixed text (to be approved by the advisor). Shown on the thank-you screen and in the match email.
export const NOTICES = {
  level3: "Because of what you've told us, we'll match you only with behaviour professionals who work with serious cases. Until you've spoken to one, keep your dog away from situations where it has bitten or come close to biting.",
  medical: "If a person was hurt, get medical care first.",
  vet: "A sudden change in behaviour can have a medical cause, such as pain. Please book a vet check alongside training.",
} as const;

export function assessSeverity(input: SeverityInput): Severity {
  const reasons: string[] = [];
  const vulnerable = input.household.includes("children") || input.household.includes("vulnerable_adults");
  let level: Level = 1;

  if (input.bite === "skin_broken" || input.bite === "deep_repeated") {
    level = 3;
    reasons.push(`bite: ${input.bite}`);
  }
  if (input.problems.includes("aggression_people") && vulnerable) {
    level = 3;
    reasons.push("aggression toward people with children or vulnerable adults in the home");
  }
  if (level < 3) {
    const behaviour = input.problems.filter((p) => BEHAVIOUR_PROBLEMS.has(p));
    if (behaviour.length) {
      level = 2;
      reasons.push(`behaviour problems: ${behaviour.join(", ")}`);
    }
    if (input.bite === "no_break" || input.bite === "not_sure") {
      level = 2;
      reasons.push(`bite: ${input.bite}`);
    }
  }
  if (level === 1 && input.ai_risk && RAISING_RISK_FLAGS.has(input.ai_risk)) {
    level = 2;
    reasons.push(`raised by description: ${input.ai_risk}`);
  }

  const vetNote = input.onset === "sudden";
  const notices: Notice[] = [];
  if (level === 3) notices.push({ kind: "danger", text: NOTICES.level3 });
  if (input.bite === "skin_broken" || input.bite === "deep_repeated") notices.push({ kind: "danger", text: NOTICES.medical });
  if (vetNote) notices.push({ kind: "warn", text: NOTICES.vet });

  return { level, vetNote, reasons, notices };
}
