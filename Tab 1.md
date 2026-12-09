# Dog Trainer Directory — Build Plan v0.1

Dec 9, 2026 · @Ahmed Zobayer

## Summary

We ship a lean test metro on Jan 8, 2027, take an early read on Jan 29, 2027, decide at the gate review on Feb 12, 2027 whether trainers pay and owners hire, reach 5 metros by Mar 12, 2027 and switch on the Pro plan by Mar 26, 2027. This plan builds what the Doc describes; before the gate it builds only what the test needs.

| Milestone | Date | Done when |
| --- | --- | --- |
| Test metro live | 8 Jan 2027 | 30 verified trainers (15–20 in the pilot, focused on reactive dogs); one metro page, 3 problem pages, the intake form; matching by hand |
| Early read | 29 Jan 2027 | 2+ pilots paid and 60%+ of matched trainers replying; if met, trainer tools start |
| Gate review | 12 Feb 2027 | 5+ paid pilots (either pilot type); clients won at a cost our pricing covers; 70%+ of matched trainers reply within 48 hours |
| 5 metros live | 12 Mar 2027 | Pipeline automated; claim flow and trainer portal live; about 300 trainers listed |
| Pro plan live | 26 Mar 2027 | Stripe billing, outcome reviews, first cost report |

The build runs through the US holidays (24 Dec–1 Jan) and Bangladesh's Victory Day (16 Dec), so plan for 30 verified trainers, not 60; outreach and Meta ads start on 5–8 Jan. January should also bring demand from owners of holiday puppies.

The order of work, with owners, dates and a status for every step, is in Step-by-step build.

## What we're building

A US website that matches dog owners with professional trainers by the dog's problem. It lists trainers with training-only reviews, verified all-in prices and current openings, and charges trainers a flat fee instead of a commission.

- **The gap.** Rover's training section mixes pet-sitting reviews into trainer ratings, shows prices before its 11% owner fee and takes about 31% across both sides. The trainer directories are thin lists without prices, and Google sends them almost no traffic.
- **Owners** (behaviour problems, new puppies, board-and-train buyers) answer 10 questions in about 2 minutes and get 3 matched trainers with reasons, real prices, openings, outcome reviews and, for board-and-train, a safety scorecard. Serious cases go only to behaviour professionals.
- **Trainers** (independent trainers, behaviour consultants, board-and-train programs) get leads matched to their specialties, keep the client and the full fee, list for free and can pay $39 a month for Pro.
- **Revenue:** the Pro plan first; later, paid matches for board-and-train and behaviour cases, and website and marketing services for listed trainers.
- **Not in scope:** booking and payments between owners and trainers, cheap basic sessions from pet sitters, group-class scheduling, markets outside the US.

## Goals

The goals that matter first are trainers paying and owners hiring by 12 Feb 2027; coverage and search goals follow only if both are met.

| Goal | Target | By |
| --- | --- | --- |
| Test metro live | 30 verified trainers; lean pages and intake live | 8 Jan 2027 |
| Early read | 2+ pilots paid; 60%+ of matched trainers reply | 29 Jan 2027 |
| Trainers pay | 5+ pilots paid, either $99 or pay-per-client | 12 Feb 2027 |
| Owners hire | Clients won, at a cost per client our pricing covers | 12 Feb 2027 |
| Trainers respond | 70%+ of matched trainers reply within 48 hours | 12 Feb 2027 |
| Coverage | 5 metros, about 300 trainers, 25%+ of them claimed | 12 Mar 2027 |
| Revenue | 50 paying trainers | 30 Apr 2027 |
| Search | Every publishable page indexed; the test-metro cost page on Google's first page (stretch) | 30 Apr 2027 |
| Year one | 100 metros; about $6,000–12,000 a month from Pro at 5–10% of 3,000 trainers (illustrative) | Dec 2027 |

## Unit economics and pricing test

A client won through us must cost less than a trainer will pay for one, so the test judges cost per client won, not cost per click. The figures below are starting assumptions, to be replaced with real numbers every Friday of the test.

| Step | Meta ads (assumed) | Google search ads (assumed) |
| --- | --- | --- |
| Cost per click | $1.20 | $6 |
| Clicks that fill in the intake | 6% | 15% |
| Cost per intake | $20 | $40 |
| Intakes that ask for a consult | 50% | 60% |
| Cost per consult request | $40 | $67 |
| Consults that become clients | 35% | 40% |
| Cost per client won | about $114 | about $167 |

Meta clicks cost far less, but they come from people scrolling rather than searching, so fewer become clients. Either way, at $39 a month a trainer who wins one client a month from us costs more in ads than they pay; paid ads only work if pricing follows value, or once organic search carries most of the traffic.

**The pricing test runs two pilots side by side:**

- **$99 for 3 months** (founding price), as before.
- **Pay only when you win a client:** about $60 per client for regular training and $150 for board-and-train, to be tested.
- **Free trainers get up to 2 leads a month;** matching stays on fit, so a capped trainer's lead goes to the next best eligible trainer.
- **At the gate**, pricing follows whichever pilot more trainers take and would renew, and must sit above the measured cost per client won.

## Architecture

&#91;embedded content: system architecture · 11 parts, one database\]

The pipeline and the ops panel write to one database, so a fact verified by ops reaches pages, matches and the trainer portal at once. Pages are built ahead of time as static files, rebuilt daily and on demand after ops changes, which keeps them fast, crawlable and nearly free to host. Only the intake, matching and trainer portal run code on request.

## Lowest-cost tech stack

The site runs almost entirely on free tiers: about $15–40 a month at launch (VoIP number, LLM calls, domain), rising to about $60–80 once traffic outgrows the free limits. Prices and limits are approximate and from memory; check them before relying on them.

| Layer | Choice | Free limit to watch | Cost at launch |
| --- | --- | --- | --- |
| Site framework | Astro: static pages, with small interactive parts for the intake and filters | — | $0 |
| Hosting | Cloudflare Pages | 500 builds a month; commercial use allowed | $0 |
| Server code (AI search, intake, matching, check-in links) | Cloudflare Workers, through Pages Functions | 100,000 requests a day | $0 |
| Database and file storage | Supabase free tier (Postgres, with PostGIS for distance) | 500 MB database, 1 GB files; pauses after 7 days without activity, which a daily job prevents | $0 |
| Trainer logins | Supabase Auth | 50,000 monthly active users | $0 |
| Ops admin | Supabase Studio's table editor at first, a simple custom panel later | — | $0 |
| Pipeline runs | Python scripts on scheduled GitHub Actions | 2,000 minutes a month on private repos | $0 |
| Google Maps data | Outscraper, pay as you go | Small free monthly allowance | \~$10–30 per metro, one-off |
| Website crawling | Python (requests and trafilatura) | — | $0 |
| Field extraction | A small OpenAI model on your key, through the Batch API (about half price) | — | \~$2–10 per metro |
| Distance | US Census ZIP centroids, distance worked out in the database | — | $0 |
| Transactional email | Resend free tier | 3,000 emails a month, 100 a day | $0 |
| Business inbox | Zoho Mail free plan, or Cloudflare Email Routing to Gmail | Up to 5 users on Zoho | $0 |
| Ops phone | Low-cost US VoIP number | — | \~$5–15 a month |
| Payments | Stripe on the US company; invoices until then | No monthly fee | 2.9% + 30¢ per charge |
| Analytics | Google Search Console, Cloudflare Web Analytics, PostHog free tier for funnel events, and the Meta Pixel with the Conversions API | — | $0 |
| Errors, uptime, backups | Sentry and UptimeRobot free plans; nightly database dump to Cloudflare R2 | R2: 10 GB free | $0 |
| Domain | Cloudflare Registrar, sold at cost | — | \~$10–15 a year |

**Generative search:** the OpenAI API on your key, using a small, fast model; roughly $1–3 per 1,000 searches from memory of current pricing, held under a monthly spend cap (see Generative search).

**Left out to save money:** SMS (email check-ins first), the Google Places API (link to each trainer's Google profile instead of showing ratings) and map tiles (lists with distances instead of a map).

**When to start paying:** Supabase Pro (about $25 a month) before 5 metros go live, for daily backups and no pausing; the Cloudflare Workers paid plan (about $5 a month) past 100,000 requests a day; Resend (about $20 a month) past 3,000 emails a month.

**Why not the obvious alternatives:** Vercel's free plan is for non-commercial use only. A single rented server is cheap too, but leaves security patches, uptime and backups to the team.

## Database tables

Every factual field stores its source and a verified date, so any page can say what was checked and when.

| Table | Key fields | Notes |
| --- | --- | --- |
| metros | name, state, centre point, radius in miles, launch status | Controls which pages exist |
| trainers | business name, slug, website, phone, email, Instagram, base point, service radius, years in business, training is main job, franchise tag, Google place ID, claim status, publish status | Exact address hidden for home businesses |
| trainer\_formats | trainer, format (in-home, facility, virtual, group, board-and-train) | Hard filter in matching |
| trainer\_specialties | trainer, problem code, source (extracted, trainer, ops), evidence quote | Feeds problem pages and Level 2 checks |
| methods | trainer, declared approach, tools used, declared date | Stored now; how it is shown waits on the method decision |
| credentials | trainer, type, issuer, ID, year, tier, status (verified, submitted, unverified), verified date, verified by | Checked against public registries |
| prices | trainer, item (session, package, group course, board-and-train length, consult, travel), amount, sessions, all-in flag, source, verified date | Cost pages read from here |
| availability | trainer, status (accepting, waitlist, full), next opening, check-in date | Hidden after 45 days |
| bt\_scorecards | trainer, the 10 scorecard items, each with a value and a status (self-reported, verified) | Board-and-train profiles only |
| intakes | answers, ZIP, location, severity level, traffic source, consent, created date | One row per owner request |
| matches | intake, trainer, rank, score, reason text, sent date, trainer reply date, consult happened | Measures response and conversion |
| reviews | trainer, intake (if any), problem, sessions, outcome, would rehire, value rating, text, verification, status | Training-only outcome reviews |
| trainer\_accounts | login, trainer, plan (free, Pro), Stripe customer ID | Claim and billing |
| verification\_log | record, field, old and new value, method (call, email, registry, website), who, when | Audit trail for every change |
| raw\_places, crawled\_pages | Outscraper rows; page URL, text, fetch date | Evidence for extracted fields |

## Data pipeline

Eight steps take a metro from raw Google Maps rows to verified, published profiles; software does the first five, ops does the checking. The steps are Python scripts on scheduled GitHub Actions, writing to Supabase; ops works the verification queue in Supabase Studio until the custom panel exists. Before the 12 Feb gate, only steps 1–2 run, as an Outscraper CSV import; ops fills in the rest by hand, and steps 3–8 are automated only after a go.

1. **Pull.** Outscraper queries per metro ("dog trainer", "dog training", "dog behaviorist", "board and train", "puppy classes") across the metro's ZIP codes, saved to raw\_places.
2. **Dedupe** by Google place ID, phone number and website domain.
3. **Classify.** Keep training businesses. Drop pet stores, groomers, vets and boarding-only kennels unless they train. Tag franchises and big-box stores. Rules first, then an LLM check on name, category and website title.
4. **Crawl** the homepage plus up to about 10 linked pages about services, pricing, board-and-train, FAQs and the team.
5. **Extract.** The LLM fills the profile schema (formats, specialties, methods, credentials, prices, scorecard items), quoting the sentence each value came from, with a confidence score.
6. **Verify.** Ops works a queue sorted by metro and completeness: email first, then a call in US hours, to confirm prices and openings; credentials checked in public registries.
7. **Publish.** A profile goes live with name, area, formats and one specialty. A page goes live once it meets the spec's thresholds.
8. **Refresh.** Monthly availability check-ins, price re-checks every 6 months, a re-crawl every quarter; every change is logged.

**Ops time (estimate):** about 10–15 minutes per trainer. The test metro (30–60 trainers) takes 5–15 hours; 5 metros (about 300 trainers) take 50–75 hours, roughly 2 weeks for one full-time person.

**Quality bar:** ops spot-checks 10% of extracted fields in each metro. Extracted values go live without a human check only once accuracy reaches 95%.

## Pages and templates

The lean test metro needs only the first six rows; everything else waits for the early read or the gate.

Every template follows the UI design guide: colours, type, illustration, motion, voice and components.

| Template | Purpose | Needed by |
| --- | --- | --- |
| Home with intake entry | Problem-first front door; the AI search box is added after the early read | Test metro |
| Intake flow and match results | 10 questions; matches chosen by hand and sent by email | Test metro |
| Metro page | All test-metro trainers, with filters | Test metro |
| Metro × problem | Reactive dogs first, then 2 more problems | Test metro (3 problems) |
| Trainer profile | Prices, openings, credentials | Test metro |
| For trainers, and About us | Both pilot offers; the team and the US advisor, by name | Test metro |
| Metro × format | e.g. board-and-train in Austin | 5 metros |
| Metro cost page | What training costs, from verified prices | 5 metros |
| Claim flow | Trainer takes over their profile | After the early read |
| Trainer dashboard | Edit profile, leads, check-ins, review link | After the early read |
| Problem guides and credential explainers | Content that earns searches and links | 5 metros |
| Ops admin | Supabase Studio first; a simple panel if it slows ops down | 5 metros |
| Pro checkout | Plan selection and Stripe billing | Pro plan |

## SEO plan

We go after specific, low-difficulty searches with data nobody else publishes (verified prices, openings, outcomes) and leave broad "dog trainer \[city\]" searches until the site has authority. Organic search is a 6–12-month build; the first owners come from Meta ads and outreach.

Today Dog Trainer Match gets about 232 Google visits a month, mostly from one cost article ranking #4–5, and Barklopedia's 2,943 thin city pages get close to none (Ubersuggest, 9 Dec 2026).

### Keyword clusters

| Cluster | Example searches | Page that targets it | Priority |
| --- | --- | --- | --- |
| Cost | dog training cost austin; board and train cost | Metro cost page; yearly national cost report | First: difficulty 10–33, and a generic article ranks #4 |
| Problem × city | reactive dog trainer austin; aggressive dog trainer austin | Metro × problem | First: directories sit at positions 30–80 |
| Format × city | board and train austin; in-home dog training austin | Metro × format | First: few dedicated pages exist |
| How-to and credentials | how to stop leash reactivity; what is CPDT-KA | Problem guides, credential explainers | Second: earn links and feed problem pages |
| Broad city searches | dog trainer austin; dog trainers near me | Metro hub | Third: the map pack, Yelp and Rover hold these |
| Trainer names | a business's own name | Trainer profile | Low: the trainer's own site wins |

### Page formulas

| Page | Title pattern | Unique content, computed from our data |
| --- | --- | --- |
| Metro × problem | Reactive Dog Trainers in Austin, TX: Prices and Reviews (2027) | Trainer count, price range, credential mix, top matches, outcome results for this problem |
| Metro cost | How Much Does Dog Training Cost in Austin? (2027 Prices) | Verified prices by type (private, package, group, board-and-train), median and range, last-verified date |
| Metro × format | Board-and-Train Programs in Austin, TX: Prices and Safety Checks | Program lengths and prices, scorecard comparison |
| Trainer profile | \[Business\], Dog Trainer in \[City\]: Prices and Reviews | The profile's own data; no two profiles share text |

No page goes live as a template with only the city name swapped: every page carries numbers no other page has.

### Technical requirements

- Pre-rendered HTML with a unique title, description and heading naming the metro and the problem.
- Pages below the spec's publish thresholds are marked noindex and left out of the sitemap.
- One URL per page: filter combinations are not indexed, and canonical tags point to the main version.
- A sitemap per metro, submitted in Search Console.
- Structured data: LocalBusiness on profiles with prices and our review rating, plus breadcrumbs.
- Internal links between metro hubs, problem, format and cost pages, and profiles.
- Fast, mobile-first pages with compressed images.
- A visible "verified on" date on every price and opening.

### Content and links, first 12 weeks

- 3 problem guides (leash reactivity, puppy foundations, board-and-train safety), each reviewed by the behaviour advisor.
- A cost page for each live metro, then a national report, "What dog training costs in America, 2027", built from verified prices.
- 5 credential explainers: CPDT-KA, CBCC-KA, IAABC CDBC, KPA CTP, veterinary behaviourist.
- Links: pitch the cost report to local news and pet media; answer journalists' requests for pet-care sources; give trainers a "Featured on" badge; partner with local shelters and rescues that refer adopters to trainers. No bought links.
- AI search: plain-sentence facts and structured data, so AI assistants can quote our prices and outcomes.

### Measurement

Every week, Search Console shows pages indexed, impressions, clicks and average position per keyword cluster. Every month, we check which pages produce consult requests. Targets sit in Goals.

## Matching engine v1

Matching is rules first, a weighted score second, and in the test metro a person checks every match before it is sent.

**Hard filters** (a trainer failing any one is out):

1. Severity level from the intake, applied as in the spec's routing rules.
2. Distance: within the trainer's service radius for in-home work, or the owner's travel limit for a facility.
3. Offers the chosen format.
4. Covers at least one of the chosen problems.
5. Matches the method filter, if the owner set one.
6. Not marked full, and the profile is published.

**Ranking score** (starting weights, tuned once real data arrives):

| Factor | Weight | Measured by |
| --- | --- | --- |
| Specialty fit | 35% | Share of the owner's problems covered, with evidence |
| Training reviews for these problems | 20% | Count and outcomes of reviews for the same problems |
| Budget fit | 15% | Price against the owner's budget band |
| Openings | 15% | Accepting beats waitlist; sooner next opening ranks higher |
| Response speed | 15% | Median reply time to past matches |

**Rules around the score**

- New trainers get neutral scores for reviews and response speed until they have history.
- No two matches from the same business.
- Each match carries a reason line built from its data, e.g. "Lists leash reactivity · CPDT-KA · $120 a session · 6 miles".
- Fewer than 3 eligible: show those, and offer a wider distance or online training. None eligible: ops searches by hand and replies within 1 business day.
- The Pro plan never changes the score; paid placement appears only on browse pages, labelled "Featured". Free trainers receive up to 2 leads a month; after that, the lead goes to the next best eligible trainer, so owners still get a good match.
- In the test metro, ops records why they changed any match; those notes tune the weights.

## Generative search (own OpenAI API)

Owners describe their dog in their own words. Our server sends that text to OpenAI on your key, the model picks and orders components from our own registry, and code fills them with verified data: the model arranges and explains, but never supplies facts.

**How a search works**

1. The owner types: "My 2-year-old rescue lunges at dogs on walks, budget around $150, we're in 78704."
2. A Cloudflare Worker removes names, emails and phone numbers, then calls OpenAI with Structured Outputs, so the reply must match our schema of intake fields and components.
3. Code, not the model, applies severity routing and hard filters, then fetches trainers, prices and openings from Supabase.
4. The model writes only short text within set limits: the answer line, reason lines, and which pre-written explainer to show.
5. The browser streams the layout and renders our own components (React islands inside Astro).
6. If OpenAI errors or takes longer than about 4 seconds, the standard 10-question intake takes over.

**Component registry** (the only blocks the model can use)

| Component | Shows | Filled by |
| --- | --- | --- |
| AnswerHeader | What we understood, in one line of up to 140 characters | Model text |
| ClarifyQuestion | One follow-up with tap options, e.g. bite history when it's missing | Model picks from our question bank |
| MatchCards | 3 trainers, each with a reason line of up to 90 characters | Database facts; the model words the reasons from them |
| SafetyNotice | Level 3 routing and see-your-vet notes | Code; fixed text approved by the advisor |
| CostContext | Local price range for this problem and format | Database |
| FilterChips | The filters that matter for this query | Model picks from a fixed list |
| Explainer | What training for this problem usually involves | Pre-written guide snippets, chosen by the model |
| CompareTable | 2–3 trainers side by side, when asked | Database |
| WidenSearch | Ways to widen the search when matches are few | Code |

**Guardrails**

- Every trainer, price, credential and outcome on screen comes from the database; trainer IDs the model returns are checked and unknown ones dropped.
- Code decides severity; the model's flag can raise the level but never lower it. Safety text is fixed.
- The owner's text is treated as data, never as instructions; any reply that fails the schema is discarded.
- No names, emails or phone numbers go to OpenAI; prompts and replies are kept for 30 days at most; check OpenAI's API data-use settings before launch.
- Cost control: a small, fast model tier, cached repeat queries, a per-visitor rate limit on Cloudflare and a monthly spend cap in the OpenAI dashboard. From memory of current pricing, expect roughly $1–3 per 1,000 searches.

**Rollout**

- **After the early read (from 1 Feb), v0:** a free-text box that fills in the intake, tested 50/50 against the plain intake.
- **After the Pro launch (late March), decide on v1:** full generated layouts from the registry, built only if v0 beat the plain intake on completion and consult requests.
- **Later, where it helps:** an "Is this trainer right for my dog?" box on profiles, answered only from that profile's data; a portal helper that drafts a trainer's profile from their own words for them to approve.

**SEO:** generated results are not indexed. The static metro, problem, format and cost pages stay the search-engine surface, each with an "Ask about your dog" box at the top.

## Engineering basics

One repository, two environments and free monitoring keep a two-developer team safe from day one.

| Area | How we do it |
| --- | --- |
| Repository | One private GitHub repo with three folders: the site, the Workers functions, the pipeline scripts |
| Environments | Production plus staging: a second free Supabase project, and a Cloudflare preview for every pull request |
| Deploys | Merging to main deploys the site; a daily scheduled rebuild, plus a "publish now" button for ops after edits |
| Secrets | Keys live only in GitHub and Cloudflare secret settings, never in code |
| Access control | Supabase row-level security: trainers edit only their own profile; owners' contact details are visible only to their matched trainers and ops |
| Backups | Nightly database dump to Cloudflare R2, kept 30 days; a restore is tested once a month |
| Monitoring | PostHog for funnel events, Sentry for errors, UptimeRobot for uptime, and a daily pipeline report to the team inbox (rows pulled, extraction failures, stale openings) |
| Performance | Static pages, images served through Cloudflare, little JavaScript on content pages; check page speed before each metro launch |

## Privacy, legal and data rules

Six rules keep the site on the right side of US privacy, email and review law, and of other sites' terms; a US lawyer confirms them before launch.

1. **Owner consent.** The intake asks permission to share the owner's answers with up to 3 matched trainers; a privacy policy (naming PostHog and the Meta Pixel) and terms of use, reviewed by a US lawyer, are live before the first intake.
2. **Email.** Every marketing email, including cold outreach to trainers, carries an unsubscribe link and a postal address, as US anti-spam law (CAN-SPAM) requires. Cold outreach goes out from a separate domain, so match emails keep good deliverability.
3. **SMS, later.** Texts go only to people who opted in, after the carrier registration (A2P 10DLC) is approved.
4. **Reviews.** Reviews are never written, bought or filtered to flatter; incentives are disclosed. US rules on fake reviews (FTC) apply to us and to trainers.
5. **Other sites' data.** Crawl politely and respect robots.txt; never copy association directories, only use them to verify; show Google ratings only through Google's official API, otherwise link to the trainer's Google profile.
6. **Trainer requests.** A trainer can correct or remove their profile at any time, handled within 2 business days.

## Timeline

&#91;embedded content: build timeline · 3 workstreams, 4 milestones · dates set in this plan\]

Building runs through the US holidays; outreach and ads wait until 5–8 Jan, when trainers answer again. A weak early read on 29 Jan holds back the trainer tools; a failed gate on 12 Feb means the 5-metro work never starts and the team reworks pricing or the model.

## Team and roles

Two developers, one ops person (two from mid-February), a part-time growth person and Ahmed run the build; three outside specialists cover the expert and legal checks.

| Role | Who | Time | Owns |
| --- | --- | --- | --- |
| Product owner | Ahmed | 10–15 hours a week | Decisions, trainer sales calls, gate review, hiring the advisor |
| Lead developer | Dev 1 | Full time | Stack, site, intake, matching, trainer portal, billing |
| Data developer | Dev 2 | Full time until 5 metros, then part time | Scraping, crawling, extraction, admin panel, refresh jobs |
| Ops | 1 person, 2 from mid-February | Full time, partly in US hours | Verification, matching by hand, check-ins, moderation |
| Growth | A part-time growth person (US-based if possible), with Ahmed | Part time | Outreach, interviews, Meta ads, cost-report pitching |
| Behaviour advisor | A US certified behaviour consultant, paid | 5–10 hours in total | Routing rules, credential tiers, problem guides; named on the About page as the US face |
| Content writer | Freelance or in-house | Part time from February | Problem guides and cost-page text, reviewed by the advisor |
| US lawyer | One-off engagement | A few hours | Terms of use, liability, data use |

Phone work follows US business hours: 9am in Central and Mountain time metros (Austin, Denver, Phoenix) is about 9–10pm in Dhaka, so the calling shift runs roughly 9pm to 3am. Email outreach and verification can run in Dhaka daytime.

## Budget for the first 3 months

Cash costs come to roughly $2,700–6,900 over the first three and a half months, before salaries (including the part-time growth person). All figures are estimates to firm up with quotes.

| Item | Approx. cost | When |
| --- | --- | --- |
| Tools and hosting (3.5 months at $15–40) | $50–140 | From week 1 |
| Google Maps data (Outscraper), 5 metros | $50–150 | December and February |
| Meta ads demand test (Facebook and Instagram) | $500–1,000 | 8 Jan–12 Feb |
| Google search ads comparison (optional) | $150 | 15 Jan–12 Feb |
| US company formation (e.g. Stripe Atlas) | About $500, plus yearly state fees | December |
| US VoIP number for ops (SMS added later) | $15–45 | December |
| Behaviour advisor, 5–10 hours | $400–1,500 | December–February |
| US lawyer review | $500–1,500 | Before 8 Jan |
| Business liability insurance | About $300–700 a year (get quotes) | Before 8 Jan |
| Illustrator, 15–20 drawings | $400–1,200 | January–February |

Founding pilots ($99 each, 5 or more) offset part of the ad spend from January.

## Decisions before week 1 and schedule risks

Six decisions are needed by 14 Dec; the method policy and the test metro block the most work.

- [ ] **Method policy.** The database stores both; outreach wording and filters depend on the choice.
- [ ] **Test metro.** Chosen after the Google top-10 check; Austin or Denver if the check isn't done in time.
- [ ] **Brand name and domain.**
- [ ] **Stack sign-off** by the lead developer, including the OpenAI account, its monthly spend cap and data settings.
- [ ] **Start forming the US company**, which Stripe needs.
- [ ] **Hire the behaviour advisor** before routing goes live on 8 Jan.

| Risk | Effect | Response |
| --- | --- | --- |
| US and Bangladesh holidays | Fewer verified trainers by 8 Jan | Verify by email from 14 Dec, call on 4–7 Jan, launch with 30 trainers |
| Meta clicks are cheap but low-intent | Many intakes, few clients won | Judge by cost per client won; compare with the optional Google search ads |
| Pilot trainers get too few leads | They don't renew, and the test wrongly reads as "trainers won't pay" | Pilot only 15–20 trainers; aim ads at reactive dogs so leads concentrate |
| Matched trainers ignore leads from an unknown site | Low reply rates | Ops phones or texts each trainer before sending the lead |
| US company or Stripe takes longer | Pilot payments are delayed | Invoice through Payoneer until Stripe is ready |
| A developer falls behind | Trainer tools slip | Build the claim flow before the dashboard; Pro checkout can follow 5 metros |
| The gate fails on 12 Feb | No scale-up | As planned: rework pricing or the model before spending more |
