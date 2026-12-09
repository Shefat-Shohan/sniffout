import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ANSWER_LINE_MAX, BLOCKS, answerLine, briefChips, check, consentText, filterChipRows, firstGap, gapOrder, guardAnswerLine,
  missingFields, planBlocks, readPreview, setSingle, setText, summaryRows, supplyCount, toggleMulti,
  type Preview, type PreviewView,
} from "./planner.ts";
import { questionsFor } from "./questions.ts";
import {
  PRIVATE, applyParsed, applyPatch, deserialise, emptyState, readParse, serialise, submitSources,
  type IntakeState,
} from "./state.ts";

/** A state that passes screens 1 to 3. */
function complete(over: Partial<IntakeState["answers"]> = {}): IntakeState {
  const s = emptyState();
  Object.assign(s.answers, {
    problems: ["leash_reactivity"], bite: "no", household: ["other_dogs"], onset: "gradual", age: "1_3y", weight: "25_60",
    format: "in_home", method: "reward_only", budget: "session_100_150", zip: "78704", travel_miles: 20, timing: "month",
  }, over);
  return s;
}

const preview = (over: Partial<Preview> = {}): PreviewView => ({
  status: "ok",
  data: {
    mode: "anonymous", level: 2, notices: [], location: "ok", eligible_count: 7,
    cards: [{
      ref: "3f9a1c0b7d2e4a51", requested: false, name: null, slug: null, headline: "Certified behaviour consultant · Cedar Park",
      initials: null, colour: null, reason: "Lists reacting on leash", distance_miles: 6, price: null, opening: null,
      credential: null, outcomes: null, formats: ["in_home"],
    }],
    requested: null, widen: [], cost: null, ...over,
  },
});

// ---- check() and the answer rules.

test("check() per screen uses today's messages", () => {
  const s = emptyState();
  assert.deepEqual(check(1, s), { field: "problems", message: "Pick at least one thing you'd like help with." });
  toggleMulti(s, "problems", "barking", true, "owner");
  assert.equal(check(1, s)?.message, "Please choose an answer.");
  setSingle(s, "onset", "always", "owner");
  assert.equal(check(1, s)?.message, "Please choose an age and a weight.");
  setSingle(s, "age", "1_3y", "owner");
  setSingle(s, "weight", "over_60", "owner");
  assert.equal(check(1, s), null);

  assert.equal(check(2, s)?.message, "Please choose an answer.");
  setSingle(s, "bite", "no", "owner");
  assert.equal(check(2, s)?.message, "Choose at least one, or \"None of these\".");
  toggleMulti(s, "household", "none", true, "owner");
  assert.equal(check(2, s), null);

  assert.equal(check(3, s)?.message, "Please choose one.");
  setSingle(s, "format", "in_home", "owner");
  assert.equal(check(3, s)?.message, "Please choose a budget.");
  setSingle(s, "budget", "session_under_100", "owner");
  setSingle(s, "method", "any", "owner");
  assert.equal(check(3, s)?.message, "Enter a 5-digit ZIP code and a distance.");
  setText(s, "zip", "7870", "owner");
  assert.equal(check(3, s)?.field, "zip");
  setText(s, "zip", "78704", "owner");
  assert.equal(check(3, s)?.field, "travel_miles");
  setSingle(s, "travel_miles", 10, "owner");
  assert.equal(check(3, s)?.message, "Please choose one.");
  setSingle(s, "timing", "week", "owner");
  assert.equal(check(3, s), null);

  assert.equal(check(4, s, { email: "nope", consent: true })?.message, "Enter a valid email address.");
  assert.equal(check(4, s, { email: "a@b.co", consent: false })?.message, "Please agree so we can share your answers with your matches.");
  assert.equal(check(4, s, { email: "a@b.co", consent: true }), null);
});

test("'none' in household excludes the others, and another answer clears 'none'", () => {
  const s = emptyState();
  toggleMulti(s, "household", "children", true, "owner");
  toggleMulti(s, "household", "other_dogs", true, "owner");
  toggleMulti(s, "household", "none", true, "owner");
  assert.deepEqual(s.answers.household, ["none"]);
  toggleMulti(s, "household", "cats_other", true, "owner");
  assert.deepEqual(s.answers.household, ["cats_other"]);
});

test("a 4th problem is rejected", () => {
  const s = emptyState();
  for (const p of ["barking", "recall", "manners"]) assert.equal(toggleMulti(s, "problems", p, true, "owner").ok, true);
  assert.deepEqual(toggleMulti(s, "problems", "leash_pulling", true, "owner"), { ok: false, note: "cap" });
  assert.deepEqual(s.answers.problems, ["barking", "recall", "manners"]);
  toggleMulti(s, "problems", "recall", false, "owner");
  assert.equal(toggleMulti(s, "problems", "leash_pulling", true, "owner").ok, true);
});

test("a format change across board-and-train clears the budget; within one side it keeps it", () => {
  const s = complete();
  assert.equal(setSingle(s, "format", "facility", "owner").note, undefined);
  assert.equal(s.answers.budget, "session_100_150");
  assert.deepEqual(setSingle(s, "format", "board_and_train", "owner"), { ok: true, note: "budget_reset" });
  assert.equal(s.answers.budget, "");
  assert.equal(s.sources.budget, undefined);
  assert.equal(setSingle(s, "budget", "session_under_100", "owner").ok, false, "a session band can't follow board-and-train");
  assert.equal(setSingle(s, "budget", "bt_2000_3500", "owner").ok, true);
  assert.equal(setSingle(s, "format", "group", "owner").note, "budget_reset");
});

test("online sets travel_miles 30 with source 'implied_virtual', and leaving online asks again", () => {
  const s = complete({ travel_miles: null });
  setSingle(s, "format", "virtual", "owner");
  assert.equal(s.answers.travel_miles, 30);
  assert.equal(s.sources.travel_miles, "implied_virtual");
  assert.equal(check(3, s), null);
  setSingle(s, "format", "in_home", "owner");
  assert.equal(s.answers.travel_miles, null);
  assert.equal(check(3, s)?.field, "travel_miles");
  // A distance the owner tapped themselves is never cleared.
  setSingle(s, "travel_miles", 20, "owner");
  setSingle(s, "format", "virtual", "owner");
  setSingle(s, "format", "in_home", "owner");
  assert.equal(s.answers.travel_miles, null, "online replaced it with the implied 30, which goes when online goes");
});

test("a bite answer of no clears the optional bite detail", () => {
  const s = complete({ bite: "no_break", bite_who: "dog", bite_when: "last_month" });
  setSingle(s, "bite", "no", "owner");
  assert.equal(s.answers.bite_who, "");
  assert.equal(s.answers.bite_when, "");
});

test("firstGap resumes at the earliest screen with a gap", () => {
  const s = complete();
  assert.equal(firstGap(s, 4), 4);
  s.answers.bite = "";
  assert.equal(firstGap(s, 4), 2);
  assert.equal(firstGap(s, 2), 2);
  assert.equal(firstGap(s, 1), 1);
  s.answers.problems = [];
  assert.equal(firstGap(s, 3), 1);
});

test("the plain screens hold every required field, safety on its own screen", () => {
  assert.deepEqual(questionsFor(2).map((q) => q.id), ["bite", "bite_detail", "household"]);
  assert.ok(questionsFor(2).every((q) => !q.fold), "safety rows never fold");
  assert.deepEqual(questionsFor(1).filter((q) => q.required).map((q) => q.id), ["problems", "onset", "age", "weight"]);
});

// ---- The AI path.

test("missingFields always holds bite and household after applyParsed, even if the parse sent them", () => {
  const raw = {
    fallback: false,
    answers: { problems: ["leash_reactivity"], bite: "no", household: ["none"], age: "1_3y", budget: "session_100_150", zip: "78704", travel_miles: 20 },
    answer_line: "Help for a reactive dog", clarify: "household", risk_flag: "none",
  };
  const parsed = readParse(raw);
  assert.ok(parsed);
  assert.equal("bite" in parsed.answers, false);
  const s = emptyState();
  applyParsed(s, { ...parsed.answers, bite: "no", household: ["none"] } as never);
  const missing = missingFields(s);
  assert.ok(missing.includes("bite"));
  assert.ok(missing.includes("household"));
  assert.ok(missing.includes("travel_miles"), "the model never fills the distance");
  assert.equal(s.answers.bite, "");
  assert.deepEqual(s.answers.household, []);
  assert.equal(s.sources.problems, "described");
  assert.equal(s.sources.zip, "described");
});

test("applyParsed never overwrites the owner's own answers, and drops off-list values", () => {
  const s = emptyState();
  setText(s, "zip", "78745", "owner");
  applyParsed(s, { zip: "78704", age: "ancient", format: "board_and_train", budget: "session_100_150" });
  assert.equal(s.answers.zip, "78745");
  assert.equal(s.sources.zip, "owner");
  assert.equal(s.answers.age, "");
  assert.equal(s.answers.format, "board_and_train");
  assert.equal(s.answers.budget, "", "a session band can't pair with board-and-train");
});

test("readParse treats fallback, errors and junk as no parse", () => {
  assert.equal(readParse({ fallback: true }), null);
  assert.equal(readParse({ disabled: true }), null);
  assert.equal(readParse(null), null);
  assert.equal(readParse({ fallback: false, answers: [] }), null);
  const p = readParse({ fallback: false, answers: {}, answer_line: null, clarify: "travel_miles", risk_flag: "weird" });
  assert.equal(p?.clarify, null);
  assert.equal(p?.risk_flag, "none");
});

test("gapOrder puts a valid clarify first, ignores an invalid one, then the fixed priority", () => {
  const missing = ["onset", "weight", "bite", "household", "format", "budget", "method", "zip", "travel_miles", "timing"] as const;
  assert.deepEqual(gapOrder([...missing], "method"), ["method", "travel_miles", "zip", "format", "budget", "onset", "weight", "timing"]);
  assert.deepEqual(gapOrder([...missing], "breed"), ["travel_miles", "zip", "format", "budget", "onset", "weight", "method", "timing"]);
  assert.deepEqual(gapOrder([...missing], "age"), gapOrder([...missing], null), "a clarify that isn't missing is ignored");
  assert.equal(gapOrder([...missing], "bite").includes("bite"), false, "the safety card asks bite, not a gap card");
  assert.equal(gapOrder([...missing], null, "sudden_change")[0], "onset");
});

// ---- Blocks.

test("planBlocks: SafetyNotice straight after the header when there are notices, ContactCard last", () => {
  const calm = planBlocks(complete(), preview({ notices: [] }), null, {});
  assert.equal(calm[0], "AnswerHeader");
  assert.equal(calm.includes("SafetyNotice"), false);
  assert.equal(calm.at(-1), "ContactCard");

  const serious = planBlocks(complete({ bite: "skin_broken" }), preview({ level: 3, notices: [{ kind: "danger", text: "x" }], cards: [] }), null, {});
  assert.deepEqual(serious.slice(0, 3), ["AnswerHeader", "SafetyNotice", "DogBrief"]);
  assert.equal(serious.at(-1), "ContactCard");
  // Browser notices count too while the preview loads.
  const loading = planBlocks(complete({ onset: "sudden" }), { status: "loading", data: null }, null, {});
  assert.deepEqual(loading.slice(0, 4), ["AnswerHeader", "SafetyNotice", "DogBrief", "MatchSkeleton"]);
});

test("planBlocks: count-only at level 3, an unknown ZIP, outside the metro and in count mode", () => {
  const level3 = preview({ level: 3 });
  assert.ok(planBlocks(complete(), level3, null, {}).includes("CountOnly"));
  assert.equal(planBlocks(complete(), level3, null, {}).includes("MatchCards"), false);
  for (const over of [{ location: "unknown" as const }, { location: "outside_metro" as const, eligible_count: null }, { mode: "count" as const }]) {
    assert.ok(planBlocks(complete(), preview(over), null, {}).includes("CountOnly"));
  }
  assert.ok(planBlocks(complete(), preview(), null, {}).includes("MatchCards"));
});

test("planBlocks: never a question card, only known blocks, and a parse can't add or reorder blocks", () => {
  const parse = { answers: {}, answer_line: null, clarify: "zip", risk_flag: "none" as const, layout: ["CompareTable", "Nope", "Explainer"] };
  const withParse = planBlocks(complete(), preview(), parse as never, {});
  assert.deepEqual(withParse, planBlocks(complete(), preview(), null, {}));
  for (const b of withParse) assert.ok((BLOCKS as readonly string[]).includes(b));
  assert.equal((withParse as string[]).includes("ClarifyQuestion"), false);
  assert.equal((withParse as string[]).includes("CompareTable"), false);
});

test("planBlocks: preview failure or switch-off shows the supply line instead of results", () => {
  const failed = planBlocks(complete(), { status: "failed", data: null }, null, {});
  assert.ok(failed.includes("SupplyLine"));
  for (const b of ["MatchCards", "CountOnly", "WidenSearch", "FilterChips", "CostContext", "RequestedTrainerFit"]) {
    assert.equal((failed as string[]).includes(b), false, b);
  }
  assert.deepEqual(failed.slice(-2), ["Explainer", "ContactCard"]);
});

test("planBlocks: optional order follows format and level", () => {
  const cost = { label: "Private sessions", unit: "session" as const, min: 95, median: 120, max: 160, n: 11, checked: "Nov 2026" };
  const tail = (b: string[]) => b.filter((x) => ["FilterChips", "CostContext", "Explainer"].includes(x));
  const everyday = complete({ problems: ["barking"] });
  assert.deepEqual(tail(planBlocks(everyday, preview({ level: 1, cost }), null, {})), ["FilterChips", "CostContext", "Explainer"]);
  const bt = complete({ problems: ["barking"], format: "board_and_train", budget: "bt_2000_3500" });
  assert.deepEqual(tail(planBlocks(bt, preview({ level: 1, cost }), null, {})), ["CostContext", "FilterChips", "Explainer"]);
  assert.deepEqual(tail(planBlocks(complete(), preview({ level: 2, cost }), null, {})), ["FilterChips", "Explainer", "CostContext"]);
  assert.equal(planBlocks(complete(), preview({ cost: null }), null, {}).includes("CostContext"), false);
});

test("planBlocks: widen buttons when fewer than 3 fit, or the hand-search promise at 0", () => {
  const widen = [{ kind: "travel" as const, count: 4, label: "Include 4 more within 30 miles", patch: { travel_miles: 30 } }];
  assert.ok(planBlocks(complete(), preview({ eligible_count: 2, widen }), null, {}).includes("WidenSearch"));
  assert.ok(planBlocks(complete(), preview({ eligible_count: 0, cards: [] }), null, {}).includes("WidenSearch"));
  assert.equal(planBlocks(complete(), preview({ eligible_count: 5, widen }), null, {}).includes("WidenSearch"), false);
});

test("readPreview drops malformed cards and unsafe fields, and rejects fallback replies", () => {
  assert.equal(readPreview({ ok: false, fallback: true }), null);
  assert.equal(readPreview({ ok: false, disabled: true }), null);
  assert.equal(readPreview({ ok: true, level: 4 }), null);
  const p = readPreview({
    ok: true, mode: "named", level: 2, notices: [{ kind: "warn", text: "Vet" }, { kind: "x", text: "no" }], location: "ok", eligible_count: 7.2,
    cards: [
      { ref: "3f9a1c0b7d2e4a51", name: "[Sample] Rook Pack", headline: "Behaviour consultant · Cedar Park", reason: "r".repeat(200), colour: "red", distance_miles: 6.4, email: "a@b.c" },
      { ref: "not-a-ref", headline: "x" },
    ],
    widen: [{ kind: "travel", count: 4, label: "More", patch: { travel_miles: 30 } }, { kind: "teleport", count: 1, label: "x", patch: {} }],
    cost: { label: "Sessions", unit: "session", min: 95, median: 120, max: 160, n: 2 },
  });
  assert.ok(p);
  assert.equal(p.cards.length, 1);
  assert.equal(p.cards[0].name, "Rook Pack");
  assert.equal(p.cards[0].reason.length, 90);
  assert.equal(p.cards[0].colour, null);
  assert.equal(p.cards[0].distance_miles, 6);
  assert.equal("email" in p.cards[0], false);
  assert.equal(p.notices.length, 1);
  assert.equal(p.widen.length, 1);
  assert.equal(p.cost, null, "fewer than 3 prices is not a range");
  assert.equal(p.eligible_count, 7);
});

test("widen patches change only the distance and format, with source 'widen'", () => {
  const s = complete({ travel_miles: 10 });
  assert.equal(applyPatch(s, { travel_miles: 30, email: "x", bite: "no_break" }), true);
  assert.equal(s.answers.travel_miles, 30);
  assert.equal(s.sources.travel_miles, "widen");
  assert.equal(s.answers.bite, "no");
  assert.equal(applyPatch(s, { travel_miles: 25 }), false);
  applyPatch(s, { format: "virtual" });
  assert.equal(s.sources.format, "widen");
  assert.equal(s.sources.travel_miles, "implied_virtual");
});

// ---- Text.

test("answerLine is at most 140 characters and uses the dog's name", () => {
  const s = complete();
  assert.equal(answerLine(s.answers), "Help with reacting to dogs or people on leash · 1–3 years · 25–60 lb, in your home near 78704");
  s.answers.dog_name = "Biscuit";
  assert.ok(answerLine(s.answers).startsWith("Help for Biscuit: reacting to dogs"));
  s.answers.problems = ["service_therapy", "advanced_sport", "aggression_people"];
  s.answers.dog_name = "A very long dog name indeed";
  assert.ok(answerLine(s.answers).length <= ANSWER_LINE_MAX);
  s.answers.format = "virtual";
  assert.equal(answerLine(s.answers).includes("78704"), false);
});

test("guardAnswerLine rejects prices, emails, links and long numbers", () => {
  assert.equal(guardAnswerLine("Budget $150"), null);
  assert.equal(guardAnswerLine("mail me@x.com"), null);
  assert.equal(guardAnswerLine("see https://x.com"), null);
  assert.equal(guardAnswerLine("see www.x.com"), null);
  assert.equal(guardAnswerLine("near 78704"), null);
  assert.equal(guardAnswerLine("A 2-year-old rescue who lunges at dogs"), "A 2-year-old rescue who lunges at dogs");
  assert.ok(guardAnswerLine("word ".repeat(60))!.length <= ANSWER_LINE_MAX);
  assert.equal(guardAnswerLine(42), null);
});

test("saving never writes contact details, notes or the owner's words", () => {
  const s = complete({ dog_name: "Biscuit" });
  const leaky = s.answers as unknown as Record<string, unknown>;
  Object.assign(leaky, { name: "Sam", email: "sam@example.com", phone: "5125550100", consent: true, website: "x", notes: "note", owner_words: "words" });
  const saved = serialise(s, 3);
  for (const k of PRIVATE) assert.equal(saved.includes(`"${k}"`), false, k);
  assert.equal(saved.includes("sam@example.com"), false);
  const back = deserialise(saved);
  assert.equal(back?.screen, 3);
  assert.equal(back?.state.answers.dog_name, "Biscuit");
  assert.deepEqual(back?.state.answers.household, ["other_dogs"]);
});

test("a v1 draft (today's 11 steps) restores, with the distance and step mapped", () => {
  const v1 = JSON.stringify({ data: { problems: ["barking"], bite: "no", travel: "20", zip: "78704", budget: "bt_under_2000", format: "in_home" }, step: 6 });
  const back = deserialise(v1);
  assert.equal(back?.screen, 3);
  assert.equal(back?.state.answers.travel_miles, 20);
  assert.equal(back?.state.answers.budget, "", "a band that doesn't fit the format is dropped");
  assert.equal(deserialise("{not json"), null);
  assert.equal(deserialise(JSON.stringify({ v: 2, data: { problems: ["x", "barking"], bite: "<b>" }, screen: 9 }))?.state.answers.bite, "");
});

test("only OPTIONS keys are sent as sources", () => {
  const s = complete();
  s.sources = { zip: "described", breed: "described", problems: "described", travel_miles: "implied_virtual" };
  assert.deepEqual(submitSources(s), { problems: "described", travel_miles: "implied_virtual" });
});

test("brief chips mark answers read from the owner's words, and summary rows mirror the trainer summary", () => {
  const s = complete({ dog_name: "Biscuit", bite: "no_break", bite_who: "dog", bite_when: "1_6_months" });
  s.sources.problems = "described";
  const chips = briefChips(s);
  assert.equal(chips.find((c) => c.row === "problems")?.described, true);
  assert.equal(chips.find((c) => c.row === "bite")?.described, false, "safety answers are always the owner's");
  const rows = summaryRows(s.answers, { notes: "Shy with men", aiRisk: "bite_mentioned" });
  assert.deepEqual(rows[0], ["Dog's name", "Biscuit"]);
  assert.deepEqual(rows.find(([k]) => k === "Bite details"), ["Bite details", "Bitten: another dog, 1–6 months ago"]);
  assert.deepEqual(rows.at(-1), ["Raised by description", "Mentioned a bite"]);
});

test("fine-tune chips: budget replaces timing for board-and-train; no distance for online", () => {
  assert.deepEqual(filterChipRows(complete().answers), ["format", "method", "zip", "timing"]);
  assert.deepEqual(filterChipRows(complete({ format: "board_and_train" }).answers), ["format", "method", "zip", "budget"]);
  assert.deepEqual(filterChipRows(complete({ format: "virtual" }).answers), ["format", "method", "timing"]);
});

test("supply counts never add problems together, and consent follows a redirect", () => {
  const counts = { barking: { any: 9, in_home: 4 }, recall: { any: 5, in_home: 6 } };
  assert.equal(supplyCount(counts, complete({ problems: ["barking", "recall"], format: "in_home" }).answers), 6);
  assert.equal(supplyCount(counts, complete({ problems: ["barking"], format: "" }).answers), 9);
  assert.equal(supplyCount(counts, complete({ problems: [] }).answers), null);
  assert.match(consentText("Sniffout", "Rook Pack", true), /up to 3 matched behaviour professionals/);
  assert.match(consentText("Sniffout", "Rook Pack", false), /with Rook Pack and, if they can't help/);
});
