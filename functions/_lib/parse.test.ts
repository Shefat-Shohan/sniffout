// Generative search v0: the parse schema, sanitise(), the answer-line guard, the local fixture parser
// and the /api/parse-intake handler. Bite and household must never come back from a parse.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { CLARIFY_FIELDS, PARSE_SCHEMA, SYSTEM_PROMPT, guardAnswerLine, sanitise, type ParsedAnswers } from "./parse.ts";
import { fixtureAllowed, ruleParse, type RawParse } from "./parse-fixture.ts";
import { OPTIONS, RISK_FLAGS } from "../../site/src/lib/intake-labels.ts";
import { onRequestPost } from "../api/parse-intake.ts";

/** What sanitise() should keep from a raw parse that is already valid: every non-null intake field. */
function expectedAnswers(raw: RawParse): ParsedAnswers {
  const out: Record<string, unknown> = {};
  for (const k of ["problems", "onset", "age", "weight", "format", "method", "budget", "timing", "breed", "zip"] as const) {
    const v = raw[k];
    if (Array.isArray(v) ? v.length : v) out[k] = v;
  }
  return out as ParsedAnswers;
}

test("parse schema: no bite or household, a risk flag, clarify on any field but travel", () => {
  const props = PARSE_SCHEMA.properties as Record<string, any>;
  assert.equal(props.bite, undefined);
  assert.equal(props.household, undefined);
  assert.equal(props.travel_miles, undefined);
  // Strict structured outputs need every property listed as required.
  assert.deepEqual([...PARSE_SCHEMA.required].sort(), Object.keys(props).sort());
  assert.deepEqual(props.risk_flag.enum, [...RISK_FLAGS]);
  const clarify: string[] = props.clarify.anyOf[0].enum;
  const allowed = CLARIFY_FIELDS as readonly string[];
  assert.deepEqual(clarify, [...CLARIFY_FIELDS]);
  assert.ok(!allowed.includes("travel_miles"));
  for (const f of ["problems", "bite", "household", "onset", "age", "weight", "format", "method", "budget", "zip", "timing"]) assert.ok(allowed.includes(f), f);
  assert.deepEqual(props.problems.items.enum, [...OPTIONS.problems]);
  assert.match(SYSTEM_PROMPT, /risk_flag: bite_mentioned only for a real bite or snap/);
  assert.match(SYSTEM_PROMPT, /not puppy mouthing/);
  assert.match(SYSTEM_PROMPT, /Never name trainers or prices/);
});

test("sanitise: never returns bite or household, even when the raw output has valid ones", () => {
  const p = sanitise({
    problems: ["aggression_dogs"], bite: "skin_broken", household: ["children"], onset: "sudden", age: "3_8y",
    breed: "Boxer", weight: "25_60", format: "in_home", method: "reward_only", budget: "session_over_150",
    zip: "78745", timing: "week", answer_line: "Help with a boxer who fights other dogs", clarify: "household", risk_flag: "bite_mentioned",
  });
  assert.ok(!("bite" in p.answers));
  assert.ok(!("household" in p.answers));
  assert.deepEqual(p.answers, {
    problems: ["aggression_dogs"], onset: "sudden", age: "3_8y", weight: "25_60", format: "in_home", method: "reward_only",
    budget: "session_over_150", timing: "week", breed: "Boxer", zip: "78745",
  });
  assert.equal(p.clarify, "household");
  assert.equal(p.risk_flag, "bite_mentioned");
  assert.deepEqual(Object.keys(p), ["answers", "answer_line", "clarify", "risk_flag"]);
});

test("sanitise: risk flag, clarify and unknown keys", () => {
  assert.equal(sanitise({ risk_flag: "very_bad" }).risk_flag, "none");
  assert.equal(sanitise({}).risk_flag, "none");
  assert.equal(sanitise(null).risk_flag, "none");
  for (const f of RISK_FLAGS) assert.equal(sanitise({ risk_flag: f }).risk_flag, f);
  assert.equal(sanitise({ clarify: "onset" }).clarify, "onset");
  assert.equal(sanitise({ clarify: "bite" }).clarify, "bite");
  assert.equal(sanitise({ clarify: "travel_miles" }).clarify, null);
  assert.equal(sanitise({ clarify: "email" }).clarify, null);
  // The model-chosen layout keys are not part of v0: whatever comes back is ignored.
  const p = sanitise({ problems: ["barking"], layout: ["CompareTable"], filters: ["format"], explainer: "methods", travel_miles: 30 });
  assert.deepEqual(p.answers, { problems: ["barking"] });
  assert.deepEqual(Object.keys(p), ["answers", "answer_line", "clarify", "risk_flag"]);
});

test("sanitise: fixed options only, the board-and-train budget coupling, guarded breed and ZIP", () => {
  const p = sanitise({
    problems: ["leash_reactivity", "made_up", "leash_reactivity", "barking", "recall", "manners"], onset: "maybe",
    age: "1_3y", weight: 40, format: "board_and_train", method: "shock", budget: "session_100_150", zip: "7870", timing: "now",
  });
  assert.deepEqual(p.answers, { problems: ["leash_reactivity", "barking", "recall"], age: "1_3y", format: "board_and_train" });
  assert.equal(sanitise({ format: "in_home", budget: "bt_over_3500" }).answers.budget, undefined);
  assert.equal(sanitise({ budget: "bt_over_3500" }).answers.budget, "bt_over_3500"); // no format yet: the page asks
  assert.equal(sanitise({ breed: "  Lab   mix " }).answers.breed, "Lab mix");
  assert.equal(sanitise({ breed: "call 512 555 0199" }).answers.breed, undefined);
  assert.equal(sanitise({ breed: "see www.example.com" }).answers.breed, undefined);
  assert.equal(sanitise({ breed: "x".repeat(200) }).answers.breed?.length, 80);
  assert.equal(sanitise({ zip: " 78704 " }).answers.zip, "78704");
});

test("guardAnswerLine: no prices, contacts, links or long numbers; at most 140 characters", () => {
  for (const bad of ["Budget about $150 a session", "Email me at a@b.co", "See http://x.test", "Found you on HTTPS://x.test", "Visit www.example.com", "Near 78704", "Call 512"]) {
    assert.equal(guardAnswerLine(bad), null, bad);
  }
  assert.equal(guardAnswerLine("A 1–3 year old who reacts to dogs on walks"), "A 1–3 year old who reacts to dogs on walks");
  assert.equal(guardAnswerLine("  Help   with\nleash pulling "), "Help with leash pulling");
  assert.equal(guardAnswerLine(""), null);
  assert.equal(guardAnswerLine("   "), null);
  assert.equal(guardAnswerLine(null), null);
  assert.equal(guardAnswerLine(42), null);
  const long = guardAnswerLine("Help with reacting to dogs on walks ".repeat(10));
  assert.ok(long && long.length <= 140);
  assert.ok(long!.endsWith("…"));
  assert.ok(!/\s…$/.test(long!)); // cut at a word, not after a dangling space
  assert.equal(guardAnswerLine("x".repeat(200))!.length, 140);
  assert.equal(sanitise({ answer_line: "Around $150" }).answer_line, null);
  assert.equal(sanitise({ answer_line: "Help with barking" }).answer_line, "Help with barking");
});

test("parse fixture: only on a local run with no key", () => {
  const local = { PARSE_FIXTURES: "true", SUPABASE_URL: "http://127.0.0.1:54399" };
  const req = (url: string) => new Request(url, { method: "POST" });
  const here = req("http://localhost:8788/api/parse-intake");
  assert.equal(fixtureAllowed(local, here), true);
  assert.equal(fixtureAllowed({ ...local, SUPABASE_URL: "http://localhost:54321" }, req("http://127.0.0.1:8788/api/parse-intake")), true);
  assert.equal(fixtureAllowed({ ...local, OPENAI_API_KEY: "sk-test" }, here), false);
  assert.equal(fixtureAllowed({ ...local, SUPABASE_URL: "https://abc.supabase.co" }, here), false);
  assert.equal(fixtureAllowed({ ...local, SUPABASE_URL: "" }, here), false);
  assert.equal(fixtureAllowed({ ...local, SUPABASE_URL: "not a url" }, here), false);
  assert.equal(fixtureAllowed(local, req("https://sniffout.pages.dev/api/parse-intake")), false);
  assert.equal(fixtureAllowed(local, req("http://localhost.example.com/api/parse-intake")), false);
  assert.equal(fixtureAllowed({ ...local, PARSE_FIXTURES: "1" }, here), false);
  assert.equal(fixtureAllowed({ SUPABASE_URL: local.SUPABASE_URL }, here), false);
});

test("parse fixture: the spec's examples", () => {
  const r = ruleParse("My 2-year-old rescue lunges at dogs on walks, budget around $150, 78704");
  assert.deepEqual(r.problems, ["leash_reactivity"]);
  assert.equal(r.age, "1_3y");
  assert.equal(r.budget, "session_100_150");
  assert.equal(r.zip, "78704");
  assert.equal(r.risk_flag, "none");
  const s = sanitise(r);
  assert.deepEqual(s.answers, { problems: ["leash_reactivity"], age: "1_3y", budget: "session_100_150", zip: "78704" });
  assert.deepEqual(s.answers, expectedAnswers(r));
  assert.equal(s.answer_line, r.answer_line);
  assert.ok(s.answer_line && !s.answer_line.includes("78704"));

  assert.equal(ruleParse("he bit my neighbour").risk_flag, "bite_mentioned");
  assert.equal(ruleParse("He bit my neighbour's dog last week").risk_flag, "bite_mentioned");
  assert.deepEqual(ruleParse("He bit my neighbour's dog last week").problems, ["aggression_dogs"]);
  const pup = ruleParse("puppy keeps mouthing");
  assert.deepEqual(pup.problems, ["puppy_biting"]);
  assert.equal(pup.risk_flag, "none");
});

test("parse fixture: all 14 problems in everyday words", () => {
  const cases: [string, string][] = [
    ["We just got a new puppy and potty training is going badly", "puppy_basics"],
    ["She pulls on the leash so hard", "leash_pulling"],
    ["He barks at the door all day", "barking"],
    ["Jumps up on guests and counter surfs", "manners"],
    ["Won't come when called at the park", "recall"],
    ["Lunges and barks at other dogs on walks", "leash_reactivity"],
    ["She is scared of strangers and hides", "fear_anxiety"],
    ["He howls when we leave for work", "separation"],
    ["Growls when anyone goes near his food bowl", "resource_guarding"],
    ["Our puppy keeps nipping our hands", "puppy_biting"],
    ["He is aggressive toward strangers who visit", "aggression_people"],
    ["She gets into fights with other dogs at the park", "aggression_dogs"],
    ["We want to start agility and learn some tricks", "advanced_sport"],
    ["Hoping to train her as a therapy dog", "service_therapy"],
  ];
  assert.equal(new Set(cases.map(([, code]) => code)).size, OPTIONS.problems.length);
  for (const [text, code] of cases) assert.equal(ruleParse(text).problems[0], code, text);
  // A reactive dog's barking on walks is the reactivity, not a second problem.
  assert.deepEqual(ruleParse("Lunges and barks at other dogs on walks").problems, ["leash_reactivity"]);
  assert.deepEqual(ruleParse("He has separation anxiety").problems, ["separation"]);
  assert.ok(ruleParse("barks at dogs, scared of thunder, pulls on the leash, jumps on people").problems.length <= 3);
});

test("parse fixture: ages, sizes, breeds, budgets, formats, methods, timing, onset", () => {
  const age = (t: string) => ruleParse(t).age;
  assert.equal(age("a 12 weeks puppy"), "under_6m");
  assert.equal(age("12 weeks old"), "under_6m");
  assert.equal(age("our puppy"), "under_6m");
  assert.equal(age("she's 8 months old"), "6_12m");
  assert.equal(age("two year old"), "1_3y");
  assert.equal(age("5 yo"), "3_8y");
  assert.equal(age("my 10-year-old"), "over_8y");
  assert.equal(age("he is 4"), null); // no unit: ask
  assert.equal(age("we've had him for 2 weeks"), null);
  assert.equal(age("training in 3 weeks"), null);
  assert.equal(age("he is 3 years old and we adopted him 2 months ago"), "3_8y");

  const weight = (t: string) => ruleParse(t).weight;
  assert.equal(weight("about 60 lb"), "25_60");
  assert.equal(weight("an 85 pound dog"), "over_60");
  assert.equal(weight("10 kg"), "under_25");
  assert.equal(weight("a small dog"), "under_25");
  assert.equal(weight("a big dog"), "over_60");
  assert.equal(weight("we have small children"), null);
  assert.equal(weight("a chihuahua"), "under_25"); // from the breed when no size is given

  assert.equal(ruleParse("our lab mix").breed, "Labrador Retriever mix");
  assert.equal(ruleParse("a german shepherd").breed, "German Shepherd");
  assert.equal(ruleParse("a goldendoodle").breed, "Goldendoodle");
  assert.equal(ruleParse("a sweet mutt").breed, "Mixed breed");
  assert.equal(ruleParse("a rescue").breed, null);

  const budget = (t: string) => ruleParse(t).budget;
  assert.equal(budget("budget $150"), "session_100_150");
  assert.equal(budget("around 100"), "session_100_150");
  assert.equal(budget("under $100"), "session_under_100");
  assert.equal(budget("can spend 200 dollars"), "session_over_150");
  assert.equal(budget("board and train, about $2,500"), "bt_2000_3500");
  assert.equal(budget("board-and-train under $2k"), "bt_under_2000");
  assert.equal(budget("board & train, $5000 is fine"), "bt_over_3500");
  assert.equal(budget("around 30 lb"), null);
  assert.equal(budget("about 12 weeks old"), null);
  assert.equal(budget("$1,500 for sessions"), null); // too high for one session: ask

  const format = (t: string) => ruleParse(t).format;
  assert.equal(format("board and train please"), "board_and_train");
  assert.equal(format("in-home sessions"), "in_home");
  assert.equal(format("can someone come to our house"), "in_home");
  assert.equal(format("online is easiest"), "virtual");
  assert.equal(format("a group class"), "group");
  assert.equal(format("at a training facility"), "facility");
  assert.equal(format("in-home or online"), "in_home"); // the first one mentioned

  const method = (t: string) => ruleParse(t).method;
  assert.equal(method("reward-based only"), "reward_only");
  assert.equal(method("positive reinforcement"), "reward_only");
  assert.equal(method("no shock collars"), "reward_only");
  assert.equal(method("open to any method"), "any");
  assert.equal(method("we like him"), null);

  const timing = (t: string) => ruleParse(t).timing;
  assert.equal(timing("asap please"), "week");
  assert.equal(timing("this month"), "month");
  assert.equal(timing("no rush"), "flexible");
  assert.equal(timing("not urgent"), "flexible");

  const onset = (t: string) => ruleParse(t).onset;
  assert.equal(onset("it started suddenly"), "sudden");
  assert.equal(onset("getting worse over time"), "gradual");
  assert.equal(onset("he has always been this way"), "always");

  assert.equal(ruleParse("we're in 78745").zip, "78745");
  assert.equal(ruleParse("budget $15000").zip, null);
});

test("parse fixture: risk words; puppy mouthing and 'a bit' are not bites", () => {
  const risk = (t: string) => ruleParse(t).risk_flag;
  assert.equal(risk("my dog bit a jogger"), "bite_mentioned");
  assert.equal(risk("she has bitten my son twice"), "bite_mentioned");
  assert.equal(risk("he snapped at a child"), "bite_mentioned");
  assert.equal(risk("he bit my husband and he needed stitches"), "injury_mentioned");
  assert.equal(risk("the other dog was injured"), "injury_mentioned");
  assert.equal(risk("growls at strangers"), "aggression_people");
  assert.equal(risk("it started suddenly last week"), "sudden_change");
  assert.equal(risk("puppy keeps mouthing"), "none");
  assert.equal(risk("our puppy bites our hands"), "none");
  assert.equal(risk("he's a bit nervous on walks"), "none");
  assert.equal(risk("he has never bitten anyone"), "none");
  assert.equal(risk("he doesn't bite, he just barks"), "none");
  assert.equal(risk("he bites the leash"), "none");
  assert.equal(risk("our puppy bit my son and it drew blood"), "injury_mentioned");
});

test("parse fixture: every result passes sanitise unchanged, with a safe answer line", () => {
  const texts = [
    "My 2-year-old rescue lunges at dogs on walks, budget around $150, 78704",
    "12 weeks old lab mix, 60 lb, board and train, budget $2,500, asap",
    "Small terrier, in-home please, reward-based only, around 100, no rush",
    "My 9 year old German Shepherd suddenly snapped at my son, online sessions are fine, this month",
    "8-year-old pit bull mix, group classes, positive reinforcement, flexible, under $100, 78660",
    "board and train for our husky, $300",
    "He bit my neighbour's dog last week",
    "nothing useful here at all",
  ];
  for (const text of texts) {
    const raw = ruleParse(text);
    const s = sanitise(raw);
    assert.deepEqual(s.answers, expectedAnswers(raw), text);
    assert.equal(s.answer_line, raw.answer_line || null, text);
    assert.equal(s.clarify, raw.clarify, text);
    assert.equal(s.risk_flag, raw.risk_flag, text);
    assert.ok(!("bite" in s.answers) && !("household" in s.answers));
  }
  const r = ruleParse("12 weeks old lab mix, 60 lb, board and train, budget $2,500, asap");
  assert.equal(r.clarify, "problems");
  assert.deepEqual(sanitise(r).answers, {
    age: "under_6m", weight: "25_60", format: "board_and_train", budget: "bt_2000_3500", timing: "week", breed: "Labrador Retriever mix",
  });
  assert.equal(ruleParse("nothing useful here at all").answer_line, "");
});

// ---------- The handler ----------

const call = (env: Record<string, string>, text: unknown, url = "http://localhost:8788/api/parse-intake") =>
  (onRequestPost as any)({
    request: new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }),
    env,
    waitUntil: () => {},
  }) as Promise<Response>;

const LOCAL_ENV = { SUPABASE_URL: "http://127.0.0.1:54399", SUPABASE_SERVICE_ROLE_KEY: "x", PARSE_FIXTURES: "true" };

test("parse-intake: the local fixture answers in the v0 shape, noindex, never bite or household", async () => {
  const res = await call(LOCAL_ENV, "My 2-year-old bit my neighbour's dog, budget around $150, 78704");
  assert.equal(res.headers.get("X-Robots-Tag"), "noindex");
  assert.equal(res.headers.get("cache-control"), "no-store");
  const body: any = await res.json();
  assert.deepEqual(Object.keys(body), ["fallback", "answers", "answer_line", "clarify", "risk_flag"]);
  assert.equal(body.fallback, false);
  assert.equal(body.risk_flag, "bite_mentioned");
  assert.ok(!("bite" in body.answers) && !("household" in body.answers));
  assert.equal(body.answers.zip, "78704");
});

test("parse-intake: falls back without a key, with too little text, or off localhost", async () => {
  for (const [env, text, url] of [
    [{ SUPABASE_URL: "http://127.0.0.1:54399", PUBLIC_FEATURE_AI_SEARCH: "true" }, "My dog lunges at other dogs", undefined],
    [LOCAL_ENV, "short", undefined],
    [LOCAL_ENV, 42, undefined],
    [LOCAL_ENV, "My dog lunges at other dogs", "https://sniffout.pages.dev/api/parse-intake"],
    [{ ...LOCAL_ENV, SUPABASE_URL: "https://abc.supabase.co" }, "My dog lunges at other dogs", undefined],
  ] as [Record<string, string>, unknown, string | undefined][]) {
    const res = await call(env, text, url);
    assert.equal(res.headers.get("X-Robots-Tag"), "noindex");
    assert.deepEqual(await res.json(), { fallback: true });
  }
});

test("parse-intake: a fixture delay of 4 seconds or more acts like the real timeout", async () => {
  (mock.timers.enable as (o: object) => void)({ apis: ["setTimeout"] }); // object form (Node 20.4+); older typings only know the array
  try {
    const pending = call({ ...LOCAL_ENV, PARSE_FIXTURE_DELAY_MS: "5000" }, "My dog lunges at other dogs");
    // Let the handler read the body and start waiting before moving the clock.
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    mock.timers.tick(4000);
    const res = await pending;
    assert.equal(res.headers.get("X-Robots-Tag"), "noindex");
    assert.deepEqual(await res.json(), { fallback: true });

    const quick = call({ ...LOCAL_ENV, PARSE_FIXTURE_DELAY_MS: "300" }, "My dog lunges at other dogs");
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    mock.timers.tick(300);
    assert.equal(((await (await quick).json()) as any).fallback, false);
  } finally {
    mock.timers.reset();
  }
});

test("parse-intake: with a key the model is used, and its bite and household are stripped", async () => {
  const realFetch = globalThis.fetch;
  let sent: any = null;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body));
    const content = JSON.stringify({
      problems: ["aggression_dogs"], bite: "skin_broken", household: ["children"], onset: null, age: "1_3y", breed: null, weight: null,
      format: null, method: null, budget: null, zip: null, timing: null, answer_line: "Help for a dog who bit another dog for $200",
      clarify: "format", risk_flag: "bite_mentioned",
    });
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
  }) as typeof fetch;
  try {
    // PARSE_FIXTURES is ignored once a key is present.
    const res = await call({ ...LOCAL_ENV, OPENAI_API_KEY: "sk-test", PUBLIC_FEATURE_AI_SEARCH: "true" }, "My name is Jane Smith, my dog bit another dog");
    assert.equal(res.headers.get("X-Robots-Tag"), "noindex");
    const body: any = await res.json();
    assert.deepEqual(body, { fallback: false, answers: { problems: ["aggression_dogs"], age: "1_3y" }, answer_line: null, clarify: "format", risk_flag: "bite_mentioned" });
    assert.equal(sent.store, false);
    assert.equal(sent.response_format.json_schema.strict, true);
    assert.ok(!JSON.stringify(sent.messages).includes("Jane"));

    // AI_SEARCH off: no call at all.
    sent = null;
    const off = await call({ ...LOCAL_ENV, OPENAI_API_KEY: "sk-test" }, "My dog lunges at other dogs");
    assert.deepEqual(await off.json(), { fallback: true });
    assert.equal(sent, null);
  } finally {
    globalThis.fetch = realFetch;
  }
});
