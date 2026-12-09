// Transactional email through Resend. Every email carries the postal address (CAN-SPAM, build plan rule 2).
import type { Env } from "./env.ts";

export interface Email {
  to: string | string[];
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
}

export const esc = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function emailConfigured(env: Env): boolean {
  return !!(env.RESEND_API_KEY && env.MAIL_FROM);
}

export async function sendEmail(env: Env, email: Email): Promise<void> {
  if (!emailConfigured(env)) {
    console.log(`[email not configured] would send "${email.subject}" to ${email.to}`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: Array.isArray(email.to) ? email.to : [email.to],
      subject: email.subject,
      text: email.text,
      html: email.html,
      ...(email.replyTo ? { reply_to: email.replyTo } : {}),
    }),
  });
  if (!res.ok) throw new Error(`Resend: ${res.status} ${await res.text()}`);
}

/** Wraps body HTML in a plain layout with the footer every email needs. */
export function layout(env: Env, bodyHtml: string, bodyText: string, opts: { marketing?: boolean } = {}) {
  const address = env.POSTAL_ADDRESS || "[postal address]";
  const unsub = opts.marketing && env.OPS_EMAIL ? `To stop these emails, reply with "unsubscribe" or write to ${env.OPS_EMAIL}.` : "";
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:600px;margin:0 auto;color:#1f2a2e;line-height:1.5">
${bodyHtml}
<hr style="border:0;border-top:1px solid #e6e0d6;margin:28px 0 12px">
<p style="font-size:12px;color:#55636a">${esc(address)}${unsub ? `<br>${esc(unsub)}` : ""}</p>
</div>`;
  const text = `${bodyText}\n\n--\n${address}${unsub ? `\n${unsub}` : ""}\n`;
  return { html, text };
}

// ---------------------------------------------------------------- templates

export interface MatchForEmail {
  business_name: string;
  slug: string;
  reason_text: string;
  phone: string | null;
  website: string | null;
  price: string | null;
  openings: string | null;
}

export function ownerMatchesEmail(env: Env, site: string, opts: { name: string | null; matches: MatchForEmail[]; notices: string[]; note?: string | null }) {
  const hi = opts.name ? `Hi ${opts.name},` : "Hi,";
  const intro = opts.matches.length
    ? `Here ${opts.matches.length === 1 ? "is the trainer" : `are the ${opts.matches.length} trainers`} we picked for your dog. Each one has your answers and may get in touch; you can also contact them directly. You pay the trainer, never us.`
    : "We searched by hand and couldn't find a trainer who is a good fit right now.";
  const items = opts.matches.map((m, i) => ({
    html: `<div style="border:1px solid #e6e0d6;border-radius:10px;padding:14px 16px;margin:12px 0">
<strong>${i + 1}. <a href="${site}/trainers/${esc(m.slug)}" style="color:#2f6f5e">${esc(m.business_name)}</a></strong><br>
<span style="color:#55636a">${esc(m.reason_text)}</span><br>
${m.price ? `${esc(m.price)}<br>` : ""}${m.openings ? `${esc(m.openings)}<br>` : ""}
${m.phone ? `Phone: ${esc(m.phone)}<br>` : ""}${m.website ? `<a href="${esc(m.website)}">${esc(m.website)}</a>` : ""}
</div>`,
    text: `${i + 1}. ${m.business_name}\n   ${m.reason_text}\n${m.price ? `   ${m.price}\n` : ""}${m.openings ? `   ${m.openings}\n` : ""}${m.phone ? `   Phone: ${m.phone}\n` : ""}${m.website ? `   ${m.website}\n` : ""}   ${site}/trainers/${m.slug}`,
  }));
  const notes = opts.notices.map((n) => ({ html: `<p style="background:#fff4e0;padding:10px 12px;border-radius:8px">${esc(n)}</p>`, text: `Note: ${n}` }));
  const opsNote = opts.note ? { html: `<p>${esc(opts.note)}</p>`, text: opts.note } : null;
  const body = layout(
    env,
    `<p>${esc(hi)}</p><p>${esc(intro)}</p>${opsNote?.html ?? ""}${items.map((x) => x.html).join("")}${notes.map((x) => x.html).join("")}
<p>Questions? Just reply to this email.</p>`,
    `${hi}\n\n${intro}\n\n${opsNote ? opsNote.text + "\n\n" : ""}${items.map((x) => x.text).join("\n\n")}\n\n${notes.map((x) => x.text).join("\n")}\n\nQuestions? Just reply to this email.`,
  );
  return { subject: opts.matches.length ? "Your dog trainer matches" : "About your trainer request", ...body };
}

export function trainerLeadEmail(env: Env, site: string, opts: { business_name: string; owner: { name: string | null; email: string; phone: string | null }; summary: [string, string][] }) {
  const rows = opts.summary.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#55636a">${esc(k)}</td><td style="padding:4px 0">${esc(v)}</td></tr>`).join("");
  const body = layout(
    env,
    `<p>Hi ${esc(opts.business_name)},</p>
<p>A dog owner was matched with you. They agreed to share their answers with you. Please reply to them within 48 hours, even if you're full.</p>
<p><strong>${esc(opts.owner.name ?? "Owner")}</strong><br>${esc(opts.owner.email)}${opts.owner.phone ? `<br>${esc(opts.owner.phone)}` : ""}</p>
<table style="border-collapse:collapse;font-size:14px">${rows}</table>
<p>When you've replied, mark it in your <a href="${site}/portal" style="color:#2f6f5e">trainer portal</a> so owners see your response time.</p>`,
    `Hi ${opts.business_name},\n\nA dog owner was matched with you. They agreed to share their answers with you. Please reply to them within 48 hours, even if you're full.\n\n${opts.owner.name ?? "Owner"}\n${opts.owner.email}${opts.owner.phone ? `\n${opts.owner.phone}` : ""}\n\n${opts.summary.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\nWhen you've replied, mark it in your trainer portal: ${site}/portal`,
  );
  return { subject: `New client request: ${opts.summary.find(([k]) => k === "Wants help with")?.[1] ?? "dog training"}`, ...body };
}

export function simpleEmail(env: Env, subject: string, paragraphs: string[], opts: { marketing?: boolean } = {}) {
  const body = layout(env, paragraphs.map((p) => `<p>${esc(p)}</p>`).join(""), paragraphs.join("\n\n"), opts);
  return { subject, ...body };
}
