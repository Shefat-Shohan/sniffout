// Server side of the feature switches in site/src/lib/features.ts. Cloudflare Pages variables apply
// to both the build and the Functions, so one PUBLIC_FEATURE_* variable switches a feature everywhere.
import { HttpError } from "./http.ts";

export type Feature = "TRAINER_TOOLS" | "AI_SEARCH" | "GROWTH_PAGES" | "REVIEWS" | "PRO_PLAN";

export function featureOn(env: object, feature: Feature): boolean {
  const e = env as Record<string, unknown>;
  return e.PUBLIC_FEATURE_ALL === "true" || e[`PUBLIC_FEATURE_${feature}`] === "true";
}

/** Throws a 404 when the feature is off, so an endpoint behaves as if it isn't there yet. */
export function requireFeature(env: object, feature: Feature): void {
  if (!featureOn(env, feature)) throw new HttpError(404, "Not available yet.");
}
