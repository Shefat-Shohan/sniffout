// Local stand-in for the model behind /api/parse-intake, so the AI path can be demoed and tested on a
// laptop with no OpenAI key. It is a plain keyword and pattern reader: good enough to show the flow,
// never meant to be accurate. Its output goes through the same sanitise() as the model's, so it can't
// show anything the real path couldn't. fixtureAllowed() keeps it to local runs only.
import { answerLabel, type RiskFlag } from "../../site/src/lib/intake-labels.ts";
import type { Env } from "./env.ts";

/** The raw shape the model returns under PARSE_SCHEMA, before sanitise(). */
export interface RawParse {
  problems: string[];
  onset: string | null;
  age: string | null;
  breed: string | null;
  weight: string | null;
  format: string | null;
  method: string | null;
  budget: string | null;
  zip: string | null;
  timing: string | null;
  answer_line: string;
  clarify: string | null;
  risk_flag: RiskFlag;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

function isLocalUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * True only for a local demo: the switch is on, there is no OpenAI key (so a real deployment always
 * uses the model), the database is local, and the request itself came to localhost. A production
 * environment that copied the switch by mistake still gets the plain-path fallback.
 */
export function fixtureAllowed(env: Pick<Env, "PARSE_FIXTURES" | "OPENAI_API_KEY" | "SUPABASE_URL">, request: Request): boolean {
  return env.PARSE_FIXTURES === "true" && !env.OPENAI_API_KEY && isLocalUrl(env.SUPABASE_URL) && isLocalUrl(request.url);
}

// ---------- Reading the text ----------

/** True when the pattern appears at least once without a "never", "not" or "no" just before it in the same clause. */
function affirmed(t: string, re: RegExp): boolean {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  for (const m of t.matchAll(g)) {
    const before = t.slice(Math.max(0, (m.index ?? 0) - 30), m.index);
    if (/\b(?:never|not|no|nor|without|hasn't|hasnt|didn't|didnt|doesn't|doesnt|won't|wont|isn't)\b[^.,;!?]*$/.test(before)) continue;
    return true;
  }
  return false;
}

const PEOPLE =
  "(?:people|person|someone|somebody|strangers?|visitors?|guests?|kids?|children|child|toddlers?|babies|baby|men|women|man|woman|humans?|me|us" +
  "|(?:my|our|a|the)\\s+(?:husband|wife|partner|son|daughter|kids?|children|boyfriend|girlfriend|mom|dad|mother|father|family|friend|roommate|neighbou?r(?!s?'s?\\s+dogs?)s?|mail\\s?man|mail\\s+carrier|vet|groomer|guest|visitor))";
const DOGS = "(?:(?:other|another|a|an|the|my|our|his|her|their)\\s+)?(?:\\w+'s?\\s+)?(?:dogs?|pups?|puppy|puppies)\\b";
const BITE_WORD = "(?:bit|bites|bitten|biting|bite|attacked|attacks|attacking)";

const BITE_PERSON = new RegExp(`\\b${BITE_WORD}\\s+${PEOPLE}\\b|\\b${PEOPLE}\\s+(?:was|got|has\\s+been)\\s+bitten`);
const BITE_DOG = new RegExp(`\\b${BITE_WORD}\\s+${DOGS}`);
// A real bite or snap. Bites aimed at things (the leash, toys) are not bites in this sense.
const BITE_RISK = /\b(?:bit|bitten|bites?|biting|snap(?:s|ped|ping)?\s+at|attack(?:s|ed|ing)?)\b(?!\s+(?:the\s+|his\s+|her\s+|its\s+|at\s+)?(?:leash|lead|tail|paws?|toys?|bones?|balls?|ropes?|furniture|chews?|sticks?|inhibition))/;
const INJURY = /\binjur\w*|\bstitch\w*|\bhospital\w*|emergency\s+room|urgent\s+care|\bbled\b|\bbleed\w*|\bblood\b|drew\s+blood|\bpunctur\w*|broke\s+(?:the\s+)?skin|\bwounds?\b|\bhurt\s+(?:my|our|a|the|someone|somebody|him|her|them|another|people|kids?)\b/;
const PUPPY = /\bpup(?:py|pies|s)?\b/;

/** Each problem with the common ways owners describe it, most important first (the order they're kept in). */
const PROBLEM_RULES: [string, RegExp][] = [
  ["aggression_people", new RegExp(`aggress\\w*\\s+(?:toward|towards|to|at|with|around)\\s+${PEOPLE}|(?:people|human|stranger)[- ]aggress\\w*|growl\\w*\\s+(?:and\\s+\\w+\\s+)?at\\s+${PEOPLE}|snap(?:s|ped|ping)?\\s+at\\s+${PEOPLE}`)],
  ["aggression_dogs", new RegExp(`aggress\\w*\\s+(?:toward|towards|to|at|with|around)\\s+${DOGS}|dog[- ]aggress\\w*|\\b(?:fight|fights|fighting|fought)\\b[^.]{0,20}\\bdogs?\\b|snap(?:s|ped|ping)?\\s+at\\s+${DOGS}`)],
  ["resource_guarding", /resource[- ]guard\w*|guard\w*\s+(?:(?:his|her|its|their|the|my|our)\s+)?(?:food|bowl|toys?|bones?|chews?|treats?|bed|couch|spot|crate|stuff|things)|possessive|growl\w*\s+(?:when|if)\b[^.]{0,40}\b(?:food|bowl|toys?|bones?|chews?|treats?|eating)/],
  ["leash_reactivity", /\blung\w*|\breactiv\w*|leash[- ]aggress\w*|\bbark\w*\s+(?:and\s+\w+\s+)?at\s+(?:other\s+)?(?:dogs|cars|bikes|bicycles|joggers|runners|skateboards|squirrels)\b|\b(?:goes|going|go|went)\s+(?:crazy|nuts|ballistic|berserk)\s+(?:at|when|on)\b|\b(?:on|during)\s+(?:walks?|(?:the\s+)?leash)\b[^.]{0,30}\b(?:dogs|people)\b|\b(?:dogs|people)\b[^.]{0,20}\bon\s+(?:walks?|(?:the\s+)?leash)\b/],
  ["separation", /separation|when\s+(?:i|we)\s+(?:leave|go\s+out|go\s+to\s+work|am\s+gone|are\s+gone)|when\s+(?:i'm|we're)\s+(?:gone|away|out|at\s+work)|left\s+alone|home\s+alone|alone\s+(?:at\s+home|in\s+the\s+house)|while\s+(?:i'm|we're|i\s+am|we\s+are)\s+(?:away|gone|out|at\s+work)/],
  ["fear_anxiety", /\bscared|\bafraid|\bfear(?!\s*-?\s*free)\w*|\banxious|\banxiety|\bnervous|\bshy\b|\btimid|\bskittish|\btrembl\w*|\bshak(?:es|ing)\b|\bcower\w*|\bhid(?:es|ing)\b|\bthunder|\bfireworks|\bpanic\w*/],
  ["puppy_biting", /\bmouth(?:ing|y|s)\b|\bnip(?:s|ping|py|ped)?\b|\bteething|land\s*shark|sharp\s+teeth|play[- ]?bit\w*|\b(?:bites|biting|bite|bit)\s+(?:my\s+|our\s+|the\s+)?(?:hands?|ankles?|feet|fingers?|toes|clothes|pants|sleeves?|shoes|hair|legs?|arms?)\b/],
  ["puppy_basics", /\bpotty|house[- ]?(?:train|break)\w*|housebroken|\btoilet|accidents?\s+(?:in|inside|on|at)\b|\bpee\w*\s+(?:in|inside|on)\b|\bpoop\w*\s+(?:in|inside|on)\b|crate[- ]?train\w*|\bnew\s+pup(?:py)?\b|\bfirst\s+pup(?:py)?\b|puppy\s+(?:basics|class(?:es)?|training|school|kindergarten|foundations)/],
  ["service_therapy", /service\s+dog|therapy\s+dog|emotional\s+support|psychiatric\s+service|assistance\s+dog|public\s+access/],
  ["recall", /\brecall\b|come\s+(?:back\s+)?when\s+(?:called|i\s+call|we\s+call)|comes?\s+when\s+called|(?:won't|doesn't|does\s+not|will\s+not|never)\s+come(?:\s+back)?\b|\b(?:runs?|ran)\s+(?:off|away)\b|\bbolt\w*|\bescap\w*/],
  ["leash_pulling", /\bpull\w*\b[^.]{0,30}\b(?:leash|lead|walks?|me|arm|harness)\b|leash[- ]pull\w*|\bdrags?\s+me\b|loose[- ]leash|walk\w*\s+(?:nicely|politely)|\bheel(?:ing)?\b/],
  ["manners", /\bjump\w*\s+(?:up|on)\b|counter[- ]?surf\w*|\bsteal\w*\s+(?:food|things|socks|shoes)|\bmanners|\bobedien\w*|basic\s+(?:commands|training|cues)|(?:won't|doesn't|does\s+not|will\s+not)\s+(?:listen|settle|sit|stay|calm\s+down)|\bchew\w*\s+(?:on\s+)?(?:everything|furniture|shoes|the\s+couch|things)|\bdestructive|\bhyper\w*|\bzoomies|door[- ]?dash\w*/],
  ["barking", /\bbark\w*|\bhowl\w*|\bwhin(?:e|es|ing)\b/],
  ["advanced_sport", /\bagility|\bsports?\b|\btricks?\b|\bcompetition|\brally\b|obedience\s+(?:trials?|titles?)|scent\s*work|nose\s*work|dock\s+diving|flyball|herding|schutzhund|canine\s+good\s+citizen|\bcgc\b|\bfrisbee|disc\s+dog/],
];

// With reactivity already found, barking only counts when it is clearly its own problem
// ("barks at the door"), not the noise a reactive dog makes on a walk.
const BARKING_ALONE = /\b(?:bark|howl|whin)\w*\s+(?:at|when)\s+(?:the\s+)?(?:door|doorbell|window|mail\w*|night|neighbou?rs?|tv|noises?|everything|nothing)|\bbark\w*\s+(?:all\s+day|all\s+night|constantly|non-?stop|at\s+night)|nuisance\s+bark|(?:won't|doesn't|does\s+not|will\s+not|never)\s+stop\s+bark\w*|excessive\s+bark\w*|demand\s+bark\w*/;

const WORD_NUMBERS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
};
const NUM = `(\\d{1,2}(?:\\.\\d)?|${Object.keys(WORD_NUMBERS).join("|")})`;
const AGE_RE = new RegExp(`\\b${NUM}\\s*-?\\s*(years?|yrs?|y\\/?o|months?|mos?|weeks?|wks?)\\b(\\s*-?\\s*old)?`, "g");

function ageBand(months: number): string {
  if (months < 6) return "under_6m";
  if (months < 12) return "6_12m";
  if (months < 36) return "1_3y";
  if (months <= 96) return "3_8y";
  return "over_8y";
}

function findAge(t: string): string | null {
  for (const m of t.matchAll(AGE_RE)) {
    const [, numText, unit, old] = m;
    const n = WORD_NUMBERS[numText] ?? Number(numText);
    const before = t.slice(Math.max(0, (m.index ?? 0) - 16), m.index);
    const after = t.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 6);
    const isYear = /^y/.test(unit);
    const isWeek = /^w/.test(unit);
    const saysOld = Boolean(old) || /^y\/?o$/.test(unit);
    // "12 weeks" is an age; "for 2 weeks", "in a month" or "2 weeks ago" are durations.
    const duration = /\b(?:for|past|last|in|within|every|next|over|about|per|twice|once|times)\s*$/.test(before) || /^\s*ago\b/.test(after);
    const stated = /\b(?:is|he's|she's|he\s+is|she\s+is|aged?|turned|turning|almost|nearly)\s*$/.test(before);
    const accept = saysOld || stated || (!isYear && !duration && /\d/.test(numText));
    if (!accept || !Number.isFinite(n) || n <= 0) continue;
    return ageBand(isYear ? n * 12 : isWeek ? n / 4.345 : n);
  }
  if (/\b(?:senior|elderly|geriatric)\b/.test(t)) return "over_8y";
  if (/\b(?:adolescent|teenager|teenage)\b/.test(t)) return "6_12m";
  if (PUPPY.test(t)) return "under_6m";
  return null;
}

// ~45 common US breeds, with aliases owners use and a typical adult weight band (used only when the
// text gives no weight). Generic types at the end catch "a shepherd mix" without guessing the breed.
const BREEDS: { name: string; aliases: string[]; weight: string | null }[] = [
  { name: "Labrador Retriever", aliases: ["labrador retriever", "labrador", "lab"], weight: "25_60" },
  { name: "Golden Retriever", aliases: ["golden retriever", "golden"], weight: "25_60" },
  { name: "German Shepherd", aliases: ["german shepherd", "gsd"], weight: "25_60" },
  { name: "French Bulldog", aliases: ["french bulldog", "frenchie"], weight: "under_25" },
  { name: "English Bulldog", aliases: ["english bulldog", "bulldog"], weight: "25_60" },
  { name: "Goldendoodle", aliases: ["goldendoodle"], weight: "25_60" },
  { name: "Labradoodle", aliases: ["labradoodle"], weight: "25_60" },
  { name: "Poodle", aliases: ["standard poodle", "miniature poodle", "toy poodle", "poodle"], weight: null },
  { name: "Beagle", aliases: ["beagle"], weight: "under_25" },
  { name: "Rottweiler", aliases: ["rottweiler", "rottie"], weight: "over_60" },
  { name: "Dachshund", aliases: ["dachshund", "doxie", "wiener dog"], weight: "under_25" },
  { name: "German Shorthaired Pointer", aliases: ["german shorthaired pointer", "gsp"], weight: "25_60" },
  { name: "Corgi", aliases: ["corgi"], weight: "under_25" },
  { name: "Australian Shepherd", aliases: ["australian shepherd", "aussie"], weight: "25_60" },
  { name: "Yorkshire Terrier", aliases: ["yorkshire terrier", "yorkie"], weight: "under_25" },
  { name: "Cavalier King Charles Spaniel", aliases: ["cavalier king charles spaniel", "cavalier"], weight: "under_25" },
  { name: "Doberman", aliases: ["doberman pinscher", "doberman", "dobie"], weight: "over_60" },
  { name: "Boxer", aliases: ["boxer"], weight: "25_60" },
  { name: "Miniature Schnauzer", aliases: ["miniature schnauzer", "schnauzer"], weight: "under_25" },
  { name: "Cane Corso", aliases: ["cane corso"], weight: "over_60" },
  { name: "Great Dane", aliases: ["great dane"], weight: "over_60" },
  { name: "Shih Tzu", aliases: ["shih tzu", "shihtzu"], weight: "under_25" },
  { name: "Siberian Husky", aliases: ["siberian husky", "husky"], weight: "25_60" },
  { name: "Bernese Mountain Dog", aliases: ["bernese mountain dog", "bernese", "berner"], weight: "over_60" },
  { name: "Pomeranian", aliases: ["pomeranian"], weight: "under_25" },
  { name: "Boston Terrier", aliases: ["boston terrier"], weight: "under_25" },
  { name: "Havanese", aliases: ["havanese"], weight: "under_25" },
  { name: "Shetland Sheepdog", aliases: ["shetland sheepdog", "sheltie"], weight: "under_25" },
  { name: "Border Collie", aliases: ["border collie"], weight: "25_60" },
  { name: "Chihuahua", aliases: ["chihuahua"], weight: "under_25" },
  { name: "Pit Bull", aliases: ["american pit bull terrier", "pit bull", "pitbull", "pittie", "pibble", "staffy", "staffie"], weight: "25_60" },
  { name: "Australian Cattle Dog", aliases: ["australian cattle dog", "blue heeler", "red heeler", "cattle dog", "heeler"], weight: "25_60" },
  { name: "Belgian Malinois", aliases: ["belgian malinois", "malinois"], weight: "25_60" },
  { name: "Bichon Frise", aliases: ["bichon frise", "bichon"], weight: "under_25" },
  { name: "Maltese", aliases: ["maltese"], weight: "under_25" },
  { name: "Cocker Spaniel", aliases: ["cocker spaniel", "cocker"], weight: "under_25" },
  { name: "Jack Russell Terrier", aliases: ["jack russell terrier", "jack russell"], weight: "under_25" },
  { name: "Great Pyrenees", aliases: ["great pyrenees", "pyrenees"], weight: "over_60" },
  { name: "Akita", aliases: ["akita"], weight: "over_60" },
  { name: "Shiba Inu", aliases: ["shiba inu", "shiba"], weight: "under_25" },
  { name: "Mastiff", aliases: ["mastiff"], weight: "over_60" },
  { name: "Weimaraner", aliases: ["weimaraner"], weight: "25_60" },
  { name: "Vizsla", aliases: ["vizsla"], weight: "25_60" },
  { name: "Pug", aliases: ["pug"], weight: "under_25" },
  { name: "Basset Hound", aliases: ["basset hound", "basset"], weight: "25_60" },
  { name: "Greyhound", aliases: ["greyhound"], weight: "25_60" },
  { name: "Shepherd", aliases: ["shepherd"], weight: null },
  { name: "Retriever", aliases: ["retriever"], weight: null },
  { name: "Doodle", aliases: ["doodle"], weight: null },
  { name: "Terrier", aliases: ["terrier"], weight: null },
  { name: "Spaniel", aliases: ["spaniel"], weight: null },
  { name: "Hound", aliases: ["hound"], weight: null },
];

function findBreed(t: string): { name: string; weight: string | null } | null {
  for (const b of BREEDS) {
    for (const alias of b.aliases) {
      const m = new RegExp(`\\b${alias}s?\\b(\\s*(?:mix|mixed|cross|x)\\b)?`).exec(t);
      if (m) return { name: m[1] ? `${b.name} mix` : b.name, weight: m[1] ? null : b.weight };
    }
  }
  if (/\b(?:mutt|mixed[- ]breed)\b/.test(t)) return { name: "Mixed breed", weight: null };
  return null;
}

function weightBand(lb: number): string {
  if (lb < 25) return "under_25";
  if (lb <= 60) return "25_60";
  return "over_60";
}

function findWeight(t: string, breedWeight: string | null): string | null {
  const m = /\b(\d{1,3}(?:\.\d)?)\s*-?\s*(lbs?|pounds?|kgs?|kilos?)\b/.exec(t);
  if (m) return weightBand(/^k/.test(m[2]) ? Number(m[1]) * 2.2 : Number(m[1]));
  if (/\b(?:small|tiny)\b(?!\s+(?:children|kids?|child|apartment|house|home|space|yard|bit|amount|problem|issue|budget))|\blittle\s+(?:dog|guy|girl|boy|one|pup|puppy|breed)\b|\btoy\s+(?:breed|dog)\b/.test(t)) return "under_25";
  if (/\bmedium(?:[- ]sized?)?\b|\bmid[- ]sized?\b/.test(t)) return "25_60";
  if (/\b(?:large|giant|huge|big)\s+(?:dog|breed|guy|girl|boy|pup|puppy|one)\b|\b(?:large|giant|extra[- ]large)[- ]breed\b/.test(t)) return "over_60";
  return breedWeight;
}

const FORMAT_RULES: [string, RegExp][] = [
  ["board_and_train", /board(?:ing)?\s*-?\s*(?:and|&|n|'n')\s*-?\s*train\w*|board\s+(?:him|her|them)\s+(?:and|&)\s+train|\bb&t\b|send\s+(?:him|her|them|it|the\s+dog|our\s+dog|my\s+dog)\s+(?:away|off)\b|residential\s+train\w*|training\s+camp/],
  ["in_home", /in[- ]home|at\s+(?:my|our)\s+(?:home|house|place|apartment)|come\s+to\s+(?:my|our|the)\s+(?:home|house|place)|comes?\s+to\s+(?:us|me)\b|home\s+visits?/],
  ["virtual", /\bonline\b|\bvirtual\w*|\bzoom\b|video\s+(?:calls?|sessions?|lessons?|chat)|remote\s+(?:sessions?|lessons?|training)/],
  ["group", /group\s+(?:class\w*|lessons?|training|sessions?)|\bclass(?:es)?\b/],
  ["facility", /\bfacility|training\s+(?:center|centre|school|gym)|day\s+training|drop[- ]?off|(?:go|drive|bring\s+(?:him|her|them|it))\s+to\s+(?:a|the|their)\s+(?:trainer|facility)/],
  ["any", /(?:any|either|whatever)\s+format|no\s+preference|(?:don't|do\s+not)\s+(?:mind|care)\s+(?:how|where)/],
];

/** The format mentioned first wins, as an owner usually leads with what they want. */
function findFormat(t: string): string | null {
  let best: { code: string; at: number } | null = null;
  for (const [code, re] of FORMAT_RULES) {
    const m = re.exec(t);
    if (m && (!best || m.index < best.at)) best = { code, at: m.index };
  }
  return best?.code ?? null;
}

const UNDER = /^(?:under|less\s+than|below|max(?:imum)?|up\s+to|no\s+more\s+than|at\s+most)/;
const OVER = /^(?:over|more\s+than|above|at\s+least)/;
const QUAL = "(under|less\\s+than|below|max(?:imum)?|up\\s+to|no\\s+more\\s+than|at\\s+most|over|more\\s+than|above|at\\s+least|around|about|roughly|approximately|~)";
const NOT_MONEY = "(?!\\s*(?:-|\\s)?\\s*(?:lbs?|pounds?|kgs?|kilos?|years?|yrs?|months?|mos?|weeks?|wks?|days?|miles?|mi\\b|minutes?|mins?|hours?|%|times))";
const MONEY_RES = [
  new RegExp(`(?:${QUAL}\\s*)?\\$\\s?(\\d[\\d,]*(?:\\.\\d+)?)\\s*(k)?\\b`),
  new RegExp(`(?:${QUAL}\\s*)?(\\d[\\d,]*)\\s*(k)?\\s*(?:dollars|bucks|usd)\\b`),
  new RegExp(`\\b(?:budget|spend|afford|pay|paying|price|cost|costs)\\b[^.\\d$]{0,25}?(?:${QUAL}\\s*)?(\\d[\\d,]*)\\s*(k)?\\b${NOT_MONEY}`),
  new RegExp(`\\b${QUAL}\\s+(\\d[\\d,]*)\\s*(k)?\\b${NOT_MONEY}`),
];

function findBudget(t: string, boardAndTrain: boolean): string | null {
  for (const re of MONEY_RES) {
    const m = re.exec(t);
    if (!m) continue;
    const qual = m[1] ?? "";
    const digits = m[2].replace(/,/g, "");
    if (/^\d{5}$/.test(digits) && !m[3]) continue; // a ZIP, not a price
    const n = Number(digits) * (m[3] ? 1000 : 1);
    if (!Number.isFinite(n) || n < 20) continue;
    const under = UNDER.test(qual);
    const over = OVER.test(qual);
    if (boardAndTrain) {
      if (n < 300) return null; // a per-session amount said alongside board-and-train: ask instead of guessing
      if (n < 2000 || (n === 2000 && under)) return "bt_under_2000";
      if (n < 3500 || (n === 3500 && !over)) return "bt_2000_3500";
      return "bt_over_3500";
    }
    if (n > 500) return null; // too high for a session and no board-and-train in sight: ask instead
    if (n < 100 || (n === 100 && under)) return "session_under_100";
    if (n < 150 || (n === 150 && !over)) return "session_100_150";
    return "session_over_150";
  }
  if (!boardAndTrain && /\b(?:cheap|affordable|inexpensive|low[- ]cost|tight\s+budget|on\s+a\s+budget|low\s+budget)\b/.test(t)) return "session_under_100";
  return null;
}

function findMethod(t: string): string | null {
  if (/reward[- ]based|positive[- ](?:reinforcement|only)|positive\s+(?:reinforcement|methods?|training|trainers?)|purely\s+positive|force[- ]free|fear[- ]free|\br\+|\bno\s+(?:prongs?|shock|e-?collars?|choke|aversives?|punishment|corrections?|pain)\b|(?:don't|do\s+not|won't)\s+want\s+(?:a\s+|any\s+)?(?:prongs?|shock|e-?collars?|choke|aversives?|punishment)|gentle\s+(?:methods?|training)|\bclicker|treat[- ]based|\bhumane\b/.test(t)) return "reward_only";
  if (/(?:any|whatever)\s+(?:method|approach)|whatever\s+works|\bbalanced(?:\s+train\w*)?\b|open\s+to\s+(?:any|all)\s+(?:methods?|approaches|tools)|(?:prongs?|e-?collars?|shock\s+collars?)\s+(?:are\s+|is\s+)?(?:fine|ok|okay)/.test(t)) return "any";
  if (/not\s+sure\s+(?:about|which|what)\s+(?:the\s+)?(?:method|approach|kind\s+of\s+training|training\s+style)|(?:don't|do\s+not)\s+know\s+(?:which|what)\s+(?:method|approach)/.test(t)) return "not_sure";
  return null;
}

function findTiming(t: string): string | null {
  if (/\basap\b|as\s+soon\s+as\s+possible|(?<!not\s)\burgent\w*|right\s+away|immediately|this\s+week\b|next\s+(?:few\s+)?days|within\s+(?:a|the|one|1)\s+week|desperate\w*|starting\s+(?:now|tomorrow)/.test(t)) return "week";
  if (/this\s+month|next\s+month|within\s+(?:a|the|one|1)\s+month|(?:in|next|within)\s+(?:a\s+)?(?:few|couple(?:\s+of)?)\s+weeks|in\s+(?:2|3|two|three)\s+weeks|\bsoon\b/.test(t)) return "month";
  if (/flexib\w*|no\s+rush|no\s+hurry|not\s+(?:in\s+a\s+)?(?:rush|hurry)|not\s+urgent|\bwhenever\b|\bsometime\b|no\s+deadline/.test(t)) return "flexible";
  return null;
}

function findOnset(t: string): string | null {
  if (/\bsudden\w*|out\s+of\s+(?:nowhere|the\s+blue)|(?:started|began|starting)\s+(?:recently|last\s+(?:week|month)|a\s+(?:few|couple(?:\s+of)?)\s+(?:days|weeks)\s+ago)|(?:just|recently)\s+(?:started|began)|never\s+used\s+to|all\s+at\s+once|(?:new|brand[- ]new)\s+behaviou?r/.test(t)) return "sudden";
  if (/\bgradual\w*|over\s+time|getting\s+worse|(?:got|gotten|grown|become|becoming)\s+worse|worse\s+and\s+worse|\bslowly\b|over\s+the\s+(?:past|last)\s+(?:few\s+|several\s+|couple(?:\s+of)?\s+)?(?:months|years?|weeks)|escalat\w*|more\s+and\s+more|building\s+up|built\s+up/.test(t)) return "gradual";
  if (/always\s+(?:been|done|had|was|did|has)|since\s+(?:we\s+(?:got|adopted|brought)|(?:he|she)\s+was\s+(?:a\s+)?(?:pup|puppy|little|young|small)|day\s+one|puppyhood|the\s+(?:start|beginning))|from\s+(?:day\s+one|the\s+(?:start|beginning))|ever\s+since/.test(t)) return "always";
  return null;
}

function findZip(t: string): string | null {
  return /(?<![\d$,.])\b(\d{5})(?:-\d{4})?\b(?!\s*(?:lbs?|pounds?|dollars|bucks))/.exec(t)?.[1] ?? null;
}

// ---------- The answer line ----------

const FORMAT_PHRASES: Record<string, string> = {
  in_home: "in your home", facility: "at the trainer's place", virtual: "online", board_and_train: "through board-and-train", group: "in a group class",
};

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function listOf(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** A plain template standing in for the model's sentence. Never mentions prices or the ZIP. */
function answerLineFor(p: RawParse): string {
  if (!p.problems.length && !p.age && !p.breed && !p.format) return "";
  const what = p.problems.length ? `Help with ${listOf(p.problems.map((c) => lowerFirst(answerLabel("problems", c))))}` : "Help";
  let line = `${what} for your ${p.breed ?? "dog"}`;
  if (p.age) line += `, aged ${lowerFirst(answerLabel("age", p.age))}`;
  if (p.format && FORMAT_PHRASES[p.format]) line += `, ${FORMAT_PHRASES[p.format]}`;
  return line;
}

// The field a model would most likely ask about first, when the text leaves it open.
const CLARIFY_ORDER = ["problems", "format", "zip", "onset", "age", "weight", "budget", "method", "timing"] as const;

/**
 * Reads an owner's description the way the model would, returning the same raw shape. Bite history
 * and household are never read: like the model, it can only raise a risk flag.
 */
export function ruleParse(input: string): RawParse {
  const t = input
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    // "a bit nervous" is not a bite.
    .replace(/\b(?:a|little|tiny|wee)\s+bit\b/g, "a little")
    .replace(/\bbit\s+of\b/g, "some of");

  const age = findAge(t);
  const puppy = age === "under_6m" || PUPPY.test(t);
  const injury = affirmed(t, INJURY);
  // Puppy mouthing is normal, so a puppy's "bites" count as a real bite only with an injury.
  const realBites = !puppy || injury;

  const found = new Set<string>();
  for (const [code, re] of PROBLEM_RULES) {
    if (code === "barking" && found.has("leash_reactivity")) {
      if (BARKING_ALONE.test(t)) found.add(code);
    } else if (re.test(code === "fear_anxiety" ? t.replace(/separation\s+anxiety/g, "separation") : t)) {
      found.add(code); // "separation anxiety" is about being left alone, not general fear
    }
  }
  if (realBites && affirmed(t, BITE_PERSON)) found.add("aggression_people");
  if (realBites && affirmed(t, BITE_DOG)) found.add("aggression_dogs");
  if (!realBites && /\b(?:bit|bites|biting|bite)\b/.test(t)) found.add("puppy_biting");
  const problems = PROBLEM_RULES.map(([code]) => code).filter((code) => found.has(code)).slice(0, 3);

  const format = findFormat(t);
  const breed = findBreed(t);
  const onset = findOnset(t);

  let risk_flag: RiskFlag = "none";
  if (injury) risk_flag = "injury_mentioned";
  else if (realBites && affirmed(t, BITE_RISK)) risk_flag = "bite_mentioned";
  else if (problems.includes("aggression_people")) risk_flag = "aggression_people";
  else if (onset === "sudden") risk_flag = "sudden_change";

  const raw: RawParse = {
    problems,
    onset,
    age,
    breed: breed?.name ?? null,
    weight: findWeight(t, breed?.weight ?? null),
    format,
    method: findMethod(t),
    budget: findBudget(t, format === "board_and_train"),
    zip: findZip(t),
    timing: findTiming(t),
    answer_line: "",
    clarify: null,
    risk_flag,
  };
  raw.answer_line = answerLineFor(raw);
  raw.clarify = CLARIFY_ORDER.find((k) => (k === "problems" ? !raw.problems.length : !raw[k])) ?? null;
  return raw;
}
