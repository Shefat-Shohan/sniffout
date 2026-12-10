// Generates clearly fake sample trainers for local development.
//   node scripts/make-sample.mjs
// Writes:
//   site/src/data/sample.json  - read by the site build when SUPABASE_URL is not set
//   supabase/seed.sql          - the same rows, for a staging Supabase project
// Every business is named "[Sample] ...", uses example.com and 555-01xx phone numbers,
// and must never reach production. The production build refuses sample data.

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { METROS, PROBLEM_PAGES } from "../site/src/lib/config.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Deterministic PRNG so the sample is stable between runs.
let seed = 20270108;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
const chance = (p) => rand() < p;
const uuid = () =>
  "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () => Math.floor(rand() * 16).toString(16));

const today = new Date();
const daysAgo = (n) => new Date(today.getTime() - n * 86400000).toISOString().slice(0, 10);
const daysAhead = (n) => new Date(today.getTime() + n * 86400000).toISOString().slice(0, 10);

const AREAS_BY_METRO = {
 "austin-tx": [
  ["North Austin", 30.40, -97.72], ["South Austin", 30.21, -97.78], ["East Austin", 30.27, -97.70],
  ["Round Rock", 30.51, -97.68], ["Cedar Park", 30.51, -97.82], ["Pflugerville", 30.44, -97.62],
  ["Georgetown", 30.63, -97.68], ["Kyle", 29.99, -97.88], ["Leander", 30.58, -97.85],
  ["Bee Cave", 30.31, -97.94], ["Buda", 30.08, -97.84], ["Central Austin", 30.29, -97.74],
 ],
 "denver-co": [
  ["Capitol Hill", 39.73, -104.98], ["Highlands", 39.76, -105.01], ["Aurora", 39.73, -104.83], ["Lakewood", 39.70, -105.08],
  ["Littleton", 39.61, -105.02], ["Arvada", 39.80, -105.09], ["Englewood", 39.65, -104.99], ["Westminster", 39.84, -105.04],
 ],
};
// Sample size per metro: Austin is the test metro; Denver exercises the multi-metro pages.
const SAMPLE_METROS = [["austin-tx", 32, "512"], ["denver-co", 24, "303"]];
const WORDS_A = ["Cedar", "Willow", "Copper", "Maple", "Harbor", "Juniper", "Meadow", "Granite", "Hollow", "Prairie", "Sable", "Thistle", "Birch", "Fennel", "Oak", "Rook"];
const WORDS_B = ["Paws", "Leash", "Tail", "Pack", "Hound", "Canine", "Pup", "Collar", "Bark", "Whistle"];
const WORDS_C = ["Training", "Dog Training", "Behavior", "Canine Coaching", "Training Co."];
const FIRST = ["Alex", "Jordan", "Sam", "Riley", "Casey", "Morgan", "Taylor", "Jamie", "Avery", "Quinn", "Drew", "Robin"];
const LAST = ["Example", "Sample", "Placeholder", "Testcase", "Demo"];

const CREDS = {
  A: [["CPDT-KA", "CCPDT"], ["CBCC-KA", "CCPDT"], ["IAABC CDBC", "IAABC"], ["KPA CTP", "Karen Pryor Academy"]],
  B: [["Animal Behavior College graduate", "Animal Behavior College"], ["CATCH graduate", "CATCH Canine Trainers Academy"]],
  C: [["Franchise trainer program", "Franchise"]],
  related: [["Pet First Aid and CPR", "Pet first aid provider"], ["Fear Free Certified", "Fear Free"]],
};
const OTHER_PROBLEMS = ["leash_pulling", "barking", "manners", "recall", "fear_anxiety", "resource_guarding", "puppy_biting", "aggression_dogs", "aggression_people", "advanced_sport", "service_therapy"];
const TOOLS_REWARD = ["flat_collar", "harness", "head_halter"];
const TOOLS_ANY = ["flat_collar", "harness", "slip_lead", "prong", "e_collar"];

const usedSlugs = new Set();
const slugify = (s) => s.toLowerCase().replace(/\[sample\]\s*/, "").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

const trainers = [];
for (const [metroSlug, N, areaCode] of SAMPLE_METROS) {
const AREAS = AREAS_BY_METRO[metroSlug];
for (let i = 0; i < N; i++) {
  let base;
  do base = `${pick(WORDS_A)} ${pick(WORDS_B)} ${pick(WORDS_C)}`; while (usedSlugs.has(slugify(base)));
  const slug = slugify(base);
  usedSlugs.add(slug);
  const [area, lat, lng] = pick(AREAS);
  const id = uuid();
  const verified = daysAgo(int(2, 30));

  // Formats
  const formats = new Set();
  if (chance(0.8)) formats.add("in_home");
  if (chance(0.35)) formats.add("facility");
  if (chance(0.4)) formats.add("virtual");
  if (chance(0.3)) formats.add("group");
  const isBT = i % 5 === 0; // ~6 board-and-train programs
  if (isBT) formats.add("board_and_train");
  if (formats.size === 0) formats.add("in_home");

  // Specialties: spread so each test-metro problem page clears its 8-trainer threshold.
  const specs = new Set();
  PROBLEM_PAGES.forEach((p, k) => {
    const rate = [0.5, 0.6, 0.35][k] ?? 0.3;
    if (chance(rate)) specs.add(p.problem);
  });
  while (specs.size < 3) specs.add(pick(OTHER_PROBLEMS));

  // Credentials
  const creds = [];
  const tierRoll = rand();
  const tier = tierRoll < 0.35 ? "A" : tierRoll < 0.65 ? "B" : tierRoll < 0.8 ? "C" : null;
  if (tier) {
    const [type, issuer] = pick(CREDS[tier]);
    const status = tier === "A" ? (chance(0.75) ? "verified" : "submitted") : "unverified";
    creds.push({ type, issuer, year: int(2012, 2025), tier, status, source: status === "verified" ? "registry" : "website", verified_at: status === "verified" ? verified : null });
  }
  if (chance(0.3)) {
    const [type, issuer] = pick(CREDS.related);
    creds.push({ type, issuer, year: int(2018, 2025), tier: "related", status: "unverified", source: "website", verified_at: null });
  }

  // Prices (all-in, dated). A few are older than 12 months to exercise the stale flag.
  const priceDate = chance(0.1) ? daysAgo(int(380, 500)) : verified;
  const session = int(9, 20) * 10;
  const prices = [{ item: "session", label: "Private session (60 min)", amount_cents: session * 100, sessions: 1, all_in: true, source: "ops", verified_at: priceDate }];
  if (chance(0.7)) {
    const n = pick([4, 5, 6]);
    prices.push({ item: "package", label: `${n}-session package`, amount_cents: Math.round(session * n * 0.88) * 100, sessions: n, all_in: true, source: "ops", verified_at: priceDate });
  }
  if (formats.has("group")) prices.push({ item: "group_course", label: "6-week group class", amount_cents: int(16, 32) * 1000, sessions: 6, all_in: true, source: "website", verified_at: priceDate });
  if (isBT) {
    for (const w of [2, 3]) prices.push({ item: "board_and_train", label: `${w}-week board-and-train`, amount_cents: (int(15, 22) * 100 + w * 600) * 100, program_weeks: w, all_in: true, source: "ops", verified_at: priceDate });
  }
  if (chance(0.5)) prices.push({ item: "consult", label: "Phone consult", amount_cents: chance(0.6) ? 0 : 5000, all_in: true, source: "website", verified_at: priceDate });

  // Availability: some check-ins older than 45 days, which the site hides.
  const availability = chance(0.9)
    ? { status: pick(["accepting", "accepting", "accepting", "waitlist", "full"]), next_opening: daysAhead(int(3, 40)), checked_in_at: daysAgo(chance(0.15) ? int(50, 80) : int(1, 30)) + "T15:00:00Z", source: "trainer" }
    : null;

  const reward = chance(0.6);
  const methods = { declared_approach: reward ? "Reward-based" : "Balanced", tools_used: reward ? TOOLS_REWARD.filter(() => chance(0.6)) : TOOLS_ANY.filter(() => chance(0.5)), declared_at: verified, source: "trainer" };

  const scorecard = isBT
    ? {
        items: {
          sleeping: { value: pick(["Trainer's home", "Crate in facility", "Kennel run"]), status: "self_reported" },
          overnight_staff: { value: pick(["Yes", "No"]), status: chance(0.5) ? "verified" : "self_reported" },
          dogs_per_trainer: { value: String(int(2, 6)), status: "self_reported" },
          owner_visits: { value: pick(["Weekends, by appointment", "Not during the program", "Any day, by appointment"]), status: "self_reported" },
          daily_updates: { value: "Video every day", status: "verified" },
          tools_used: { value: methods.tools_used.map((x) => x.replace(/_/g, " ").replace("e collar", "e-collar")).join(", ") || "flat collar", status: "self_reported" },
          emergency_vet: { value: "Named clinic, written plan", status: chance(0.5) ? "verified" : "self_reported" },
          liability_insurance: { value: pick(["Yes", "Not stated"]), status: "self_reported" },
          refund_contract: { value: pick(["Written contract, partial refund", "Written contract, no refund"]), status: "self_reported" },
          transfer_sessions: { value: ((n) => `${n} ${n === 1 ? "session" : "sessions"} included`)(int(1, 3)), status: "self_reported" },
        },
      }
    : null;

  const reviews = [];
  const nReviews = chance(0.5) ? int(1, 6) : 0;
  for (let r = 0; r < nReviews; r++) {
    reviews.push({
      problem_code: pick([...specs]),
      format: pick([...formats]),
      sessions: int(1, 8),
      outcome: pick(["much_better", "much_better", "somewhat_better", "no_change"]),
      would_rehire: chance(0.85),
      value_rating: int(3, 5),
      text: "Sample review text for development only.",
      verification: pick(["verified", "invited", "unverified"]),
      status: "published",
      created_at: daysAgo(int(5, 200)) + "T12:00:00Z",
    });
  }

  trainers.push({
    id,
    is_sample: true,
    slug,
    business_name: `[Sample] ${base}`,
    trainer_names: `${pick(FIRST)} ${pick(LAST)}`,
    website: `https://example.com/${slug}`,
    phone: `+1${areaCode}555${String(100 + i).padStart(4, "0")}`,
    email: `${slug}@example.com`,
    instagram: null,
    base_area: area,
    lat: +(lat + (rand() - 0.5) * 0.04).toFixed(4),
    lng: +(lng + (rand() - 0.5) * 0.04).toFixed(4),
    is_home_business: !formats.has("facility"),
    service_radius_miles: pick([10, 15, 20, 25]),
    years_in_business: int(1, 18),
    training_main_job: chance(0.85),
    franchise_tag: tier === "C" ? "Sample franchise" : null,
    google_url: null,
    liability_insurance: chance(0.6) ? true : null,
    claim_status: chance(0.2) ? "claimed" : "unclaimed",
    metro_slug: metroSlug,
    is_featured: i % 9 === 4, // a few sample Pro trainers, to show the Featured label
    bio: chance(0.5) ? "Sample bio for development only. Real bios are written by trainers in the portal." : null,
    photos: [],
    publish_status: "published",
    field_sources: { phone: { source: "ops", verified_at: verified }, years_in_business: { source: "website", verified_at: verified } },
    trainer_formats: [...formats].map((format) => ({ format, source: "ops", verified_at: verified })),
    trainer_specialties: [...specs].map((problem_code) => ({ problem_code, source: "extracted", evidence_quote: "Sample evidence quote from the trainer's website.", confidence: 0.9, verified_at: verified })),
    methods,
    credentials: creds,
    prices,
    availability,
    bt_scorecards: scorecard,
    reviews,
  });
}
}

const sample = {
  generated_at: today.toISOString(),
  note: "FAKE DATA for development. Never publish.",
  metros: SAMPLE_METROS.map(([slug]) => { const m = METROS.find((x) => x.slug === slug); return { slug, name: m.name, state: m.state, lat: m.lat, lng: m.lng, radius_miles: m.radiusMiles, launch_status: "test" }; }),
  trainers,
};

mkdirSync(join(root, "site/src/data"), { recursive: true });
writeFileSync(join(root, "site/src/data/sample.json"), JSON.stringify(sample, null, 2) + "\n");

// ---------------------------------------------------------------- seed.sql
const q = (v) => (v === null || v === undefined ? "null" : typeof v === "number" || typeof v === "boolean" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const arr = (a) => `array[${a.map(q).join(",")}]::text[]`;
const metroIds = Object.fromEntries(SAMPLE_METROS.map(([slug], k) => [slug, `00000000-0000-4000-8000-00000000000${k + 1}`]));
const lines = [
  "-- FAKE sample data for a staging project. Generated by scripts/make-sample.mjs. Never load into production.",
  "begin;",
  ...sample.metros.map((m) => `insert into metros (id, slug, name, state, centre, radius_miles, launch_status) values (${q(metroIds[m.slug])}, ${q(m.slug)}, ${q(m.name)}, ${q(m.state)}, st_makepoint(${m.lng}, ${m.lat})::geography, ${m.radius_miles}, 'test');`),
];
for (const t of trainers) {
  lines.push(
    `insert into trainers (id, metro_id, business_name, trainer_names, slug, website, phone, email, base_point, base_area, is_home_business, service_radius_miles, years_in_business, training_main_job, franchise_tag, liability_insurance, claim_status, publish_status, field_sources) values (${[
      q(t.id), q(metroIds[t.metro_slug]), q(t.business_name), q(t.trainer_names), q(t.slug), q(t.website), q(t.phone), q(t.email),
      `st_makepoint(${t.lng}, ${t.lat})::geography`, q(t.base_area), q(t.is_home_business), q(t.service_radius_miles), q(t.years_in_business),
      q(t.training_main_job), q(t.franchise_tag), q(t.liability_insurance), q(t.claim_status), q(t.publish_status), `${q(JSON.stringify(t.field_sources))}::jsonb`,
    ].join(", ")});`,
  );
  for (const f of t.trainer_formats) lines.push(`insert into trainer_formats values (${q(t.id)}, ${q(f.format)}, ${q(f.source)}, ${q(f.verified_at)});`);
  for (const s of t.trainer_specialties) lines.push(`insert into trainer_specialties values (${q(t.id)}, ${q(s.problem_code)}, ${q(s.source)}, ${q(s.evidence_quote)}, ${s.confidence}, ${q(s.verified_at)});`);
  lines.push(`insert into methods (trainer_id, declared_approach, tools_used, declared_at, source) values (${q(t.id)}, ${q(t.methods.declared_approach)}, ${arr(t.methods.tools_used)}, ${q(t.methods.declared_at)}, 'trainer');`);
  for (const c of t.credentials) lines.push(`insert into credentials (trainer_id, type, issuer, year, tier, status, source, verified_at) values (${q(t.id)}, ${q(c.type)}, ${q(c.issuer)}, ${c.year}, ${q(c.tier)}, ${q(c.status)}, ${q(c.source)}, ${q(c.verified_at)});`);
  for (const p of t.prices) lines.push(`insert into prices (trainer_id, item, label, amount_cents, sessions, program_weeks, all_in, source, verified_at) values (${q(t.id)}, ${q(p.item)}, ${q(p.label)}, ${p.amount_cents}, ${q(p.sessions ?? null)}, ${q(p.program_weeks ?? null)}, ${p.all_in}, ${q(p.source)}, ${q(p.verified_at)});`);
  if (t.availability) lines.push(`insert into availability (trainer_id, status, next_opening, checked_in_at, source) values (${q(t.id)}, ${q(t.availability.status)}, ${q(t.availability.next_opening)}, ${q(t.availability.checked_in_at)}, 'trainer');`);
  if (t.bt_scorecards) lines.push(`insert into bt_scorecards (trainer_id, items) values (${q(t.id)}, ${q(JSON.stringify(t.bt_scorecards.items))}::jsonb);`);
  for (const r of t.reviews) lines.push(`insert into reviews (trainer_id, problem_code, format, sessions, outcome, would_rehire, value_rating, text, verification, status, created_at) values (${q(t.id)}, ${q(r.problem_code)}, ${q(r.format)}, ${r.sessions}, ${q(r.outcome)}, ${r.would_rehire}, ${r.value_rating}, ${q(r.text)}, ${q(r.verification)}, 'published', ${q(r.created_at)});`);
}
lines.push("commit;", "");
writeFileSync(join(root, "supabase/seed.sql"), lines.join("\n"));

const count = (code) => trainers.filter((t) => t.trainer_specialties.some((s) => s.problem_code === code)).length;
console.log(`Wrote ${trainers.length} sample trainers.`, PROBLEM_PAGES.map((p) => `${p.slug}: ${count(p.problem)}`).join(", "));
