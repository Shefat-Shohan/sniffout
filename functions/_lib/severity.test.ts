import { test } from "node:test";
import assert from "node:assert/strict";
import { assessSeverity, NOTICES } from "./severity.ts";
import { parseIntake, trafficSource, ValidationError } from "./intake.ts";

const base = { problems: ["puppy_basics"], bite: "no", household: ["none"], onset: "always" };

test("everyday training is level 1", () => {
  const s = assessSeverity(base);
  assert.equal(s.level, 1);
  assert.equal(s.notices.length, 0);
});

test("behaviour problems and minor bites are level 2", () => {
  assert.equal(assessSeverity({ ...base, problems: ["leash_reactivity"] }).level, 2);
  assert.equal(assessSeverity({ ...base, bite: "no_break" }).level, 2);
  assert.equal(assessSeverity({ ...base, bite: "not_sure" }).level, 2);
  assert.equal(assessSeverity({ ...base, problems: ["aggression_people"] }).level, 2);
});

test("broken skin or aggression around children is level 3 with fixed notices", () => {
  const bite = assessSeverity({ ...base, bite: "skin_broken" });
  assert.equal(bite.level, 3);
  assert.deepEqual(bite.notices.map((n) => n.text), [NOTICES.level3, NOTICES.medical]);
  assert.equal(assessSeverity({ ...base, bite: "deep_repeated" }).level, 3);
  assert.equal(assessSeverity({ ...base, problems: ["aggression_people"], household: ["children"] }).level, 3);
  assert.equal(assessSeverity({ ...base, problems: ["aggression_people"], household: ["vulnerable_adults"] }).level, 3);
  // Aggression toward dogs with children at home is a behaviour case, not level 3 on its own.
  assert.equal(assessSeverity({ ...base, problems: ["aggression_dogs"], household: ["children"] }).level, 2);
});

test("sudden onset adds the vet note without changing the level", () => {
  const s = assessSeverity({ ...base, onset: "sudden" });
  assert.equal(s.level, 1);
  assert.equal(s.vetNote, true);
  assert.deepEqual(s.notices.map((n) => n.text), [NOTICES.vet]);
});

const valid = {
  problems: ["leash_reactivity"], bite: "no", household: ["other_dogs"], onset: "gradual", age: "1_3y", breed: " Mix ",
  weight: "25_60", format: "in_home", method: "not_sure", budget: "session_100_150", zip: "78704", travel_miles: 20,
  timing: "month", name: "Sam", email: "Sam@Example.com", phone: "", consent: true, website: "",
  utm: { utm_source: "Meta", utm_campaign: "reactive", evil: "x" }, referrer: null,
};

test("parses a valid intake", () => {
  const p = parseIntake(valid);
  assert.equal(p.answers.breed, "Mix");
  assert.equal(p.contact.email, "sam@example.com");
  assert.equal(p.contact.phone, null);
  assert.deepEqual(p.utm, { utm_source: "Meta", utm_campaign: "reactive" });
  assert.equal(p.isBot, false);
});

test("rejects bad answers", () => {
  const bad = (over: object) => assert.throws(() => parseIntake({ ...valid, ...over }), ValidationError);
  bad({ problems: [] });
  bad({ problems: ["barking", "recall", "manners", "leash_pulling"] });
  bad({ problems: ["made_up"] });
  bad({ household: ["none", "children"] });
  bad({ zip: "7870" });
  bad({ email: "nope" });
  bad({ consent: false });
  bad({ travel_miles: 50 });
  bad({ format: "board_and_train" }); // session budget with board-and-train
});

test("honeypot marks bots", () => {
  assert.equal(parseIntake({ ...valid, website: "http://spam" }).isBot, true);
});

test("traffic source", () => {
  assert.equal(trafficSource({ utm_source: "Meta" }, null), "meta");
  assert.equal(trafficSource({ fbclid: "x" }, null), "meta");
  assert.equal(trafficSource({}, "https://www.google.com/"), "google_organic");
  assert.equal(trafficSource({}, null), "direct");
});

test("a description flag lifts everyday training to level 2, never higher and never lower", () => {
  for (const flag of ["bite_mentioned", "injury_mentioned", "aggression_people"]) {
    const s = assessSeverity({ ...base, ai_risk: flag });
    assert.equal(s.level, 2, flag);
    assert.deepEqual(s.reasons, [`raised by description: ${flag}`]);
    assert.equal(s.notices.length, 0); // no level 3 notice and no medical notice from words alone
  }
  // Already level 2 or 3: unchanged, and no extra reason.
  const two = assessSeverity({ ...base, problems: ["leash_reactivity"], ai_risk: "bite_mentioned" });
  assert.equal(two.level, 2);
  assert.ok(!two.reasons.some((r) => r.startsWith("raised by description")));
  const three = assessSeverity({ ...base, bite: "skin_broken", ai_risk: "injury_mentioned" });
  assert.equal(three.level, 3);
  assert.deepEqual(three, assessSeverity({ ...base, bite: "skin_broken" }));
  // Even aggression toward people in the words, with children at home, stays level 2: level 3 needs the owner's taps.
  assert.equal(assessSeverity({ ...base, household: ["children"], ai_risk: "aggression_people" }).level, 2);
});

test("sudden_change, none, unknown and missing flags change nothing", () => {
  for (const ai_risk of ["sudden_change", "none", "bit_someone", "", null, undefined]) {
    assert.deepEqual(assessSeverity({ ...base, ai_risk }), assessSeverity(base), String(ai_risk));
  }
  // No flag ever yields level 3.
  for (const ai_risk of ["none", "bite_mentioned", "injury_mentioned", "aggression_people", "sudden_change"]) {
    for (const household of [["none"], ["children"], ["vulnerable_adults"]]) {
      assert.notEqual(assessSeverity({ ...base, household, ai_risk }).level, 3);
    }
  }
});
