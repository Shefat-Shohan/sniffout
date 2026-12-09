// Product constants from Build Plan v0.1 (and Product Spec v0.1 where the plan defers to it).
// Open decisions are marked DECISION: change them here once settled.

// DECISION (brand name and domain, due 14 Dec): placeholder until chosen.
export const SITE_NAME = "Sniffout";

// DECISION (test metro): the plan's fallback is Austin or Denver if the Google top-10 check isn't done.
export interface Metro {
  slug: string;
  name: string;
  state: string;
  lat: number;
  lng: number;
  radiusMiles: number;
}

export const METROS: Metro[] = [
  { slug: "austin-tx", name: "Austin", state: "TX", lat: 30.2672, lng: -97.7431, radiusMiles: 40 },
];

export const TEST_METRO = METROS[0];

// The 14 intake problems (spec, question 1). Codes match the `problems` table.
export const PROBLEMS = [
  { code: "puppy_basics", label: "Puppy basics and potty training", behaviour: false },
  { code: "leash_pulling", label: "Leash pulling", behaviour: false },
  { code: "barking", label: "Barking", behaviour: false },
  { code: "manners", label: "Jumping and house manners", behaviour: false },
  { code: "recall", label: "Recall (coming when called)", behaviour: false },
  { code: "leash_reactivity", label: "Reacting to dogs or people on leash", behaviour: true },
  { code: "fear_anxiety", label: "Fear or anxiety", behaviour: true },
  { code: "separation", label: "Being left alone", behaviour: true },
  { code: "resource_guarding", label: "Guarding food or toys", behaviour: true },
  { code: "puppy_biting", label: "Puppy biting and mouthing", behaviour: false },
  { code: "aggression_people", label: "Aggression toward people", behaviour: true },
  { code: "aggression_dogs", label: "Aggression toward dogs", behaviour: true },
  { code: "advanced_sport", label: "Advanced, sport or tricks", behaviour: false },
  { code: "service_therapy", label: "Service or therapy dog prep", behaviour: false },
] as const;

export type ProblemCode = (typeof PROBLEMS)[number]["code"] | "scent_work";

export const problemLabel = (code: string): string =>
  PROBLEMS.find((p) => p.code === code)?.label ?? (code === "scent_work" ? "Scent work" : code);

// Metro x problem pages for the test metro: reactive dogs first, then 2 more (build plan).
// DECISION: the second and third problems are a choice; change them here.
export interface ProblemPage {
  slug: string;
  problem: ProblemCode;
  noun: string; // "Reactive Dog Trainers"
  short: string; // "reactive dogs"
  intro: string;
}

export const PROBLEM_PAGES: ProblemPage[] = [
  {
    slug: "reactive-dog-trainers",
    problem: "leash_reactivity",
    noun: "Reactive Dog Trainers",
    short: "reactive dogs",
    intro: "Trainers who list leash reactivity as a specialty: dogs that bark, lunge or freeze at other dogs or people on walks.",
  },
  {
    slug: "puppy-trainers",
    problem: "puppy_basics",
    noun: "Puppy Trainers",
    short: "puppies",
    intro: "Trainers who teach puppy foundations: potty training, mouthing, settling, and the start of good manners.",
  },
  {
    slug: "separation-anxiety-trainers",
    problem: "separation",
    noun: "Separation Anxiety Trainers",
    short: "dogs who struggle when left alone",
    intro: "Trainers who work with dogs that panic, howl or destroy things when left alone.",
  },
];

export const FORMATS = [
  { code: "in_home", label: "In your home" },
  { code: "facility", label: "At the trainer's place" },
  { code: "virtual", label: "Online" },
  { code: "board_and_train", label: "Board-and-train" },
  { code: "group", label: "Group class" },
] as const;

export const formatLabel = (code: string): string => FORMATS.find((f) => f.code === code)?.label ?? code;

// Credential tiers describe the credential, never the person (spec). Draft pending advisor review.
export const CREDENTIAL_TIERS: Record<string, { label: string; blurb: string }> = {
  A: { label: "Certified by exam", blurb: "Certified by exam or practical assessment, with ongoing education" },
  B: { label: "Training school", blurb: "Completed a dog-training school or course" },
  C: { label: "Company-trained", blurb: "Trained by a company to teach its classes" },
  related: { label: "Related skill", blurb: "Useful skills, not a training credential" },
};

// Board-and-train safety scorecard (spec): item code -> label.
export const SCORECARD_ITEMS: { code: string; label: string }[] = [
  { code: "sleeping", label: "Where dogs sleep" },
  { code: "overnight_staff", label: "Overnight staff on site" },
  { code: "dogs_per_trainer", label: "Most dogs per trainer at one time" },
  { code: "owner_visits", label: "Owner visits" },
  { code: "daily_updates", label: "Daily video or photo updates" },
  { code: "tools_used", label: "Tools used during the program" },
  { code: "emergency_vet", label: "Named emergency vet and written plan" },
  { code: "liability_insurance", label: "Liability insurance (care, custody and control)" },
  { code: "refund_contract", label: "Written contract with refund terms" },
  { code: "transfer_sessions", label: "Transfer sessions after pick-up" },
];

// Publish thresholds (spec SEO table): below these a page is noindex and left out of the sitemap.
export const THRESHOLDS = {
  metroHub: 20,
  metroProblem: 8,
  metroFormat: 5,
  metroCost: 10,
};

// Fresh or hidden (spec principle 8).
export const FRESHNESS = {
  availabilityHideDays: 45,
  priceFlagMonths: 12,
};

// Pilot offers on the For trainers page (build plan, pricing test).
export const PILOTS = {
  flat: { price: 99, months: 3 },
  perClient: { regular: 60, boardAndTrain: 150 },
  freeLeadsPerMonth: 2,
  proMonthly: 39,
};
