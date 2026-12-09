// Feature switches. The Build Plan ships features in stages; each switch turns one stage on.
// Everything is OFF unless its variable is "true". Set them in Cloudflare Pages > Settings >
// Variables (they apply to the build and to the Functions), then rebuild.
// PUBLIC_FEATURE_ALL=true turns every feature on, for local development and staging.
//
// | Switch          | Plan date                  | What it turns on                                              |
// | TRAINER_TOOLS   | after the early read (29 Jan) | /portal, /claim, claim links, trainer sign-in link          |
// | AI_SEARCH       | from 1 Feb                 | "Ask about your dog" box and the 50/50 AI intake test         |
// | GROWTH_PAGES    | 5 metros (12 Mar)          | metro x format pages, cost pages, cost report, guides         |
// | REVIEWS         | Pro plan (26 Mar)          | /review, review links on profiles and in the portal           |
// | PRO_PLAN        | Pro plan (26 Mar)          | Featured strip, Plan section and Stripe checkout              |
//
// The ops panel (/ops) is internal and always on. Matching on fit never depends on a switch.

export type Feature = "TRAINER_TOOLS" | "AI_SEARCH" | "GROWTH_PAGES" | "REVIEWS" | "PRO_PLAN";

// Literal accesses, so Vite can inline the values into browser code.
const raw: Record<Feature | "ALL", string | undefined> = {
  ALL: import.meta.env.PUBLIC_FEATURE_ALL,
  TRAINER_TOOLS: import.meta.env.PUBLIC_FEATURE_TRAINER_TOOLS,
  AI_SEARCH: import.meta.env.PUBLIC_FEATURE_AI_SEARCH,
  GROWTH_PAGES: import.meta.env.PUBLIC_FEATURE_GROWTH_PAGES,
  REVIEWS: import.meta.env.PUBLIC_FEATURE_REVIEWS,
  PRO_PLAN: import.meta.env.PUBLIC_FEATURE_PRO_PLAN,
};

const on = (v: string | undefined) => v === "true";

export const FEATURES: Record<Feature, boolean> = {
  TRAINER_TOOLS: on(raw.ALL) || on(raw.TRAINER_TOOLS),
  AI_SEARCH: on(raw.ALL) || on(raw.AI_SEARCH),
  GROWTH_PAGES: on(raw.ALL) || on(raw.GROWTH_PAGES),
  REVIEWS: on(raw.ALL) || on(raw.REVIEWS),
  PRO_PLAN: on(raw.ALL) || on(raw.PRO_PLAN),
};
