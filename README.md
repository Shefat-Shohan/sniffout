# Dog Trainer Directory

Matches US dog owners with professional trainers by the dog's problem. **Build Plan v0.1 (`Tab 1.md`) is the source of truth.** The Product Spec fills in detail the plan leaves out.

This repository holds the lean test metro, due **8 Jan 2027**: one metro page, 3 problem pages, trainer profiles, the intake form, and matching done by hand.

## Layout

| Folder | What | Runs on |
| --- | --- | --- |
| `site/` | Astro static site: home, intake, metro hub, metro × problem pages, profiles, For trainers, About | Cloudflare Pages |
| `functions/` | `POST /api/intake`: validates, assigns the severity level, stores the intake | Cloudflare Pages Functions |
| `pipeline/` | Steps 1–2: Outscraper CSV import and dedupe (Python standard library only) | Ops laptop or GitHub Actions |
| `supabase/` | `migrations/0001_init.sql` (schema, row-level security, audit log); `seed.sql` (FAKE staging data) | Supabase |
| `scripts/` | `make-sample.mjs` (sample data generator), `mock-supabase.mjs` (local test server) | Node |

## Run it locally

```powershell
npm install
npm run dev            # http://localhost:4321, built from fake sample data
npm test               # severity routing, intake validation, freshness and price rules
npm run test:pipeline  # Outscraper import and dedupe
npm run typecheck
npm run build
```

Without `SUPABASE_URL`, the site builds from `site/src/data/sample.json`. Every trainer in it is named `[Sample] …`, a red banner appears on every page, and every page is `noindex` with robots blocking all crawling. A build with `SITE_ENV=production` refuses to use sample data.

To test the intake end to end without Supabase, run `node scripts/mock-supabase.mjs`, then `npx wrangler pages dev site/dist --binding SUPABASE_URL=http://127.0.0.1:54399 --binding SUPABASE_SERVICE_ROLE_KEY=x`. Fill in `/match`; the row the function would insert appears in `.wrangler/mock-supabase.jsonl`.

## Set up the real services

1. **Supabase.** Create two projects, production and staging. Run `supabase/migrations/0001_init.sql` in each. Load `seed.sql` into **staging only**. Insert the test metro into `metros` in production, and load the US Census ZIP centroids into `zip_centroids`.
2. **Cloudflare Pages.** Connect the repo and set:
   - root directory: repo root
   - build command: `npm run build`
   - output directory: `site/dist`
   - build variables: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SITE_ENV=production`, `SITE_URL`
   - function secrets: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, plus optionally `RESEND_API_KEY`, `OPS_EMAIL` and `MAIL_FROM` for ops alerts

   Add a rate-limiting rule on `/api/*`, and create a deploy hook.
3. **GitHub secrets** for `daily.yml`: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `CF_PAGES_DEPLOY_HOOK`. Running that workflow by hand is the ops "publish now" button.

## Pipeline (before the 12 Feb gate)

```powershell
cd pipeline
python import_places.py --queries zips.txt                          # query list to paste into Outscraper
python import_places.py --metro austin-tx exports\*.csv             # dry run: writes out\austin-tx-places.csv for review
python import_places.py --metro austin-tx exports\*.csv --push      # upsert into raw_places, linking duplicates
```

After that, ops builds and verifies the profiles by hand in Supabase Studio. Steps 3–8 (classify, crawl, extract with an LLM, the verification queue, publish, refresh) are automated only after a go at the gate.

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

## Not built yet, as the plan schedules

- **After the early read (29 Jan):** claim flow, trainer dashboard, and the AI search box.
- **For 5 metros:** metro × format and cost pages, the custom ops panel, and pipeline steps 3–8.
- **For the Pro plan:** Stripe checkout and outcome-review emails.
- **Needed before ads start on 5–8 Jan:** PostHog funnel events and the Meta Pixel with the Conversions API. Without them, the gate can't measure cost per client won. They need the account IDs.
- **Also still to add:** Sentry, UptimeRobot and the nightly backup to R2.
