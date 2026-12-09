// Pro plan billing (Stripe on the US company).
//   POST /api/billing/checkout { interval: "month" | "year" }  -> { url } Stripe Checkout
//   POST /api/billing/portal                                   -> { url } Stripe billing portal (cancel, card, invoices)
//   POST /api/billing/webhook                                  Stripe events (signature checked, processed once)
import { requireFeature } from "../../_lib/features.ts";
import type { Env } from "../../_lib/env.ts";
import { getUser, trainerAccount } from "../../_lib/auth.ts";
import { db, eq, insert, update } from "../../_lib/db.ts";
import { HttpError, handleError, json, readJson, siteUrl } from "../../_lib/http.ts";
import { stripe, subscriptionState, verifyStripeSignature } from "../../_lib/stripe.ts";

const FOUNDING_LIMIT = 50; // $29 a month for the first 50 trainers per metro (spec, pricing)

export const onRequestPost: PagesFunction<Env, "action"> = async ({ request, env, params }) => {
  try {
    if (params.action === "webhook") return await webhook(request, env);
    requireFeature(env, "PRO_PLAN");
    if (!env.STRIPE_SECRET_KEY) throw new HttpError(503, "Billing isn't switched on yet. Email us to join the founding pilot.");
    const user = await getUser(request, env);
    const acct = await trainerAccount(env, user.id);
    if (!acct) throw new HttpError(403, "Claim your profile first.");
    const site = siteUrl(env, request);

    if (params.action === "portal") {
      if (!acct.stripe_customer_id) throw new HttpError(400, "You don't have a subscription yet.");
      const s = await stripe(env, "POST", "billing_portal/sessions", { customer: acct.stripe_customer_id, return_url: `${site}/portal#plan` });
      return json({ url: s.url });
    }

    if (params.action === "checkout") {
      if (acct.plan === "pro" && acct.subscription_status === "active") throw new HttpError(409, "You're already on Pro.");
      const b = await readJson(request);
      const yearly = b.interval === "year";
      let price = yearly ? env.STRIPE_PRICE_YEARLY : env.STRIPE_PRICE_MONTHLY;
      if (!yearly && env.STRIPE_PRICE_FOUNDING) {
        const [t] = await db<any[]>(env, `trainers?id=${eq(acct.trainer_id)}&select=metro_id`);
        const pros = await db<any[]>(env, `trainer_accounts?select=id,trainers!inner(metro_id)&trainers.metro_id=${eq(t.metro_id)}&plan=eq.pro`);
        if (pros.length < FOUNDING_LIMIT) price = env.STRIPE_PRICE_FOUNDING;
      }
      if (!price) throw new HttpError(503, "Billing isn't fully set up yet.");

      let customer = acct.stripe_customer_id;
      if (!customer) {
        const c = await stripe(env, "POST", "customers", { email: user.email, metadata: { trainer_account_id: acct.id, trainer_id: acct.trainer_id } });
        customer = c.id as string;
        await update(env, "trainer_accounts", `id=${eq(acct.id)}`, { stripe_customer_id: customer });
      }
      const session = await stripe(env, "POST", "checkout/sessions", {
        mode: "subscription",
        customer,
        client_reference_id: acct.id,
        line_items: [{ price, quantity: 1 }],
        subscription_data: { metadata: { trainer_account_id: acct.id } },
        success_url: `${site}/portal?billing=success#plan`,
        cancel_url: `${site}/portal?billing=cancel#plan`,
        allow_promotion_codes: true,
      });
      return json({ url: session.url });
    }
    throw new HttpError(404, "Unknown billing action.");
  } catch (e) {
    return handleError(e);
  }
};

async function webhook(request: Request, env: Env): Promise<Response> {
  const raw = await request.text();
  if (!env.STRIPE_WEBHOOK_SECRET || !(await verifyStripeSignature(raw, request.headers.get("stripe-signature"), env.STRIPE_WEBHOOK_SECRET))) {
    return json({ error: "Bad signature." }, 400);
  }
  const event = JSON.parse(raw);
  const seen = await db<any[]>(env, `stripe_events?id=${eq(event.id)}&select=id`);
  if (seen.length) return json({ ok: true, duplicate: true });

  const obj = event.data?.object ?? {};
  let sub: any = null;
  if (event.type === "checkout.session.completed" && obj.subscription) {
    sub = await stripe(env, "GET", `subscriptions/${obj.subscription}`);
  } else if (event.type?.startsWith("customer.subscription.")) {
    sub = obj;
  }
  if (sub) {
    const accountId = sub.metadata?.trainer_account_id ?? obj.client_reference_id;
    const filter = accountId ? `id=${eq(accountId)}` : `stripe_customer_id=${eq(sub.customer)}`;
    await update(env, "trainer_accounts", filter, { ...subscriptionState(sub), stripe_subscription_id: sub.id, stripe_customer_id: sub.customer });
  }
  await insert(env, "stripe_events", { id: event.id, type: event.type }, "id");
  return json({ ok: true });
}
