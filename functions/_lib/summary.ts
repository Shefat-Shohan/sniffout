// Human-readable intake answers, for the trainer lead email, the ops panel and the trainer portal.
import { problemLabel } from "../../site/src/lib/config.ts";
import { ANSWER_LABELS as L, answerLabel, BITE_DETAIL_LABELS, RISK_FLAG_LABELS, type RiskFlag } from "../../site/src/lib/intake-labels.ts";
import { RAISING_RISK_FLAGS } from "../../site/src/lib/severity.ts";

function biteDetail(d: unknown): string | null {
  if (!d || typeof d !== "object") return null;
  const { who, when } = d as { who?: string; when?: string };
  const parts = [
    who && who in BITE_DETAIL_LABELS.who ? `Bitten: ${BITE_DETAIL_LABELS.who[who as keyof typeof BITE_DETAIL_LABELS.who].toLowerCase()}` : null,
    when && when in BITE_DETAIL_LABELS.when ? BITE_DETAIL_LABELS.when[when as keyof typeof BITE_DETAIL_LABELS.when].toLowerCase() : null,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

export function answerSummary(a: Record<string, any>): [string, string][] {
  const rows: [string, string][] = [
    ["Wants help with", (a.problems ?? []).map(problemLabel).join(", ")],
    ["Bite history", L.bite[a.bite] ?? a.bite],
    ["Lives with or visits", (a.household ?? []).map((h: string) => L.household[h] ?? h).join(", ")],
    ["Started", L.onset[a.onset] ?? a.onset],
    ["Dog", [L.age[a.age], a.breed, L.weight[a.weight]].filter(Boolean).join(", ")],
    ["Format", a.format == null ? a.format : answerLabel("format", a.format)],
    ["Methods", L.method[a.method] ?? a.method],
    ["Budget", L.budget[a.budget] ?? a.budget],
    ["Location", `ZIP ${a.zip}, up to ${a.travel_miles} miles`],
    ["Start", L.timing[a.timing] ?? a.timing],
  ];
  // Optional extras, shown only when the owner gave them. Sources and preview data stay out:
  // they are for ops, not for the trainers who read this.
  const dogName = typeof a.dog_name === "string" ? a.dog_name.trim() : "";
  if (dogName) rows.unshift(["Dog's name", dogName]);
  const bite = biteDetail(a.bite_detail);
  if (bite) rows.splice(rows.findIndex(([k]) => k === "Bite history") + 1, 0, ["Bite details", bite]);
  if (typeof a.notes === "string" && a.notes.trim()) rows.push(["Note from the owner", a.notes.trim()]);
  if (typeof a.owner_words === "string" && a.owner_words.trim()) rows.push(["In their words", a.owner_words.trim()]);
  // Only the flags that can lift severity are worth a row; "none" and sudden_change change nothing.
  if (typeof a.ai_risk === "string" && RAISING_RISK_FLAGS.has(a.ai_risk)) rows.push(["Raised by description", RISK_FLAG_LABELS[a.ai_risk as RiskFlag]]);
  return rows;
}
