import { test } from "node:test";
import assert from "node:assert/strict";
import { bestTier, browseOrder, costTable, freshAvailability, isPriceStale, median, outcomesByProblem, pageStats, sessionPrice, type Trainer } from "./trainers.ts";

const now = new Date("2027-01-20T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();

const make = (over: Partial<Trainer> = {}): Trainer => ({
  id: "1", slug: "a", metro_slug: "austin-tx", business_name: "A", trainer_names: null, website: null, phone: null, email: null,
  instagram: null, base_area: null, address: null, lat: null, lng: null, is_home_business: true, service_radius_miles: null,
  years_in_business: null, training_main_job: null, franchise_tag: null, google_url: null, liability_insurance: null,
  claim_status: "unclaimed", formats: [], specialties: [], methods: null, credentials: [], prices: [], availability: null,
  scorecard: null, reviews: [], is_featured: false, bio: null, photos: [], ...over,
});

test("openings older than 45 days are hidden", () => {
  assert.ok(freshAvailability(make({ availability: { status: "accepting", next_opening: null, checked_in_at: daysAgo(45) } }), now));
  assert.equal(freshAvailability(make({ availability: { status: "accepting", next_opening: null, checked_in_at: daysAgo(46) } }), now), null);
});

test("prices older than 12 months are flagged", () => {
  const p = { item: "session" as const, label: null, amount_cents: 10000, all_in: true, source: "ops" };
  assert.equal(isPriceStale({ ...p, verified_at: "2026-02-01" }, now), false);
  assert.equal(isPriceStale({ ...p, verified_at: "2026-01-01" }, now), true);
  assert.equal(isPriceStale({ ...p, verified_at: null }, now), true);
});

test("headline price is the cheapest all-in session", () => {
  const t = make({ prices: [
    { item: "session", label: null, amount_cents: 15000, all_in: true, source: "ops", verified_at: "2027-01-01" },
    { item: "session", label: null, amount_cents: 9000, all_in: false, source: "ops", verified_at: "2027-01-01" },
    { item: "session", label: null, amount_cents: 12000, all_in: true, source: "ops", verified_at: "2027-01-01" },
  ] });
  assert.equal(sessionPrice(t)?.amount_cents, 12000);
});

test("best tier prefers checked credentials", () => {
  const c = (tier: "A" | "B", status: "verified" | "unverified") => ({ type: "x", issuer: null, year: null, tier, status, verified_at: null });
  assert.equal(bestTier(make({ credentials: [c("A", "unverified"), c("B", "verified")] })), "B");
  assert.equal(bestTier(make({ credentials: [c("A", "unverified")] })), "A");
  assert.equal(bestTier(make()), null);
});

test("outcomes per problem", () => {
  const r = (outcome: "much_better" | "no_change", would_rehire: boolean) => ({ problem_code: "leash_reactivity", format: null, sessions: 3, outcome, would_rehire, value_rating: 5, text: null, verification: "verified" as const, created_at: "" });
  const [o] = outcomesByProblem([r("much_better", true), r("much_better", true), r("no_change", false), r("much_better", true)]);
  assert.deepEqual(o, { problem_code: "leash_reactivity", count: 4, muchBetterPct: 75, rehirePct: 75 });
});

test("page stats ignore stale prices", () => {
  const price = (cents: number, verified_at: string) => ({ item: "session" as const, label: null, amount_cents: cents, all_in: true, source: "ops", verified_at });
  const s = pageStats([make({ prices: [price(10000, "2027-01-01")] }), make({ prices: [price(20000, "2027-01-01")] }), make({ prices: [price(5000, "2025-01-01")] })], undefined, now);
  assert.equal(s.sessionMin, 10000);
  assert.equal(s.sessionMax, 20000);
  assert.equal(s.pricedCount, 2);
  assert.equal(median([1, 3, 2]), 2);
});

test("browse order: accepting, waitlist, unknown, full", () => {
  const av = (status: "accepting" | "waitlist" | "full") => ({ status, next_opening: null, checked_in_at: daysAgo(1) });
  const list = [make({ business_name: "Full", availability: av("full") }), make({ business_name: "Unknown" }), make({ business_name: "Wait", availability: av("waitlist") }), make({ business_name: "Open", availability: av("accepting") })];
  assert.deepEqual(list.sort((a, b) => browseOrder(a, b, now)).map((t) => t.business_name), ["Open", "Wait", "Unknown", "Full"]);
});

test("cost table: cheapest fresh all-in price per trainer, grouped by type", () => {
  const p = (item: any, cents: number, extra: object = {}) => ({ item, label: null, amount_cents: cents, all_in: true, source: "ops", verified_at: "2027-01-01", ...extra });
  const t = costTable([
    make({ prices: [p("session", 10000), p("session", 12000), p("package", 50000, { sessions: 5 }), p("consult", 0)] }),
    make({ prices: [p("session", 20000), p("board_and_train", 300000, { program_weeks: 2 }), p("consult", 5000)] }),
    make({ prices: [p("session", 5000, { verified_at: "2025-01-01" })] }), // stale: ignored
  ], now);
  const row = (k: string) => t.rows.find((r) => r.key === k)!;
  assert.deepEqual([row("session").count, row("session").min, row("session").max, row("session").median], [2, 10000, 20000, 15000]);
  assert.equal(row("package").median, 10000);
  assert.equal(row("bt2").count, 1);
  assert.equal(t.pricedTrainers, 2);
  assert.equal(t.freeConsultPct, 50);
});
