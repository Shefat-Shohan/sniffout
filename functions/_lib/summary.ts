// Human-readable intake answers, for the trainer lead email, the ops panel and the trainer portal.
import { FORMATS, problemLabel } from "../../site/src/lib/config.ts";

const L: Record<string, Record<string, string>> = {
  bite: { no: "No", no_break: "Yes, skin not broken", skin_broken: "Yes, skin broken", deep_repeated: "Yes, deep or repeated bites", not_sure: "Not sure" },
  household: { children: "Children", vulnerable_adults: "Older or vulnerable adults", other_dogs: "Other dogs", cats_other: "Cats or other pets", none: "None of these" },
  onset: { always: "Always been this way", gradual: "Built up over time", sudden: "Suddenly, in the last few weeks" },
  age: { under_6m: "Under 6 months", "6_12m": "6–12 months", "1_3y": "1–3 years", "3_8y": "3–8 years", over_8y: "Over 8 years" },
  weight: { under_25: "Under 25 lb", "25_60": "25–60 lb", over_60: "Over 60 lb" },
  method: { reward_only: "Reward-based only", any: "Open to any method", not_sure: "Not sure" },
  budget: {
    session_under_100: "Under $100 a session", session_100_150: "$100–150 a session", session_over_150: "Over $150 a session",
    bt_under_2000: "Under $2,000 (board-and-train)", bt_2000_3500: "$2,000–3,500 (board-and-train)", bt_over_3500: "Over $3,500 (board-and-train)",
  },
  timing: { week: "Within a week", month: "Within a month", flexible: "Flexible" },
};

const fmt = (code: string) => (code === "any" ? "No preference" : (FORMATS.find((f) => f.code === code)?.label ?? code));

export function answerSummary(a: Record<string, any>): [string, string][] {
  return [
    ["Wants help with", (a.problems ?? []).map(problemLabel).join(", ")],
    ["Bite history", L.bite[a.bite] ?? a.bite],
    ["Lives with or visits", (a.household ?? []).map((h: string) => L.household[h] ?? h).join(", ")],
    ["Started", L.onset[a.onset] ?? a.onset],
    ["Dog", [L.age[a.age], a.breed, L.weight[a.weight]].filter(Boolean).join(", ")],
    ["Format", fmt(a.format)],
    ["Methods", L.method[a.method] ?? a.method],
    ["Budget", L.budget[a.budget] ?? a.budget],
    ["Location", `ZIP ${a.zip}, up to ${a.travel_miles} miles`],
    ["Start", L.timing[a.timing] ?? a.timing],
  ];
}
