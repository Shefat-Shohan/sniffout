import { test } from "node:test";
import assert from "node:assert/strict";
import { hardFilters, rankCandidates, reasonLine, widenSuggestions, type MatchCandidate, type MatchIntake } from "./matching.ts";
import { makeCheckinToken, verifyCheckinToken } from "./tokens.ts";
import { formEncode, subscriptionState, verifyStripeSignature } from "./stripe.ts";
import { hmacHex } from "./tokens.ts";
import { sanitise, scrubPII } from "./parse.ts";
import { answerSummary } from "./summary.ts";
import { parseAnswers, parseIntake, ValidationError } from "./intake.ts";
import { featureOn, requireFeature } from "./features.ts";
import { buildEvent, captureLater, envelope, parseDsn, parseStack, scrub, takeCaptured } from "./sentry.ts";
import { handleError, HttpError } from "./http.ts";

const now = new Date("2027-01-20T12:00:00Z");
const recent = "2027-01-15T12:00:00Z";

const intake = (over: Partial<MatchIntake> = {}): MatchIntake => ({
  problems: ["leash_reactivity"], severity_level: 1, format: "in_home", method: "any", budget: "session_100_150",
  travel_miles: 20, timing: "month", lat: 30.25, lng: -97.75, ...over,
});

let n = 0;
const trainer = (over: Partial<MatchCandidate> = {}): MatchCandidate => ({
  id: `t${++n}`, slug: `t${n}`, business_name: `Trainer ${n}`, website: `https://t${n}.example.com`, phone: `+1512555${1000 + n}`,
  lat: 30.26, lng: -97.76, service_radius_miles: 15, formats: ["in_home"],
  specialties: [{ problem_code: "leash_reactivity", evidence_quote: "We help reactive dogs." }],
  methods: { declared_approach: "Reward-based", tools_used: ["harness"] },
  credentials: [{ type: "CPDT-KA", tier: "A", status: "verified" }],
  prices: [{ item: "session", amount_cents: 12000, all_in: true, verified_at: "2027-01-01" }],
  availability: { status: "accepting", next_opening: "2027-01-25", checked_in_at: recent },
  reviews: [], plan: "free", leads_this_month: 0, median_reply_hours: null, publish_status: "published", ...over,
});

test("eligible trainer passes every hard filter", () => {
  assert.deepEqual(hardFilters(trainer(), intake(), now).reasons, []);
});

test("hard filters: format, distance, problem, method, full, free-plan cap", () => {
  const r = (t: MatchCandidate, i = intake()) => hardFilters(t, i, now).reasons.join("; ");
  assert.match(r(trainer({ formats: ["facility"] })), /doesn't offer in-home/);
  assert.match(r(trainer({ lat: 31.5 })), /too far/);
  assert.match(r(trainer({ specialties: [{ problem_code: "barking" }] })), /doesn't list/);
  assert.match(r(trainer({ methods: { declared_approach: "Balanced", tools_used: ["e_collar"] } }), intake({ method: "reward_only" })), /not reward-based/);
  assert.match(r(trainer({ methods: null }), intake({ method: "reward_only" })), /method not declared/);
  assert.match(r(trainer({ availability: { status: "full", next_opening: null, checked_in_at: recent } })), /full/);
  assert.match(r(trainer({ leads_this_month: 2 })), /free plan/);
  assert.equal(r(trainer({ leads_this_month: 2, plan: "pro" })), "");
  // A stale "full" check-in (older than 45 days) no longer excludes.
  assert.equal(r(trainer({ availability: { status: "full", next_opening: null, checked_in_at: "2026-11-01T00:00:00Z" } })), "");
});

test("facility formats use the owner's travel limit; virtual ignores distance", () => {
  const far = trainer({ formats: ["facility", "virtual"], lat: 30.5, service_radius_miles: 5 }); // ~17 miles
  assert.equal(hardFilters(far, intake({ format: "facility", travel_miles: 20 }), now).reasons.length, 0);
  assert.match(hardFilters(far, intake({ format: "facility", travel_miles: 10 }), now).reasons.join(), /too far/);
  assert.equal(hardFilters(far, intake({ format: "virtual" }), now).reasons.length, 0);
});

test("severity routing", () => {
  const basic = trainer({ credentials: [{ type: "Animal Behavior College graduate", tier: "B", status: "verified" }] });
  assert.match(hardFilters(basic, intake({ severity_level: 2 }), now).reasons.join(), /level 2/);
  const reviewed = trainer({ credentials: [], reviews: [{ problem_code: "leash_reactivity", outcome: "much_better" }] });
  assert.equal(hardFilters(reviewed, intake({ severity_level: 2 }), now).reasons.length, 0);
  assert.match(hardFilters(trainer(), intake({ severity_level: 3 }), now).reasons.join(), /level 3/); // CPDT-KA is not a behaviour-consultant credential
  const consultant = trainer({ credentials: [{ type: "CBCC-KA", tier: "A", status: "verified" }] });
  assert.equal(hardFilters(consultant, intake({ severity_level: 3 }), now).reasons.length, 0);
  const unverified = trainer({ credentials: [{ type: "IAABC CDBC", tier: "A", status: "submitted" }] });
  assert.match(hardFilters(unverified, intake({ severity_level: 3 }), now).reasons.join(), /level 3/);
});

test("ranking: specialty fit dominates, Pro never changes the score, one listing per business", () => {
  const i = intake({ problems: ["leash_reactivity", "fear_anxiety"] });
  const both = trainer({ specialties: [{ problem_code: "leash_reactivity" }, { problem_code: "fear_anxiety" }] });
  const one = trainer();
  const onePro = trainer({ plan: "pro" });
  const dupe = trainer({ website: both.website, specialties: both.specialties });
  const { eligible, excluded } = rankCandidates(i, [one, onePro, both, dupe], now);
  assert.equal(eligible[0].trainer.id, both.id);
  assert.equal(eligible.find((s) => s.trainer.id === one.id)!.score, eligible.find((s) => s.trainer.id === onePro.id)!.score);
  assert.ok(excluded.some((e) => e.trainer.id === dupe.id && /same business/.test(e.reasons[0])));
  assert.ok(eligible.every((s) => s.score >= 0 && s.score <= 100));
});

test("reason line reads like the plan's example and stays under 90 characters", () => {
  const line = reasonLine(trainer(), intake(), 6.2);
  assert.equal(line, "Lists reacting to dogs or people on leash · CPDT-KA · $120 a session · 6 miles");
  assert.ok(reasonLine(trainer({ credentials: [{ type: "X".repeat(80), tier: "A", status: "verified" }] }), intake(), 3).length <= 90);
});

test("widen suggestions count trainers just out of reach", () => {
  const { excluded } = rankCandidates(intake(), [trainer({ lat: 31.5 }), trainer({ lat: 31.5, formats: ["virtual"] })], now);
  const tips = widenSuggestions(intake(), excluded);
  assert.ok(tips.some((t) => /wider distance/.test(t)));
  assert.ok(tips.some((t) => /online/.test(t)));
});

test("check-in tokens: round trip, wrong secret, tampering, expiry", async () => {
  const tid = "123e4567-e89b-42d3-a456-426614174000";
  const tok = await makeCheckinToken(tid, "202701", "secret");
  assert.equal(await verifyCheckinToken(tok, "secret", now), tid);
  assert.equal(await verifyCheckinToken(tok, "other", now), null);
  assert.equal(await verifyCheckinToken(tok.replace("202701", "202612"), "secret", now), null); // signature no longer matches
  const dec = await makeCheckinToken(tid, "202612", "secret");
  assert.equal(await verifyCheckinToken(dec, "secret", now), tid); // previous month still valid
  const old = await makeCheckinToken(tid, "202611", "secret");
  assert.equal(await verifyCheckinToken(old, "secret", now), null);
  // Same format as pipeline/jobs: "<tid>.<YYYYMM>.<hmac hex>"
  assert.equal(tok, `${tid}.202701.${await hmacHex("secret", `${tid}.202701`)}`);
});

test("stripe: form encoding, webhook signatures, subscription state", async () => {
  assert.equal(formEncode({ a: 1, line_items: [{ price: "p", quantity: 1 }], m: { k: "v w" } }), "a=1&line_items%5B0%5D%5Bprice%5D=p&line_items%5B0%5D%5Bquantity%5D=1&m%5Bk%5D=v%20w");
  const body = '{"id":"evt_1"}';
  const t = Math.floor(now.getTime() / 1000);
  const sig = await hmacHex("whsec", `${t}.${body}`);
  assert.equal(await verifyStripeSignature(body, `t=${t},v1=${sig}`, "whsec", now.getTime()), true);
  assert.equal(await verifyStripeSignature(body + " ", `t=${t},v1=${sig}`, "whsec", now.getTime()), false);
  assert.equal(await verifyStripeSignature(body, `t=${t},v1=${sig}`, "whsec", now.getTime() + 600_000), false);
  assert.equal(await verifyStripeSignature(body, null, "whsec"), false);
  const s = subscriptionState({ status: "active", items: { data: [{ current_period_end: t, price: { recurring: { interval: "year" } } }] } });
  assert.deepEqual([s.plan, s.subscription_status, s.billing_interval], ["pro", "active", "year"]);
  assert.equal(subscriptionState({ status: "canceled" }).plan, "free");
  assert.equal(subscriptionState({ status: "past_due" }).subscription_status, "past_due");
});

test("AI search: PII scrubbed, model output validated", () => {
  const s = scrubPII("My name is Jane Smith, email jane@x.com or (512) 555-0199. My dog lunges.");
  assert.ok(!/Jane|jane@|555-0199/.test(s));
  const p = sanitise({
    problems: ["leash_reactivity", "made_up", "leash_reactivity"], bite: "maybe", household: ["none", "children"], onset: null,
    age: "1_3y", breed: " Lab mix ", weight: null, format: "in_home", method: null, budget: "bt_over_3500", zip: "78704",
    timing: "week", answer_line: "x".repeat(200), clarify: "bite",
  });
  assert.deepEqual(p.answers, { problems: ["leash_reactivity"], age: "1_3y", format: "in_home", timing: "week", breed: "Lab mix", zip: "78704" });
  assert.equal(p.answer_line.length, 140);
  assert.equal(p.clarify, "bite");
});

test("answer summary for trainer emails", () => {
  const s = Object.fromEntries(answerSummary({ problems: ["leash_reactivity"], bite: "no", household: ["children"], onset: "gradual", age: "1_3y", weight: "25_60", format: "any", method: "any", budget: "session_100_150", zip: "78704", travel_miles: 20, timing: "week" }));
  assert.equal(s["Wants help with"], "Reacting to dogs or people on leash");
  assert.equal(s.Format, "No preference");
  assert.equal(s.Location, "ZIP 78704, up to 20 miles");
});

test("feature switches: off unless set to \"true\"; ALL turns everything on", () => {
  assert.equal(featureOn({}, "TRAINER_TOOLS"), false);
  assert.equal(featureOn({ PUBLIC_FEATURE_TRAINER_TOOLS: "1" }, "TRAINER_TOOLS"), false);
  assert.equal(featureOn({ PUBLIC_FEATURE_TRAINER_TOOLS: "true" }, "TRAINER_TOOLS"), true);
  assert.equal(featureOn({ PUBLIC_FEATURE_TRAINER_TOOLS: "true" }, "PRO_PLAN"), false);
  assert.equal(featureOn({ PUBLIC_FEATURE_ALL: "true" }, "PRO_PLAN"), true);
  assert.throws(() => requireFeature({}, "REVIEWS"), (e: any) => e.status === 404);
});

test("sentry: DSN parsing, masking, stack frames and envelope", () => {
  assert.deepEqual(parseDsn("https://abc123@o42.ingest.us.sentry.io/7"), { key: "abc123", endpoint: "https://o42.ingest.us.sentry.io/api/7/envelope/" });
  assert.equal(parseDsn("not a dsn"), null);
  assert.equal(parseDsn("https://o42.ingest.sentry.io/7"), null); // no public key
  assert.equal(scrub("Failed for jane.doe@example.com, call +1 (512) 555-0101"), "Failed for [email], call [phone]");

  const frames = parseStack("Error: x\n    at inner (file:///a/functions/api/claim.ts:10:5)\n    at async outer (file:///a/node_modules/wrangler/x.ts:3:1)");
  assert.equal(frames.length, 2);
  assert.equal(frames[1].function, "inner"); // oldest call first, so the throwing frame is last
  assert.equal(frames[1].in_app, true);
  assert.equal(frames[0].in_app, false);

  const req = new Request("https://sniffout.example/api/checkin?t=SECRET-TOKEN&s=full");
  const ev = buildEvent(new TypeError("Supabase failed for a@b.co"), req);
  assert.equal(ev.request.url, "https://sniffout.example/api/checkin"); // query string (tokens) never sent
  assert.equal(ev.transaction, "GET /api/checkin");
  assert.equal(ev.environment, "production");
  assert.equal(ev.exception.values[0].type, "TypeError");
  assert.equal(ev.exception.values[0].value, "Supabase failed for [email]");
  assert.match(ev.event_id, /^[0-9a-f]{32}$/);
  assert.ok(!JSON.stringify(ev).includes("SECRET-TOKEN"));

  const lines = envelope(ev, "https://abc123@o42.ingest.us.sentry.io/7").split("\n");
  assert.equal(lines.length, 3);
  assert.equal(JSON.parse(lines[0]).event_id, ev.event_id);
  assert.equal(JSON.parse(lines[1]).type, "event");
});

test("sentry: only unexpected errors are tagged for reporting", () => {
  const boom = new Error("db down");
  const res500 = handleError(boom);
  assert.equal(res500.status, 500);
  // The marker travels in a header, because Pages hands the middleware a copy of the response.
  const copy = new Response(res500.body, res500);
  const taken = takeCaptured(copy);
  assert.equal(taken.err, boom);
  assert.equal(taken.res.status, 500);
  assert.equal(taken.res.headers.get("x-sniffout-error-id"), null); // marker never reaches the client
  assert.equal(takeCaptured(new Response(null, res500)).err, undefined); // reported once

  const res404 = handleError(new HttpError(404, "Not found"));
  assert.equal(res404.status, 404);
  assert.equal(takeCaptured(res404).err, undefined); // expected errors are not reported

  const redirect = captureLater(Response.redirect("https://x.example/checkin-done?r=error", 303), "x");
  assert.equal(redirect.status, 303);
  assert.equal(takeCaptured(redirect).err, "x");
});

// Intake: the answers validator shared with the preview, and the optional extras.
const validIntake = {
  problems: ["leash_reactivity"], bite: "no", household: ["other_dogs"], onset: "gradual", age: "1_3y", breed: " Mix ",
  weight: "25_60", format: "in_home", method: "not_sure", budget: "session_100_150", zip: "78704", travel_miles: 20,
  timing: "month", name: "Sam", email: "sam@example.com", phone: "", consent: true, website: "",
};
const refA = "3f9a1c0b7d2e4a51";
const refB = "0123456789abcdef";
const refC = "fedcba9876543210";

test("intake: parseAnswers is the answer half of parseIntake, with today's messages", () => {
  assert.deepEqual(parseAnswers(validIntake), parseIntake(validIntake).answers);
  // Contact details are not part of the answers, so the preview can validate without them.
  assert.deepEqual(parseAnswers({ ...validIntake, email: undefined, consent: undefined }), parseIntake(validIntake).answers);
  const msg = (over: object, fn: (b: unknown) => unknown = parseAnswers) => {
    try { fn({ ...validIntake, ...over }); } catch (e) { assert.ok(e instanceof ValidationError); return (e as Error).message; }
    return "";
  };
  assert.equal(msg({ problems: [] }), "Please check your answer: what you want help with.");
  assert.equal(msg({ problems: "barking" }), "Please answer: what you want help with.");
  assert.equal(msg({ problems: ["barking", "recall", "manners", "leash_pulling"] }), "Please check your answer: what you want help with.");
  assert.equal(msg({ bite: undefined }), "Please answer: bite history.");
  assert.equal(msg({ household: ["none", "children"] }), "Please check your answer: who lives with the dog.");
  assert.equal(msg({ household: undefined }), "Please answer: who lives with the dog.");
  assert.equal(msg({ onset: "later" }), "Please answer: when it started.");
  assert.equal(msg({ age: null }), "Please answer: age.");
  assert.equal(msg({ weight: "huge" }), "Please answer: weight.");
  assert.equal(msg({ format: "boat" }), "Please answer: training format.");
  assert.equal(msg({ method: "" }), "Please answer: training methods.");
  assert.equal(msg({ budget: "lots" }), "Please answer: budget.");
  assert.equal(msg({ format: "board_and_train" }), "Please check your answer: budget.");
  assert.equal(msg({ zip: "7870" }), "Enter a 5-digit ZIP code.");
  assert.equal(msg({ travel_miles: 50 }), "Please answer: travel distance.");
  assert.equal(msg({ timing: "never" }), "Please answer: how soon.");
  assert.throws(() => parseAnswers(null), /Invalid request\./);
  assert.equal(msg({ email: "nope" }, parseIntake), "Enter a valid email address.");
  assert.equal(msg({ consent: false }, parseIntake), "Please agree so we can share your answers with your matches.");
});

test("intake: extras are optional, trimmed and validated, and unknown keys are not stored", () => {
  assert.deepEqual(parseIntake(validIntake).extras, {});
  const p = parseIntake({
    ...validIntake, variant: "ai", bite: "no_break",
    dog_name: `  ${"B".repeat(60)} `, notes: "n".repeat(700), owner_words: "w".repeat(900),
    bite_detail: { who: "person", when: "last_month", extra: "x" },
    sources: { problems: "described", travel_miles: "implied_virtual", format: "guessed", email: "owner", evil: "owner" },
    ai_risk: "bite_mentioned",
    preview_shown: [refA, refB, refA, "ABCDEF0123456789", "short", 7, refC, "1111111111111111"],
    liked: [refB, refB, "aaaaaaaaaaaaaaaa", 3],
    preview_level: 2, preview_eligible: 7,
    evil: "dropped", severity_level: 1,
  });
  assert.equal(p.extras.dog_name, "B".repeat(40));
  assert.equal(p.extras.notes?.length, 500);
  assert.equal(p.extras.owner_words?.length, 600);
  assert.deepEqual(p.extras.bite_detail, { who: "person", when: "last_month" });
  assert.deepEqual(p.extras.sources, { problems: "described", travel_miles: "implied_virtual" });
  assert.equal(p.extras.ai_risk, "bite_mentioned");
  assert.deepEqual(p.extras.preview_shown, [refA, refB, refC]);
  assert.deepEqual(p.extras.liked, [refB]);
  assert.equal(p.extras.preview_level, 2);
  assert.equal(p.extras.preview_eligible, 7);
  assert.deepEqual(Object.keys(p.extras).sort(), ["ai_risk", "bite_detail", "dog_name", "liked", "notes", "owner_words", "preview_eligible", "preview_level", "preview_shown", "sources"]);
  assert.ok(!("evil" in p.answers) && !("severity_level" in p.answers));

  // owner_words only on the AI path; bite detail only for a bite that happened.
  assert.equal(parseIntake({ ...validIntake, owner_words: "My dog lunges." }).extras.owner_words, undefined);
  assert.equal(parseIntake({ ...validIntake, bite: "no", bite_detail: { who: "dog" } }).extras.bite_detail, undefined);
  assert.equal(parseIntake({ ...validIntake, bite: "not_sure", bite_detail: { who: "dog" } }).extras.bite_detail, undefined);
  assert.deepEqual(parseIntake({ ...validIntake, bite: "skin_broken", bite_detail: { who: "dog", when: "yesterday" } }).extras.bite_detail, { who: "dog" });
  assert.equal(parseIntake({ ...validIntake, bite: "deep_repeated", bite_detail: { who: "cat" } }).extras.bite_detail, undefined);

  // Bad page-filled values are dropped, never a reason to refuse the request.
  const bad = parseIntake({ ...validIntake, ai_risk: "very_bad", preview_level: 4, preview_eligible: 501, liked: [refA], sources: ["owner"] }).extras;
  assert.deepEqual(bad, {});
  assert.equal(parseIntake({ ...validIntake, preview_level: 1.5, preview_eligible: -1 }).extras.preview_level, undefined);
  assert.equal(parseIntake({ ...validIntake, preview_eligible: 0 }).extras.preview_eligible, 0);
  assert.equal(parseIntake({ ...validIntake, ai_risk: "none" }).extras.ai_risk, "none");
});

test("answer summary adds the extras only when present, never sources or preview data", () => {
  const a = { problems: ["leash_reactivity"], bite: "no_break", household: ["none"], onset: "gradual", age: "1_3y", weight: "25_60", format: "in_home", method: "any", budget: "session_100_150", zip: "78704", travel_miles: 20, timing: "week" };
  const plain = answerSummary(a).map(([k]) => k);
  assert.ok(!plain.some((k) => ["Dog's name", "Bite details", "Note from the owner", "In their words", "Raised by description"].includes(k)));
  const rows = answerSummary({
    ...a, dog_name: "Biscuit", bite_detail: { who: "dog", when: "1_6_months" }, notes: "Scared of men in hats.", owner_words: "He lunges at dogs.",
    ai_risk: "bite_mentioned", sources: { problems: "described" }, preview_shown: [refA], liked: [refA],
  });
  const s = Object.fromEntries(rows);
  assert.equal(s["Dog's name"], "Biscuit");
  assert.equal(s["Bite details"], "Bitten: another dog, 1–6 months ago");
  assert.equal(rows.findIndex(([k]) => k === "Bite details"), rows.findIndex(([k]) => k === "Bite history") + 1);
  assert.equal(s["Note from the owner"], "Scared of men in hats.");
  assert.equal(s["In their words"], "He lunges at dogs.");
  assert.equal(s["Raised by description"], "Mentioned a bite");
  assert.ok(!JSON.stringify(rows).includes(refA) && !JSON.stringify(rows).includes("described"));
  // Flags that don't raise severity get no row.
  assert.ok(!answerSummary({ ...a, ai_risk: "sudden_change" }).some(([k]) => k === "Raised by description"));
  assert.ok(!answerSummary({ ...a, ai_risk: "none" }).some(([k]) => k === "Raised by description"));
});
