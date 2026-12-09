import { test } from "node:test";
import assert from "node:assert/strict";
import { rankCandidates, reasonLine, widenOptions, type MatchCandidate, type MatchIntake } from "./matching.ts";
import { assessSeverity, type Severity } from "./severity.ts";
import {
  buildPreview, costRange, locationOf, ownerSafeReason, previewMode, previewRef, previewSecret, type PreviewInput,
} from "./preview.ts";
import { TEST_METRO, METROS } from "../../site/src/lib/config.ts";

const now = new Date("2027-01-20T12:00:00Z");
const recent = "2027-01-15T12:00:00Z";
const AUSTIN = { lat: 30.243, lng: -97.765 }; // 78704

const intake = (over: Partial<MatchIntake> = {}): MatchIntake => ({
  problems: ["leash_reactivity"], severity_level: 1, format: "in_home", method: "any", budget: "session_100_150",
  travel_miles: 20, timing: "month", lat: AUSTIN.lat, lng: AUSTIN.lng, ...over,
});

type C = MatchCandidate & { email: string | null };
let n = 0;
const trainer = (over: Partial<C> = {}): C => ({
  id: `t${++n}`, slug: `trainer-${n}`, business_name: `[Sample] Trainer ${n}`, website: `https://t${n}.example.com`,
  phone: `+1512555${1000 + n}`, email: `t${n}@example.com`, base_area: "South Austin",
  lat: 30.25, lng: -97.76, service_radius_miles: 15, formats: ["in_home"],
  specialties: [{ problem_code: "leash_reactivity", evidence_quote: "We help reactive dogs." }],
  methods: { declared_approach: "Reward-based", tools_used: ["harness"] },
  credentials: [{ type: "CPDT-KA", tier: "A", status: "verified" }],
  prices: [{ item: "session", amount_cents: 12000, all_in: true, verified_at: "2026-11-24" }],
  availability: { status: "accepting", next_opening: "2027-01-25", checked_in_at: recent },
  reviews: [], plan: "free", leads_this_month: 0, median_reply_hours: null, publish_status: "published", ...over,
});

const behaviourPro = (over: Partial<C> = {}) => trainer({ credentials: [{ type: "CBCC-KA", tier: "A", status: "verified" }], ...over });
const basic = (over: Partial<C> = {}) => trainer({ credentials: [{ type: "Animal Behavior College graduate", tier: "B", status: "verified" }], ...over });

const sev = (answers: Partial<{ problems: string[]; bite: string; household: string[]; onset: string }> = {}): Severity =>
  assessSeverity({ problems: ["barking"], bite: "no", household: ["none"], onset: "gradual", ...answers });
const LEVEL1 = sev();
const LEVEL2 = sev({ problems: ["leash_reactivity"] });
const LEVEL3 = sev({ problems: ["leash_reactivity"], bite: "skin_broken" });

const refOf = (slug: string) => `ref:${slug}`;
const input = (candidates: C[], over: Partial<PreviewInput> = {}): PreviewInput => ({
  intake: intake(), severity: LEVEL1, location: "ok", candidates, requestedSlug: null, mode: "anonymous", now,
  reviewsOn: false, refOf, metroName: "Austin", ...over,
});

test("preview: level 3 is count-only and counts only verified behaviour professionals", () => {
  const pros = [behaviourPro(), trainer({ credentials: [{ type: "IAABC CDBC", tier: "A", status: "verified" }] })];
  const others = [trainer(), basic(), trainer({ credentials: [{ type: "CBCC-KA", tier: "A", status: "submitted" }] })];
  const p = buildPreview(input([...others, ...pros], { severity: LEVEL3 }));
  assert.equal(p.mode, "count");
  assert.deepEqual(p.cards, []);
  assert.equal(p.eligible_count, pros.length);
  assert.equal(p.level, 3);
  assert.ok(p.notices.some((x) => x.kind === "danger"));
});

test("preview: level 2 cards only from Tier A, behaviour professionals or reviewed trainers", () => {
  const reviewed = basic({ reviews: [{ problem_code: "leash_reactivity", outcome: "much_better" }] });
  const unqualified = [basic(), basic(), trainer({ credentials: [] })];
  const p = buildPreview(input([...unqualified, reviewed, trainer(), behaviourPro()], { severity: LEVEL2 }));
  assert.equal(p.cards.length, 3);
  const unqualifiedRefs = new Set(unqualified.map((t) => refOf(t.slug)));
  assert.ok(p.cards.every((c) => !unqualifiedRefs.has(c.ref)));
});

test("preview: no contact details, coordinates, score, plan or slugs on anonymous cards", () => {
  const ts = [trainer(), behaviourPro({ plan: "pro" }), trainer({ reviews: [{ problem_code: "leash_reactivity", outcome: "much_better" }] })];
  const p = buildPreview(input(ts, { refOf: (s) => s.length.toString(16).padStart(16, "0") }));
  assert.equal(p.cards.length, 3);
  const text = JSON.stringify(p);
  for (const key of ["email", "phone", "website", "lat", "lng", "score", "plan", "slug"]) assert.ok(!text.includes(`"${key}"`), key);
  assert.ok(!text.includes("@"));
  assert.ok(!text.includes("http"));
  for (const t of ts) assert.ok(!text.includes(t.slug) && !text.includes(t.business_name));
});

test("preview: Pro never changes the order or the refs", () => {
  const ts = [trainer({ median_reply_hours: 30 }), trainer({ median_reply_hours: 2 }), behaviourPro(), trainer({ lat: 30.3 })];
  const free = buildPreview(input(ts));
  const pro = buildPreview(input(ts.map((t) => ({ ...t, plan: "pro" as const }))));
  assert.deepEqual(pro.cards.map((c) => c.ref), free.cards.map((c) => c.ref));
  assert.deepEqual(pro, free);
});

test("preview: free trainers at the lead cap never appear; requested, they get 'check' with no word of the plan", () => {
  const capped = trainer({ leads_this_month: 2, slug: "capped-trainer" });
  const p = buildPreview(input([capped, trainer(), trainer()]));
  assert.ok(p.cards.every((c) => c.ref !== refOf(capped.slug)));
  const asked = buildPreview(input([capped, trainer(), trainer()], { requestedSlug: capped.slug }));
  assert.equal(asked.requested?.fit, "check");
  assert.equal(asked.requested?.card, null);
  assert.ok(asked.cards.every((c) => c.ref !== refOf(capped.slug)));
  assert.ok(!/plan|cap|lead|month/i.test(JSON.stringify(asked.requested?.owner_reasons)));
  assert.equal(ownerSafeReason("free plan: 2 leads already this month"), null);
});

test("preview: unknown ZIP and outside the metro are count-only", () => {
  const ts = [trainer(), trainer(), behaviourPro()];
  const unknown = buildPreview(input(ts, { location: "unknown", intake: intake({ lat: null, lng: null }) }));
  assert.equal(unknown.mode, "count");
  assert.deepEqual(unknown.cards, []);
  assert.equal(unknown.eligible_count, 3);
  const outside = buildPreview(input(ts, { location: "outside_metro", mode: "named" }));
  assert.equal(outside.mode, "count");
  assert.deepEqual(outside.cards, []);
  assert.equal(outside.eligible_count, null);

  assert.equal(locationOf(null, TEST_METRO), "unknown");
  assert.equal(locationOf(AUSTIN, TEST_METRO), "ok");
  assert.equal(locationOf({ lat: 39.753, lng: -104.999 }, TEST_METRO), "outside_metro");
  assert.equal(locationOf({ lat: 39.753, lng: -104.999 }, METROS.find((m) => m.slug === "denver-co")!), "ok");
});

test("preview: anonymous names only the requested trainer; named strips [Sample]", () => {
  const chosen = trainer({ slug: "chosen-one", business_name: "[Sample] Chosen One" });
  const ts = [trainer(), trainer(), chosen, trainer()];
  const anon = buildPreview(input(ts, { requestedSlug: chosen.slug }));
  assert.equal(anon.cards.length, 3);
  assert.equal(anon.cards[0].ref, refOf(chosen.slug));
  assert.equal(anon.cards[0].requested, true);
  assert.equal(anon.cards[0].name, "Chosen One");
  assert.equal(anon.cards[0].initials, "CO");
  assert.equal(anon.requested?.fit, "good");
  assert.equal(anon.requested?.name, "Chosen One");
  assert.deepEqual(anon.requested?.card, anon.cards[0]);
  for (const c of anon.cards.slice(1)) {
    assert.equal(c.name, null);
    assert.equal(c.initials, null);
    assert.equal(c.colour, null);
    assert.equal("slug" in c, false);
  }
  assert.equal(new Set(anon.cards.map((c) => c.ref)).size, 3); // the pinned trainer isn't listed twice

  const named = buildPreview(input(ts, { mode: "named" }));
  assert.equal(named.mode, "named");
  assert.ok(named.cards.every((c) => c.name && !c.name.includes("[Sample]") && c.initials && c.colour));
  assert.ok(named.cards.every((c) => typeof c.slug === "string"));
});

test("preview: a requested basic trainer at level 3 is redirected, not shown and not counted", () => {
  const chosen = basic({ slug: "basic-chosen" });
  const p = buildPreview(input([chosen, behaviourPro(), behaviourPro()], { severity: LEVEL3, requestedSlug: chosen.slug }));
  assert.equal(p.requested?.fit, "redirected");
  assert.equal(p.requested?.card, null);
  assert.deepEqual(p.requested?.owner_reasons, []);
  assert.deepEqual(p.cards, []);
  assert.equal(p.eligible_count, 2);
});

test("preview: a requested trainer who fails a filter gets owner-safe reasons", () => {
  const chosen = trainer({ slug: "facility-only", formats: ["facility"] });
  const p = buildPreview(input([chosen, trainer()], { requestedSlug: chosen.slug }));
  assert.equal(p.requested?.fit, "not_fit");
  assert.deepEqual(p.requested?.owner_reasons, ["doesn't offer in-home"]);
  assert.equal(p.requested?.card, null);
  assert.equal(buildPreview(input([trainer()], { requestedSlug: "not-in-this-metro" })).requested, null);
});

test("preview: reasons equal reasonLine() and stay within 90 characters; distances are whole miles", () => {
  const ts = [
    trainer({ lat: 30.3 }), trainer({ lat: 30.2, credentials: [{ type: "X".repeat(80), tier: "A", status: "verified" }] }),
    trainer({ formats: ["in_home", "facility"], lat: 30.33 }),
  ];
  const i = intake({ format: "any" });
  const p = buildPreview(input(ts, { intake: i }));
  const { eligible } = rankCandidates(i, ts, now);
  assert.equal(p.cards.length, 3);
  for (const c of p.cards) {
    const s = eligible.find((e) => refOf(e.trainer.slug) === c.ref)!;
    assert.equal(c.reason, reasonLine(s.trainer, i, s.distance_miles));
    assert.ok(c.reason.length <= 90);
    assert.ok(c.distance_miles !== null && Number.isInteger(c.distance_miles));
  }
});

test("preview: outcomes only with REVIEWS on and at least 3 reviews for these problems", () => {
  const reviews = [
    { problem_code: "leash_reactivity", outcome: "much_better" }, { problem_code: "leash_reactivity", outcome: "much_better" },
    { problem_code: "leash_reactivity", outcome: "no_change" }, { problem_code: "barking", outcome: "worse" },
  ];
  const t = trainer({ reviews });
  assert.equal(buildPreview(input([t])).cards[0].outcomes, null);
  assert.deepEqual(buildPreview(input([t], { reviewsOn: true })).cards[0].outcomes, { count: 3, much_better_pct: 67 });
  assert.equal(buildPreview(input([trainer({ reviews: reviews.slice(2) })], { reviewsOn: true })).cards[0].outcomes, null);
});

test("cost range: 3 fresh all-in prices or nothing; stale, not all-in and filtered-out trainers ignored", () => {
  const price = (cents: number, over = {}) => [{ item: "session", amount_cents: cents, all_in: true, verified_at: "2026-11-24", ...over }];
  const two = [trainer({ prices: price(9500) }), trainer({ prices: price(16000) })];
  assert.equal(costRange(intake(), two, "Austin", now), null);

  const ignored = [
    trainer({ prices: price(1000, { verified_at: "2025-06-01" }) }), // stale (over 12 months)
    trainer({ prices: price(1000, { all_in: false }) }), // not all-in
    trainer({ prices: price(1000), formats: ["facility"] }), // fails the format filter
    trainer({ prices: price(1000), specialties: [{ problem_code: "barking" }] }), // fails the problem filter
  ];
  assert.equal(costRange(intake(), [...two, ...ignored], "Austin", now), null);

  const far = trainer({ prices: price(12000), lat: 31.5 }); // distance doesn't matter for "what it costs here"
  const c = costRange(intake(), [...two, far, ...ignored], "Austin", now)!;
  assert.deepEqual(c, {
    label: "Private sessions for reacting to dogs or people on leash in Austin", unit: "session",
    min: 95, median: 120, max: 160, n: 3, checked: "Nov 2026",
  });

  const bt = (cents: number) => trainer({ formats: ["board_and_train"], prices: [{ item: "board_and_train", amount_cents: cents, all_in: false, verified_at: "2026-10-02" }] });
  const btRange = costRange(intake({ format: "board_and_train", budget: "bt_2000_3500" }), [bt(250000), bt(310000), bt(400000), trainer()], "Austin", now)!;
  assert.equal(btRange.unit, "board_and_train");
  assert.equal(btRange.label, "Board-and-train programs for reacting to dogs or people on leash in Austin");
  assert.deepEqual([btRange.min, btRange.median, btRange.max, btRange.n], [2500, 3100, 4000, 3]);
});

test("preview refs: deterministic, keyed, 16 hex characters, never the slug", async () => {
  const a = await previewRef("secret-one", "rook-pack-behavior");
  assert.equal(a, await previewRef("secret-one", "rook-pack-behavior"));
  assert.notEqual(a, await previewRef("secret-two", "rook-pack-behavior"));
  assert.notEqual(a, await previewRef("secret-one", "birch-bark"));
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.ok(!a.includes("rook"));
});

test("preview settings: mode defaults to anonymous; a fixed key only against a local Supabase", () => {
  assert.equal(previewMode(undefined), "anonymous");
  assert.equal(previewMode("bogus"), "anonymous");
  assert.equal(previewMode(" Count "), "count");
  assert.equal(previewMode("off"), "off");
  assert.equal(previewMode("named"), "named");
  assert.equal(previewSecret({ PREVIEW_SECRET: "p", CHECKIN_SECRET: "c" }), "p");
  assert.equal(previewSecret({ CHECKIN_SECRET: "c", SUPABASE_URL: "https://x.supabase.co" }), "c");
  assert.equal(previewSecret({ SUPABASE_URL: "https://x.supabase.co" }), null);
  assert.ok(previewSecret({ SUPABASE_URL: "http://127.0.0.1:54399" }));
  assert.ok(previewSecret({ SUPABASE_URL: "http://localhost:54321" }));
});

test("widenOptions: travel counts exactly the extra eligible trainers; no online for board-and-train; no travel at 30", () => {
  const near = trainer({ formats: ["facility"], lat: 30.3 }); // ~4 miles
  const mid = trainer({ formats: ["facility"], lat: 30.55 }); // ~21 miles
  const mid2 = trainer({ formats: ["facility"], lat: 30.6 }); // ~25 miles
  const farAway = trainer({ formats: ["facility"], lat: 31.0 }); // ~52 miles
  const online = trainer({ formats: ["virtual"], lat: 32 });
  const ts = [near, mid, mid2, farAway, online];
  const i = intake({ format: "facility", travel_miles: 20 });

  const opts = widenOptions(i, ts, now);
  const travel = opts.find((o) => o.kind === "travel")!;
  const before = new Set(rankCandidates(i, ts, now).eligible.map((s) => s.trainer.id));
  const after = rankCandidates({ ...i, travel_miles: 30 }, ts, now).eligible.filter((s) => !before.has(s.trainer.id));
  assert.equal(travel.count, after.length);
  assert.equal(travel.count, 2);
  assert.deepEqual(travel.patch, { travel_miles: 30 });
  assert.equal(travel.label, "Include 2 more within 30 miles");
  assert.equal(opts.find((o) => o.kind === "virtual")?.count, 1);
  assert.ok(opts.every((o) => o.count > 0));

  assert.equal(widenOptions({ ...i, travel_miles: 30 }, ts, now).some((o) => o.kind === "travel"), false);

  const bt = intake({ format: "board_and_train", budget: "bt_2000_3500", travel_miles: 10 });
  const btTs = [trainer({ formats: ["board_and_train"], lat: 30.5 }), online, trainer({ formats: ["in_home"] })];
  const btOpts = widenOptions(bt, btTs, now);
  assert.equal(btOpts.some((o) => o.kind === "virtual" || o.kind === "format_any"), false);
  assert.equal(btOpts.find((o) => o.kind === "travel")?.count, 1);
});

test("preview: widen options appear only when fewer than 3 are eligible", () => {
  const few = buildPreview(input([trainer({ formats: ["facility"], lat: 30.55 }), trainer({ formats: ["virtual"] })], { intake: intake({ format: "facility" }) }));
  assert.equal(few.eligible_count, 0);
  assert.ok(few.widen.length >= 2);
  const plenty = buildPreview(input([trainer(), trainer(), trainer(), trainer({ formats: ["virtual"] })]));
  assert.deepEqual(plenty.widen, []);
});
