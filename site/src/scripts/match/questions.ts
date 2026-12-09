// The fixed question bank for /match. Both paths ask from this one list: the plain path shows every
// row on its screen, the AI path shows only the rows for answers its reading of the owner's words left
// empty. A model can nominate which gap comes first, never add a question or change one, so a question
// always reads and validates the same way however the owner got to it.
// Pure: no DOM, so planner.test.ts runs it under Node.
import { PROBLEMS } from "../../lib/config.ts";
import { BITE_DETAIL, BITE_DETAIL_FOR, BITE_DETAIL_LABELS, CHIP_LABELS, OPTIONS } from "../../lib/intake-labels.ts";
import type { Answers } from "./state.ts";

export type QuestionId =
  | "problems" | "onset" | "age" | "weight" | "breed" | "dog_name"
  | "bite" | "bite_detail" | "household"
  | "format" | "budget" | "method" | "zip" | "timing";

/**
 * single: one tap pill (radio). multi: checkboxes. text: an optional free-text field behind a "+ Add" link.
 * zip: the ZIP input plus the distance pills. detail: the optional bite who/when pills.
 */
export type QuestionKind = "single" | "multi" | "text" | "zip" | "detail";

export interface Choice {
  value: string;
  label: string;
  group?: string;
}

export interface Question {
  id: QuestionId;
  /** 1 = your dog and the problem, 2 = safety, 3 = training, place and time. */
  screen: 1 | 2 | 3;
  kind: QuestionKind;
  required: boolean;
  /**
   * Whether a pointer tap folds the row into a one-line answer and opens the next. Never the safety
   * questions: bite and household are always confirmed with a deliberate Continue.
   */
  fold: boolean;
  /** Full-width option rows instead of wrapping pills (long safety answers read better as rows). */
  rows?: boolean;
  title: (dog: string) => string;
  hint?: string;
  /** The answer fields this row fills. */
  fields: (keyof Answers)[];
}

// "Biscuit" or "your dog", for titles that read better with the dog's name.
const yours = (dog: string) => dog || "your dog";

export const QUESTIONS: readonly Question[] = [
  { id: "problems", screen: 1, kind: "multi", required: true, fold: true, title: () => "What do you most want help with?", hint: "Choose up to 3.", fields: ["problems"] },
  { id: "onset", screen: 1, kind: "single", required: true, fold: true, title: () => "When did it start?", fields: ["onset"] },
  { id: "age", screen: 1, kind: "single", required: true, fold: true, title: (d) => `How old is ${yours(d)}?`, fields: ["age"] },
  { id: "weight", screen: 1, kind: "single", required: true, fold: true, title: (d) => `How big is ${yours(d)}?`, fields: ["weight"] },
  { id: "breed", screen: 1, kind: "text", required: false, fold: false, title: () => "Breed", hint: "Optional. A best guess or a mix is fine.", fields: ["breed"] },
  { id: "dog_name", screen: 1, kind: "text", required: false, fold: false, title: () => "Your dog's name", hint: "Optional. We use it to personalise your brief.", fields: ["dog_name"] },

  { id: "bite", screen: 2, kind: "single", required: true, fold: false, rows: true, title: (d) => `Has ${yours(d)} bitten a person or another dog?`, fields: ["bite"] },
  { id: "bite_detail", screen: 2, kind: "detail", required: false, fold: false, title: () => "A little more about the bite", hint: "Optional. Helps the professional prepare.", fields: ["bite_who", "bite_when"] },
  { id: "household", screen: 2, kind: "multi", required: true, fold: false, rows: true, title: (d) => `Who lives with or often visits ${d || "the dog"}?`, hint: "Choose all that apply.", fields: ["household"] },

  { id: "format", screen: 3, kind: "single", required: true, fold: true, title: () => "How would you like training?", fields: ["format"] },
  { id: "budget", screen: 3, kind: "single", required: true, fold: true, title: () => "What's your budget?", fields: ["budget"] },
  { id: "method", screen: 3, kind: "single", required: true, fold: true, title: () => "Which training methods are you open to?", fields: ["method"] },
  { id: "zip", screen: 3, kind: "zip", required: true, fold: true, title: () => "Where are you?", fields: ["zip", "travel_miles"] },
  { id: "timing", screen: 3, kind: "single", required: true, fold: true, title: () => "How soon do you want to start?", fields: ["timing"] },
];

export const questionById = (id: QuestionId): Question => QUESTIONS.find((q) => q.id === id)!;

export const questionsFor = (screen: 1 | 2 | 3): Question[] => QUESTIONS.filter((q) => q.screen === screen);

/** The row that asks for an answer field (the distance sits with the ZIP, the bite detail in its own row). */
export function rowForField(field: keyof Answers): QuestionId {
  if (field === "travel_miles") return "zip";
  if (field === "bite_who" || field === "bite_when") return "bite_detail";
  return field as QuestionId;
}

/** Rows that only make sense after another answer. */
export function isVisible(q: Question, a: Answers): boolean {
  if (q.id === "bite_detail") return BITE_DETAIL_FOR.includes(a.bite);
  return true;
}

/** Budget bands follow the format: whole-program prices for board-and-train, per-session otherwise. */
export const budgetBands = (format: string): readonly string[] =>
  OPTIONS.budget.filter((b) => b.startsWith("bt_") === (format === "board_and_train"));

const GROUP_EVERYDAY = "Everyday training";
const GROUP_BEHAVIOUR = "Behaviour";

/** The options for a single or multi row, labelled exactly as the owner taps them. */
export function choicesFor(id: QuestionId, a: Answers): Choice[] {
  switch (id) {
    case "problems":
      // Everyday training first: most owners are here for manners and puppies, not behaviour cases.
      return [...PROBLEMS.filter((p) => !p.behaviour), ...PROBLEMS.filter((p) => p.behaviour)].map((p) => ({
        value: p.code,
        label: p.label,
        group: p.behaviour ? GROUP_BEHAVIOUR : GROUP_EVERYDAY,
      }));
    case "budget":
      return budgetBands(a.format).map((v) => ({ value: v, label: CHIP_LABELS.budget[v] }));
    case "onset": case "age": case "weight": case "bite": case "household": case "format": case "method": case "timing":
      return OPTIONS[id].map((v) => ({ value: String(v), label: CHIP_LABELS[id][String(v)] }));
    default:
      return [];
  }
}

export const DISTANCE_CHOICES: Choice[] = OPTIONS.travel_miles.map((v) => ({ value: String(v), label: CHIP_LABELS.travel_miles[String(v)] }));

export const BITE_WHO_CHOICES: Choice[] = BITE_DETAIL.who.map((v) => ({ value: v, label: BITE_DETAIL_LABELS.who[v] }));
export const BITE_WHEN_CHOICES: Choice[] = BITE_DETAIL.when.map((v) => ({ value: v, label: BITE_DETAIL_LABELS.when[v] }));

/** About 40 common breeds for the breed field's suggestions. Free text is still accepted. */
export const BREEDS: readonly string[] = [
  "Mixed breed", "Labrador Retriever", "Golden Retriever", "German Shepherd", "French Bulldog", "Bulldog", "Poodle",
  "Goldendoodle", "Labradoodle", "Beagle", "Rottweiler", "Dachshund", "German Shorthaired Pointer", "Pembroke Welsh Corgi",
  "Australian Shepherd", "Yorkshire Terrier", "Boxer", "Cavalier King Charles Spaniel", "Doberman Pinscher", "Great Dane",
  "Miniature Schnauzer", "Siberian Husky", "Bernese Mountain Dog", "Shih Tzu", "Boston Terrier", "Pomeranian", "Havanese",
  "Shetland Sheepdog", "Border Collie", "Cocker Spaniel", "Chihuahua", "Pit Bull Terrier", "American Staffordshire Terrier",
  "Belgian Malinois", "Australian Cattle Dog", "Blue Heeler", "Great Pyrenees", "Mastiff", "Vizsla", "Weimaraner",
  "Jack Russell Terrier", "Maltese", "Pug",
];
