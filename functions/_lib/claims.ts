// Links a signed-in user to a trainer profile (the claim flow) and sets up their review invite link.
import type { Env } from "./env.ts";
import { db, eq, insert, update } from "./db.ts";
import { HttpError } from "./http.ts";

export async function approveClaim(env: Env, trainerId: string, userId: string, requestId: string | null, who: string) {
  const existing = await db<any[]>(env, `trainer_accounts?trainer_id=${eq(trainerId)}&select=user_id`);
  if (existing.length && existing[0].user_id !== userId) throw new HttpError(409, "This profile has already been claimed. Email us if that's wrong.");
  const mine = await db<any[]>(env, `trainer_accounts?user_id=${eq(userId)}&select=trainer_id`);
  if (mine.length && mine[0].trainer_id !== trainerId) throw new HttpError(409, "Your account already manages another profile. Email us to manage more than one.");
  if (!existing.length) await insert(env, "trainer_accounts", { user_id: userId, trainer_id: trainerId }, "id");
  await update(env, "trainers", `id=${eq(trainerId)}`, { claim_status: "claimed" });
  if (requestId) await update(env, "claim_requests", `id=${eq(requestId)}`, { status: "approved", decided_at: new Date().toISOString(), decided_by: who });
  const invites = await db<any[]>(env, `review_invites?trainer_id=${eq(trainerId)}&kind=eq.trainer&select=id`);
  if (!invites.length) await insert(env, "review_invites", { kind: "trainer", trainer_id: trainerId }, "id");
}

/** A short code the trainer places on their website to prove they control it. */
export function newClaimCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return "claim-" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** True if the code appears in the page HTML (a meta tag, a comment or visible text all count). */
export function pageHasCode(html: string, code: string): boolean {
  return html.includes(code);
}
