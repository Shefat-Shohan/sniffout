// Browser helpers shared by the trainer portal, the claim flow and the ops panel.
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";

const URL_ = import.meta.env.PUBLIC_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.PUBLIC_SUPABASE_ANON_KEY as string | undefined;

export const supabase: SupabaseClient | null = URL_ && KEY ? createClient(URL_, KEY, { auth: { persistSession: true, detectSessionInUrl: true } }) : null;

export const esc = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;
export const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T>(sel)];

export const money = (cents: number) => "$" + (cents / 100).toLocaleString("en-US", { maximumFractionDigits: cents % 100 ? 2 : 0 });
export const date = (iso: string | null | undefined) =>
  iso ? new Date(iso.length === 10 ? iso + "T12:00:00Z" : iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";

/** Calls one of our /api endpoints with the signed-in user's access token. */
export async function api<T = any>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
  const session = supabase ? (await supabase.auth.getSession()).data.session : null;
  const res = await fetch(path, {
    method,
    headers: { "content-type": "application/json", ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any).error || `Request failed (${res.status})`);
  return data as T;
}

export function toast(msg: string, kind: "ok" | "error" = "ok") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.setAttribute("role", "status");
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

/** Wraps an async action on a button: disables it while running and reports errors. */
export async function busy(btn: HTMLButtonElement | null, fn: () => Promise<unknown>, okMsg?: string) {
  if (btn) btn.disabled = true;
  try {
    await fn();
    if (okMsg) toast(okMsg);
  } catch (e) {
    toast((e as Error).message, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

/**
 * Renders a magic-link sign-in form into `root` and resolves with the session once signed in.
 * Supabase Auth sends the link; returning to this page completes sign-in.
 */
export async function requireSession(root: HTMLElement, intro: string) {
  if (!supabase) {
    root.innerHTML = `<p class="notice">Sign-in isn't set up on this build. Set PUBLIC_SUPABASE_URL and PUBLIC_SUPABASE_ANON_KEY.</p>`;
    return null;
  }
  const { data } = await supabase.auth.getSession();
  if (data.session) return data.session;
  root.innerHTML = `
    <form class="card signin" style="max-width:460px">
      <p>${esc(intro)}</p>
      <label class="field"><span>Email</span><input type="email" name="email" required autocomplete="email" /></label>
      <button class="btn" type="submit">Email me a sign-in link</button>
      <p class="small muted" style="margin-top:10px">No password needed. The link works once and expires after an hour.</p>
    </form>`;
  $("form", root).addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = ($("input", root) as HTMLInputElement).value.trim();
    const { error } = await supabase!.auth.signInWithOtp({ email, options: { emailRedirectTo: location.href } });
    root.innerHTML = error ? `<p class="notice danger">${esc(error.message)}</p>` : `<p class="notice info">Check <b>${esc(email)}</b> for your sign-in link.</p>`;
  });
  return new Promise<Session>((resolve) => {
    supabase!.auth.onAuthStateChange((_e, session) => {
      if (session) resolve(session);
    });
  });
}

export async function signOut() {
  await supabase?.auth.signOut();
  location.reload();
}
