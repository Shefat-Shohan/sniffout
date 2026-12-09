// POST /api/claim  { slug, method: "email" | "website_code" | "phone", verify?: true, contact? }
// Claim a profile by the email on file, a code placed on the trainer's website, or a phone call from ops.
import { requireFeature } from "../_lib/features.ts";
import type { Env } from "../_lib/env.ts";
import { getUser } from "../_lib/auth.ts";
import { db, eq, insert } from "../_lib/db.ts";
import { HttpError, handleError, json, readJson } from "../_lib/http.ts";
import { approveClaim, newClaimCode, pageHasCode } from "../_lib/claims.ts";
import { sendEmail, simpleEmail } from "../_lib/email.ts";

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    requireFeature(env, "TRAINER_TOOLS");
    const user = await getUser(request, env);
    const b = await readJson(request);
    const slug = typeof b.slug === "string" ? b.slug : "";
    const [t] = await db<any[]>(env, `trainers?slug=${eq(slug)}&select=id,business_name,email,website,claim_status,publish_status`);
    if (!t || t.publish_status === "removed") throw new HttpError(404, "We couldn't find that profile.");
    if (t.claim_status === "claimed") {
      const acct = await db<any[]>(env, `trainer_accounts?trainer_id=${eq(t.id)}&select=user_id`);
      if (acct[0]?.user_id === user.id) return json({ ok: true, status: "approved" });
      throw new HttpError(409, "This profile has already been claimed. Email us if that's wrong.");
    }

    if (b.method === "email") {
      if (!t.email || t.email.toLowerCase() !== user.email) {
        throw new HttpError(403, "You're signed in with a different email from the one on this profile. Use the website code, or ask us to call you.");
      }
      await approveClaim(env, t.id, user.id, null, "claim:email");
      return json({ ok: true, status: "approved" });
    }

    if (b.method === "website_code") {
      if (!t.website) throw new HttpError(400, "This profile has no website on file. Ask us to call you instead.");
      let [req] = await db<any[]>(env, `claim_requests?trainer_id=${eq(t.id)}&user_id=${eq(user.id)}&method=eq.website_code&status=eq.pending&select=id,code`);
      if (!req) [req] = await insert(env, "claim_requests", { trainer_id: t.id, user_id: user.id, method: "website_code", code: newClaimCode() }, "id,code");
      if (b.verify !== true) return json({ ok: true, status: "pending", code: req.code, website: t.website });
      let html = "";
      try {
        const res = await fetch(t.website, { headers: { "user-agent": "DirectoryBot/0.1 (claim check)" }, redirect: "follow", signal: AbortSignal.timeout(8000) });
        html = (await res.text()).slice(0, 2_000_000);
      } catch {
        throw new HttpError(502, "We couldn't load your website. Try again in a minute.");
      }
      if (!pageHasCode(html, req.code)) {
        return json({ ok: false, status: "pending", code: req.code, error: "We couldn't find the code on your homepage yet. It can take a few minutes after you publish." });
      }
      await approveClaim(env, t.id, user.id, req.id, "claim:website_code");
      return json({ ok: true, status: "approved" });
    }

    if (b.method === "phone") {
      const contact = typeof b.contact === "string" ? b.contact.trim().slice(0, 40) : "";
      if (!contact) throw new HttpError(400, "Tell us the best number to call.");
      await insert(env, "claim_requests", { trainer_id: t.id, user_id: user.id, method: "phone", contact }, "id");
      if (env.OPS_EMAIL) {
        await sendEmail(env, { to: env.OPS_EMAIL, ...simpleEmail(env, `Claim by phone: ${t.business_name}`, [`${user.email} asked to claim ${t.business_name}. Call ${contact} and approve it in the ops panel.`]) });
      }
      return json({ ok: true, status: "pending" });
    }
    throw new HttpError(400, "Choose how to verify.");
  } catch (e) {
    return handleError(e);
  }
};
