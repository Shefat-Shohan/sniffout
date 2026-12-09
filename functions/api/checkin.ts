// GET /api/checkin?t=<token>&s=accepting|waitlist|full  - the monthly one-tap check-in link.
import type { Env } from "../_lib/env.ts";
import { db } from "../_lib/db.ts";
import { verifyCheckinToken } from "../_lib/tokens.ts";
import { captureLater } from "../_lib/sentry.ts";

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url);
  const status = url.searchParams.get("s") ?? "";
  const back = (result: string) => Response.redirect(new URL(`/checkin-done?r=${result}&s=${encodeURIComponent(status)}`, url).href, 303);
  if (!env.CHECKIN_SECRET || !["accepting", "waitlist", "full"].includes(status)) return back("invalid");
  const trainerId = await verifyCheckinToken(url.searchParams.get("t") ?? "", env.CHECKIN_SECRET);
  if (!trainerId) return back("expired");
  try {
    await db(env, "availability?on_conflict=trainer_id", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: JSON.stringify({ trainer_id: trainerId, status, checked_in_at: new Date().toISOString(), source: "trainer" }),
    });
    return back("ok");
  } catch (e) {
    return captureLater(back("error"), e);
  }
};
