// POST /api/trainer-request { slug?, kind: correction|removal, name, email, message }
// Trainers can correct or remove their profile at any time; handled within 2 business days.
import type { Env } from "../_lib/env.ts";
import { db, eq, insert } from "../_lib/db.ts";
import { HttpError, handleError, json, readJson } from "../_lib/http.ts";
import { sendEmail, simpleEmail } from "../_lib/email.ts";

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const b = await readJson(request);
    if (typeof b.website === "string" && b.website) return json({ ok: true }); // honeypot
    const kind = b.kind === "removal" ? "removal" : b.kind === "correction" ? "correction" : null;
    const email = typeof b.email === "string" ? b.email.trim().toLowerCase().slice(0, 200) : "";
    const message = typeof b.message === "string" ? b.message.trim().slice(0, 4000) : "";
    if (!kind) throw new HttpError(400, "Choose correction or removal.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Enter a valid email address.");
    if (!message) throw new HttpError(400, "Tell us what to change.");
    let trainerId: string | null = null;
    const slug = typeof b.slug === "string" ? b.slug : "";
    if (slug) {
      const [t] = await db<any[]>(env, `trainers?slug=${eq(slug)}&select=id`);
      trainerId = t?.id ?? null;
    }
    const name = typeof b.name === "string" ? b.name.trim().slice(0, 120) || null : null;
    await insert(env, "trainer_requests", { trainer_id: trainerId, kind, name, email, message }, "id");
    if (env.OPS_EMAIL) {
      await sendEmail(env, {
        to: env.OPS_EMAIL,
        replyTo: email,
        ...simpleEmail(env, `Profile ${kind} request${slug ? `: ${slug}` : ""}`, [`From ${name ?? ""} <${email}>`, message, "Handle within 2 business days in the ops panel."]),
      });
    }
    return json({ ok: true });
  } catch (e) {
    return handleError(e);
  }
};
