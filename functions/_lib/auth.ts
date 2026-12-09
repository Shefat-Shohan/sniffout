// Verifies a Supabase Auth access token (sent by the portal and ops panel as a Bearer token).
import type { Env } from "./env.ts";
import { db, eq } from "./db.ts";
import { HttpError } from "./http.ts";

export interface User {
  id: string;
  email: string;
}

export async function getUser(request: Request, env: Env): Promise<User> {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Please sign in.");
  const res = await fetch(`${env.SUPABASE_URL.replace(/\/$/, "")}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new HttpError(401, "Your sign-in has expired. Please sign in again.");
  const u = (await res.json()) as { id: string; email?: string };
  return { id: u.id, email: (u.email ?? "").toLowerCase() };
}

export async function requireOps(request: Request, env: Env): Promise<User & { name: string }> {
  const user = await getUser(request, env);
  const rows = await db<{ name: string }[]>(env, `ops_users?user_id=${eq(user.id)}&select=name`);
  if (!rows.length) throw new HttpError(403, "This account is not on the ops team.");
  return { ...user, name: rows[0].name };
}

/** The trainer profile this user has claimed, if any. */
export async function trainerAccount(env: Env, userId: string) {
  const rows = await db<{ id: string; trainer_id: string; plan: string; stripe_customer_id: string | null; subscription_status: string }[]>(
    env,
    `trainer_accounts?user_id=${eq(userId)}&select=id,trainer_id,plan,stripe_customer_id,subscription_status`,
  );
  return rows[0] ?? null;
}
