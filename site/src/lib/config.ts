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
  // Candidates for the 5-metro launch (the Rover teardown's sample metros). Which launch is a decision;
  // pages are built only for metros the database marks as test or live.
  { slug: "denver-co", name: "Denver", state: "CO", lat: 39.7392, lng: -104.9903, radiusMiles: 35 },
  { slug: "phoenix-az", name: "Phoenix", state: "AZ", lat: 33.4484, lng: -112.074, radiusMiles: 45 },
  { slug: "charlotte-nc", name: "Charlotte", state: "NC", lat: 35.2271, lng: -80.8431, radiusMiles: 35 },
  { slug: "tampa-fl", name: "Tampa", state: "FL", lat: 27.9506, lng: -82.4572, radiusMiles: 35 },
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

// Metro x format pages (build plan: "e.g. board-and-train in Austin"). Publish at 5+ programs.
export interface FormatPage {
  slug: string;
  format: "in_home" | "facility" | "virtual" | "board_and_train" | "group";
  noun: string;
  titleSuffix: string;
  intro: string;
}

export const FORMAT_PAGES: FormatPage[] = [
  {
    slug: "board-and-train",
    format: "board_and_train",
    noun: "Board-and-Train Programs",
    titleSuffix: "Prices and Safety Checks",
    intro: "Programs where your dog lives with the trainer for a few weeks. Compare program lengths, all-in prices and each program's safety scorecard.",
  },
  {
    slug: "in-home-dog-training",
    format: "in_home",
    noun: "In-Home Dog Trainers",
    titleSuffix: "Prices and Openings",
    intro: "Trainers who come to your home, where most everyday problems happen. Each one lists how far they travel and any travel fee in the all-in price.",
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
/** Availability wording, the same on cards, the homepage and profiles. */
export const STATUS_LABELS = { accepting: "Taking new clients", waitlist: "Waitlist", full: "Full right now" } as const;
export const OPENINGS_UNKNOWN = "Openings to confirm";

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
