# Dog Trainer Directory

Matches US dog owners with professional trainers by the dog's problem. **Build Plan v0.1 (`Tab 1.md`) is the source of truth.** The Product Spec fills in detail the plan leaves out.

This repository holds the whole directory: metro, problem, format and cost pages, guides, profiles, the intake with the AI search option, the matching engine and ops panel, the claim flow and trainer portal, outcome reviews and monthly check-ins, Pro billing, multi-metro support, and pipeline steps 1–8 with scheduled jobs and backups. PostHog and the Meta Pixel are left out on purpose.

## Layout

| Folder | What | Runs on |
| --- | --- | --- |
| `site/` | Astro static site. Owner pages: home, `/match`, metro hubs, metro × problem and metro × format pages, metro and national cost pages, guides and credential explainers, profiles. App pages: `/portal` (trainers), `/claim`, `/review`, `/trainer-request`, `/checkin-done`, `/ops` | Cloudflare Pages |
| `functions/` | `/api/intake`, `/api/intake-start`, `/api/parse-intake` (AI search), `/api/claim`, `/api/checkin`, `/api/review`, `/api/trainer-request`, `/api/billing/{checkout,portal,webhook}`, `/api/ops/*` (matching engine, queues, moderation, stats) | Cloudflare Pages Functions |
| `pipeline/` | Steps 1–8: import and dedupe, classify, crawl, extract (LLM), accept, publish, refresh; `jobs/` sends check-ins, review requests and the daily ops report. See `pipeline/README.md` | GitHub Actions or an ops laptop |
| `supabase/` | `migrations/0001_init.sql`, `0002_portal_ops_billing_pipeline.sql`; `seed.sql` (FAKE staging data) | Supabase |
| `scripts/` | `make-sample.mjs` (sample data: Austin and Denver), `mock-supabase.mjs` (local test server) | Node |

## Feature switches

The plan ships in stages, so each later feature has an on/off switch (`site/src/lib/features.ts`). **All are off by default**, so a production build is the lean test metro. Turn a stage on by setting its variable to `true` in Cloudflare Pages (it applies to the build and the Functions), then rebuild. Set the same name as a GitHub repository variable to start that stage's scheduled emails.

| Variable | Turn on | What it adds |
| --- | --- | --- |
| `PUBLIC_FEATURE_TRAINER_TOOLS` | After the early read (29 Jan) | `/portal`, `/claim`, claim links on profiles, monthly check-in emails |
| `PUBLIC_FEATURE_AI_SEARCH` | From 1 Feb | "Ask about your dog" box and the 50/50 AI intake test |
| `PUBLIC_FEATURE_GROWTH_PAGES` | 5 metros (12 Mar) | Metro × format pages, cost pages, the national cost report, guides and credential explainers |
| `PUBLIC_FEATURE_REVIEWS` | Pro plan (26 Mar) | `/review`, review links on profiles and in the portal, outcome-review emails |
| `PUBLIC_FEATURE_PRO_PLAN` | Pro plan (26 Mar) | Featured strip, the portal's Plan section, Stripe checkout |
| `PUBLIC_FEATURE_ALL` | Local and staging only | Everything above |

A page whose feature is off isn't built (it returns 404), links to it are hidden, and its API endpoints answer 404. The ops panel (`/ops`) and the Stripe webhook are always on.

## Run it locally

```powershell
npm install
npm run dev            # http://localhost:4321, built from fake sample data
                       # add PUBLIC_FEATURE_ALL=true to .env in site/ to see every stage
npm test               # severity routing, intake validation, freshness and price rules
npm run test:pipeline  # Outscraper import and dedupe
npm run typecheck
npm run build
```

Without `SUPABASE_URL`, the site builds from `site/src/data/sample.json`. Every trainer in it is named `[Sample] …`, a red banner appears on every page, and every page is `noindex` with robots blocking all crawling. A build with `SITE_ENV=production` refuses to use sample data.

To test the intake end to end without Supabase, run `node scripts/mock-supabase.mjs`, then `npx wrangler pages dev site/dist --binding SUPABASE_URL=http://127.0.0.1:54399 --binding SUPABASE_SERVICE_ROLE_KEY=x`. Fill in `/match`; the row the function would insert appears in `.wrangler/mock-supabase.jsonl`.

## Set up the real services

1. **Supabase.** Create two projects, production and staging.
   - Run both migrations in order in each. Load `seed.sql` into **staging only**.
   - In production, insert each metro into `metros` with `launch_status` `test` or `live` (pages are built only for those), and load the US Census ZIP centroids into `zip_centroids`.
   - Auth: enable email magic links; set the site URL and add `/portal`, `/claim` and `/ops` as redirect URLs.
   - Ops access: after an ops person signs in once, run `insert into ops_users (user_id, name) select id, '<name>' from auth.users where email = '<their email>';`
   - Storage buckets `trainer-photos` (public) and `credential-proofs` (private) are created by migration 0002.
2. **Stripe.** Create one product, "Pro", with three recurring prices: $39 a month, $390 a year, and $29 a month (founding, first 50 per metro). Add a webhook to `https://<site>/api/billing/webhook` for `checkout.session.completed` and `customer.subscription.created/updated/deleted`. Turn on the customer portal.
3. **Cloudflare Pages.** Connect the repo and set:
   - root directory: repo root; build command: `npm run build`; output directory: `site/dist`
   - build variables: `PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_ANON_KEY`, `SITE_ENV=production`, `SITE_URL`
   - function secrets: everything under "Pages Functions" in `.env.example`

   Add a rate-limiting rule on `/api/*` (the AI search spends OpenAI credit), and create a deploy hook.
4. **GitHub secrets** for the workflows (`daily.yml`, `pipeline.yml`, `jobs.yml`, `backup.yml`): see the last section of `.env.example`, plus `CF_PAGES_DEPLOY_HOOK`. Running `daily.yml` by hand is the ops "publish now" button.
5. **Sentry** (free plan). Create one JavaScript project and set its DSN as `PUBLIC_SENTRY_DSN` in Cloudflare Pages. The browser gets Sentry's loader script, which downloads the SDK only when an error happens; the API functions report unexpected errors (500s) through `functions/_lib/sentry.ts` without the SDK. In the project's Client Keys > Configure, keep Performance Monitoring and Session Replay off. Reports never include query strings, request bodies, headers or IP addresses, and emails and phone numbers are masked.
6. **UptimeRobot** (free plan). Monitor the home page, `/austin-tx/dog-trainers` and `/match` every 5 minutes, with alerts to the team inbox.

## Pipeline

```powershell
cd pipeline
python import_places.py --queries zips.txt                          # query list to paste into Outscraper
python import_places.py --metro austin-tx exports\*.csv             # dry run: writes out\austin-tx-places.csv for review
python import_places.py --metro austin-tx exports\*.csv --push      # upsert into raw_places, linking duplicates
```

Steps 3–8 and the scheduled jobs are described in `pipeline/README.md`; `pipeline.yml` runs any step from the Actions tab.

Before editing as ops, set the method and the person once per Studio SQL session so the audit log records them: `select set_config('app.verify_method','call',false), set_config('app.who','ops:<name>',false);`

## Open decisions, with placeholders in code

All are in `site/src/lib/config.ts` unless noted. Each is marked `DECISION:`.

- **Brand name and domain:** `SITE_NAME` is the placeholder "Sniffout".
- **Test metro:** Austin, the plan's fallback.
- **The 2nd and 3rd problem pages:** puppies and separation anxiety (reactive dogs is first, as the plan says).
- **Method policy:** the database and intake store it; profiles show it as self-declared; there is no method filter until this is decided.
- **The advisor's name** on the About page; the **sales inbox** on the For trainers page.
- **Severity rules and safety wording** in `functions/_lib/severity.ts` are a **draft** for the behaviour advisor to review before 8 Jan.
- **Privacy policy and terms** are placeholder drafts and must be replaced with the US lawyer's text before the first real intake.

## Not built, or needs checking before launch

- **Left out by request:** PostHog funnel events and the Meta Pixel with the Conversions API. Without them, the gate can't measure cost per client won from ads; the ops Stats tab covers intakes, replies and clients won.
- **Never run against the real services:** the migrations, Supabase Auth, Stripe, Resend, OpenAI and R2. Everything was tested locally, against fakes.
- **Expert review:** the guides and credential explainers are drafts (`reviewed: false`, so `noindex`). Facts to confirm are listed in the build notes.
- **Pipeline errors** don't go to Sentry: GitHub emails on a failed workflow, and the daily ops report lists extraction failures.
