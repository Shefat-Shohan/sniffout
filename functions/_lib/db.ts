// Supabase PostgREST with the service-role key (bypasses row-level security). Server-side only.
import type { Env } from "./env.ts";

export interface DbOptions extends RequestInit {
  prefer?: string;
}

export async function db<T = any>(env: Env, path: string, opts: DbOptions = {}): Promise<T> {
  const { prefer, headers, ...init } = opts;
  const res = await fetch(`${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "content-type": "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
      ...(headers ?? {}),
    },
  });
  if (!res.ok) throw new Error(`Supabase ${init.method ?? "GET"} ${path.split("?")[0]}: ${res.status} ${await res.text()}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

export const insert = <T = any>(env: Env, table: string, rows: unknown, select = "*") =>
  db<T[]>(env, `${table}?select=${select}`, { method: "POST", body: JSON.stringify(rows), prefer: "return=representation" });

export const update = <T = any>(env: Env, table: string, filter: string, patch: unknown) =>
  db<T[]>(env, `${table}?${filter}`, { method: "PATCH", body: JSON.stringify(patch), prefer: "return=representation" });

export const rpc = <T = any>(env: Env, fn: string, args: unknown) =>
  db<T>(env, `rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });

export const eq = (v: string) => `eq.${encodeURIComponent(v)}`;
