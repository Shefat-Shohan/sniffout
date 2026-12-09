// Minimal Stripe client for Workers (no SDK): form-encoded API calls and webhook signature checks.
import type { Env } from "./env.ts";
import { hmacHex, safeEqual } from "./tokens.ts";

/** Flattens {a: {b: 1}, c: [{d: 2}]} into Stripe's form keys: a[b]=1&c[0][d]=2. */
export function formEncode(obj: Record<string, unknown>, prefix = ""): string {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((item, i) => out.push(typeof item === "object" ? formEncode(item as Record<string, unknown>, `${key}[${i}]`) : `${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`));
    else if (typeof v === "object") out.push(formEncode(v as Record<string, unknown>, key));
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out.filter(Boolean).join("&");
}

export async function stripe<T = any>(env: Env, method: "GET" | "POST", path: string, params: Record<string, unknown> = {}): Promise<T> {
  if (!env.STRIPE_SECRET_KEY) throw new Error("Stripe is not configured.");
  const body = formEncode(params);
  const url = `https://api.stripe.com/v1/${path}${method === "GET" && body ? `?${body}` : ""}`;
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded" },
    body: method === "POST" ? body : undefined,
  });
  const data = (await res.json()) as any;
  if (!res.ok) throw new Error(`Stripe ${path}: ${data?.error?.message ?? res.status}`);
  return data as T;
}

/** Verifies the Stripe-Signature header (t=..., v1=...) over the raw body. Rejects events older than 5 minutes. */
export async function verifyStripeSignature(rawBody: string, header: string | null, secret: string, now = Date.now()): Promise<boolean> {
  if (!header) return false;
  const parts = header.split(",").map((p) => p.split("=") as [string, string]);
  const t = parts.find(([k]) => k === "t")?.[1];
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!t || !sigs.length) return false;
  if (Math.abs(now / 1000 - Number(t)) > 300) return false;
  const expected = await hmacHex(secret, `${t}.${rawBody}`);
  return sigs.some((s) => safeEqual(s, expected));
}

/** Our plan and status from a Stripe subscription object. */
export function subscriptionState(sub: any): { plan: "free" | "pro"; subscription_status: "active" | "past_due" | "canceled" | "none"; current_period_end: string | null; billing_interval: string | null } {
  const s = sub?.status as string;
  const status = s === "active" || s === "trialing" ? "active" : s === "past_due" || s === "unpaid" ? "past_due" : s === "canceled" || s === "incomplete_expired" ? "canceled" : "none";
  const item = sub?.items?.data?.[0];
  const end = sub?.current_period_end ?? item?.current_period_end ?? null; // moved onto items in newer API versions
  return {
    plan: status === "active" ? "pro" : "free",
    subscription_status: status,
    current_period_end: end ? new Date(end * 1000).toISOString() : null,
    billing_interval: item?.price?.recurring?.interval ?? null,
  };
}
