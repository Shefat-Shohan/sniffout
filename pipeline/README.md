# Pipeline

Python scripts that take a metro from raw Google Maps rows to verified, published trainer profiles
(Build Plan v0.1, "Data pipeline"), plus the scheduled email jobs. They write to Supabase through
PostgREST with the service-role key (`supabase_client.py`, standard library only).

Every script is a **dry run by default**: it reads from Supabase, writes review files to `out/`
(git-ignored) and prints a JSON summary. Add `--push` (steps that load data) or `--apply`
(steps that change profiles) to write. Every write run logs a row in `pipeline_runs`
(step, metro, stats, error); the daily report reads failures from there.

```
cd pipeline
python -m pip install --user -r requirements.txt   # requests + trafilatura (crawl, classify title check)
python -m unittest discover -s tests -v            # no network needed
```

## Environment

| Variable | Used by |
| --- | --- |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | everything |
| `OPENAI_API_KEY` | classify (LLM check), extract |
| `OPENAI_MODEL` | classify, extract. Default `gpt-5-mini` (in `llm.py`). **Check before a real run** that it is a current small, fast model that supports Structured Outputs and the Batch API, and its price. |
| `RESEND_API_KEY`, `MAIL_FROM`, `OPS_EMAIL`, `SITE_URL`, `POSTAL_ADDRESS` | jobs/ |
| `CHECKIN_SECRET` | jobs/checkins.py (same secret as the site's `/api/checkin` function) |
| `SUPABASE_DB_URL`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | `.github/workflows/backup.yml` only |

Keys live only in GitHub secrets (and a local, git-ignored `.env` you export yourself); never in code.

## Steps

| # | Step | Dry run | Write |
| --- | --- | --- | --- |
| 1–2 | Import + dedupe Outscraper CSVs | `python import_places.py --metro austin-tx exports/*.csv` | `... --push` |
| 3 | Classify | `python classify.py --metro austin-tx` | `... --push` |
| 4 | Crawl websites | `python crawl.py --metro austin-tx` | `... --push` |
| 5 | Extract (Batch API) | `python extract.py --metro austin-tx` | `... --push`, then `python extract.py --metro austin-tx --collect BATCH_ID --push` |
| 5 | Extract (direct calls) | `python extract.py --metro austin-tx --sync --limit 5` | `... --sync --push` |
| 6 | Accept / spot-check | `python accept.py --metro austin-tx [--auto]` | `... --apply`, `... --auto --apply` |
| 7 | Publish | `python publish.py --metro austin-tx` | `... --apply` |
| 8 | Refresh queue | `python refresh.py --metro austin-tx [--recrawl]` | `... --recrawl --push` |

**3. classify.py** — classifies canonical rows (`duplicate_of is null`) not classified yet (`--all`
for every row). Rules first on name, Google category and subtypes: training categories/names are kept;
pet stores, groomers, vets, boarding kennels, daycares etc. are dropped unless a category or the name
says they train. Franchise and big-box brands are tagged from one list (`FRANCHISES` in classify.py);
store and daycare brands are kept only when the listing shows training. Rows the rules can't decide go
to an OpenAI check on name, category and the website's `<title>`; without a key (or with `--no-llm`)
they become `unsure`. Writes `classification`, `class_reason`, `is_franchise`, `franchise_tag`,
`classified_at`; review file `out/<metro>-classify.csv`.

**4. crawl.py** — for `classification = 'training'` places with a website and no `crawled_at`
(`--recrawl` for all): the homepage plus up to 10 same-site links whose URL or link text suggests
services, pricing, board-and-train, FAQ or team/about pages. Respects robots.txt, identifies as
`DirectoryBot/0.1 (+https://example.com/bot)` (change the URL to the real bot page once the domain
exists), waits 1.5 s between requests to a host, 15 s timeouts, skips non-HTML and pages over 3 MB.
Text comes from trafilatura. Stores `crawled_pages` and sets `raw_places.crawled_at` (the start of
that crawl; step 5 reads only pages fetched since then). The dry run still fetches the sites.

**5. extract.py** — first creates a **draft trainer** for every canonical training place without one
(`publish_status 'draft'`, slug from name + city made unique, website, phone, Google place ID and URL,
`base_point` from lat/lng, `base_area` = the city from the address for ops to refine, franchise tag)
and links `raw_places.trainer_id` and its pages. Then, for crawled places not yet extracted
(`--reextract` for all), sends the page text, **with email addresses and phone numbers stripped**,
to OpenAI with a strict JSON schema: formats, specialties (problem codes from the `problems` table),
declared approach and tools, credentials with tier (A/B/C/related per the spec), prices
(item, amount in cents, sessions, program weeks, all-in), board-and-train scorecard items and years in
business, each with `evidence_quote`, `source_url` and `confidence`. A value is **dropped unless its
quote is found in the crawled text** (case, spacing and curly quotes aside). Kept values go to
`extractions` with status `pending`; re-extracting replaces pending rows ops hasn't sampled.
Batch mode (default, about half price) writes the JSONL to `out/`; `--push` uploads it and starts the
batch, and prints the `--collect` command to run once it completes (within 24 h). `--drafts-only --push`
creates the draft trainers without calling OpenAI.

**6. accept.py** — see "Quality bar" below. `--apply` copies extractions with status `accepted` into
the profile tables: formats, specialties (with evidence quote and confidence), methods, credentials
(`unverified`), prices (`verified_at` null), scorecard items (`self_reported`), years in business — all
with source `extracted`. It never overwrites: rows from ops or the trainer win, prices and credentials
already present are skipped, so re-running is safe.

**7. publish.py** — publishes drafts that meet the bar (name, base area, ≥1 format, ≥1 specialty)
**and are verified**: `claim_status = 'claimed'`, or at least one `trainers.field_sources` entry or
child row (formats, specialties, prices, credentials, methods, availability) with source `ops`,
`trainer` or `registry`. `--apply` calls `rpc/ops_set_publish(tid, 'published', 'pipeline')`. The
summary also reports page thresholds over published trainers: hub 20+, metro × problem 8+ per problem,
metro × format 5+ per format, cost page 10+ trainers with a verified price.

**8. refresh.py** — writes `out/<metro>-refresh-<date>.csv` for ops: published trainers with a price
verified more than 6 months ago (`price_recheck`), and websites crawled more than 90 days ago
(`recrawl`). `--recrawl --push` re-crawls those sites and clears `extracted_at` so the next
`extract.py` run picks them up. Monthly availability check-ins are `jobs/checkins.py`.

## Quality bar (spot checks)

Plan: *ops spot-checks 10% of extracted fields in each metro; extracted values go live without a
human check only once accuracy reaches 95%.*

- `extractions.spot_checked = true` means **selected for the spot-check sample**. `accept.py --auto
  --apply` tops the sample up at random so it covers 10% of the metro's extractions (rounded up).
- Ops checks each sampled row against its quote and page, sets `spot_check_ok` (true/false) and
  `status` (accepted/rejected), and `reviewed_by`/`reviewed_at`.
- **Accuracy** for a metro = sampled rows with `spot_check_ok = true` ÷ sampled rows with
  `spot_check_ok` filled in. It counts only after at least 30 checked rows (`MIN_CHECKED`).
- With accuracy ≥ 95%, `--auto --apply` also accepts the remaining pending rows outside the sample
  with confidence ≥ 0.7 (`reviewed_by = 'pipeline:auto'`) and applies them. Below the bar it only
  marks the sample; everything else waits for ops.
- Ops may accept or reject any row by hand at any time; `accept.py --apply` then applies it.

Auto-accepted values still have `verified_at` null and source `extracted`, so they never make a
profile "verified" for publishing; a profile needs an ops, trainer or registry fact, or a claim.

## Order for a new metro

1. Insert the metro into `metros` (slug, name, state, centre, radius).
2. `import_places.py --push` with the Outscraper exports (steps 1–2).
3. `classify.py` → review `out/<metro>-classify.csv` → `--push`. Ops resolves `unsure` rows in Studio
   (set `classification` to `training` or `exclude`).
4. `crawl.py --push`.
5. `extract.py --push` (starts the batch) → next day `extract.py --collect BATCH_ID --push`.
6. `accept.py --auto --apply` to mark the 10% sample. **Ops**: check the sample (as above), and work
   the `verification_queue` view: email first, then call in US hours to confirm prices, openings and
   formats; check credentials in public registries (CCPDT, IAABC, KPA, APDT); fill `base_area`; record
   what they confirmed with source `ops` and a `verified_at` date. Then `accept.py --apply` (or
   `--auto --apply` once accuracy ≥ 95%).
7. `publish.py` → review → `--apply`. Check the page thresholds before turning on metro pages.
8. Ongoing: `refresh.py` monthly; email jobs run on schedule.

The same steps run from GitHub: Actions → **Pipeline** → Run workflow (metro, step, batch id, dry run).

## Scheduled jobs (`jobs/`, `.github/workflows/jobs.yml`)

All are dry runs without `--send`. Each email has a plain-text and an HTML part and ends with
`POSTAL_ADDRESS`; marketing-type emails (check-ins) also carry an unsubscribe line (mailto `OPS_EMAIL`,
subject "unsubscribe") and a `List-Unsubscribe` header (CAN-SPAM).

- `jobs/checkins.py` — monthly, 1st at 14:00 UTC: every published trainer with an email gets three
  one-tap links, `{SITE_URL}/api/checkin?t=<token>&s=accepting|waitlist|full`, where
  `token = f"{trainer_id}.{yyyymm}.{hmac_sha256_hex(CHECKIN_SECRET, f'{trainer_id}.{yyyymm}')}"`
  (`jobs/tokens.py`). At most 90 per run (Resend free tier: 100/day); who was emailed is kept in
  `pipeline_runs.stats.sent_ids`, so re-running the next day continues without duplicates.
  Unsubscribes: ops sets `trainers.field_sources.email_opt_out = {"source": "ops", "verified_at": "<date>"}`.
- `jobs/review_requests.py` — daily 13:00 UTC: `review_invites` of kind `match`, due, unsent and unused
  → email with `{SITE_URL}/review?t=<token>`, then `sent_at` is set.
- `jobs/daily_report.py` — daily 13:00 UTC to `OPS_EMAIL`: rows pulled in the last 24 h, pipeline runs
  with errors, published trainers with openings older than 45 days, new intakes, intakes older than
  1 business day without `replied_at`, open trainer requests, pending claims.

`backup.yml` dumps the database nightly to R2 (`db/` prefix) and deletes dumps older than 30 days.
`SUPABASE_DB_URL` must be the session-pooler connection string (GitHub runners have no IPv6).
