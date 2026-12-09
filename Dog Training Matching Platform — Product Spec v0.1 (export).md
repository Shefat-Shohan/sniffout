# Dog Training Matching Platform — Product Spec v0.1

Dec 9, 2026 · @Ahmed Zobayer

## Summary

We build a US site that matches dog owners with dedicated professional trainers, starting from the dog's problem rather than a list. It shows training-only reviews, verified all-in prices and availability, and charges trainers a flat fee with no commission.

The opening is real. Rover launched training nationally on 5 Mar 2026 and claims 3,500 trainers, but reports only 5,000+ sessions in the past 12 months (roughly 1.4 per trainer). The two largest directories get almost no Google traffic: Ubersuggest estimates about 232 visits a month for Dog Trainer Match and close to zero for Barklopedia.

**What we do that neither does**

1. Problem-first matching: a short intake returns three trainers suited to the dog's problem, with severity routing to behaviour specialists.
2. Training-only outcome reviews: what the problem was, how many sessions, how much it improved.
3. All-in prices and openings, verified by our ops team and refreshed monthly.
4. A board-and-train safety scorecard: overnight staff, visits, daily updates, refund terms.
5. No commission: trainers keep the client relationship and 100% of the fee.

**How it makes money:** free listings; a flat Pro plan of $29–49 a month; later, paid matches for board-and-train and behaviour cases; website and marketing services sold to listed trainers.

Traffic targets wait on a search-results check and metro search volumes (see Open decisions).

## What the Rover teardown shows

Rover's training is a sitter marketplace with a training tab: thin, part-time supply, borrowed trust signals and a fee model that taxes high-value programs. The evidence comes from a 50-trainer sample across Austin, Denver, Phoenix, Charlotte and Tampa, viewed 9 Dec 2026.

| Finding | Evidence | What it means for us |
| --- | --- | --- |
| Trust signals mostly come from sitting, not training | 2,764 reviews shown vs 272 tagged as training (about 10%); 9 of 50 star ratings contain no training ratings; repeat-client counts are all-services in 50 of 50 | Show training-only reviews and say so on every card |
| Supply is thin and part-time | 17–30 trainers per metro, results reaching 70+ miles out; 33 of 50 also sit or walk dogs; 21 of 50 have 2 years or less | List dedicated training businesses; search by true distance |
| Credentials are uneven | 13 of 50 rely only on a GoodPup credential; 9 of 50 hold CPDT-KA, CCPDT or CBCC-KA; accepted credentials include Reiki and first aid | Show credentials in plain tiers, verified against public registries |
| Discovery is weak | Skill filters re-rank rather than exclude; no price, distance, rating or availability filter; no sort | Real filters, plus problem-first matching |
| Prices are unclear | Cards show list price before the 11% owner fee (except Colorado); Austin's stated $55.5 average sits below all 20 listed prices ($75–$200) | All-in prices, verified and dated |
| High-value programs are rare | 3 of 50 sell board-and-train ($1,611–$3,000); the help centre says training is 1:1 only | Own board-and-train and behaviour cases |
| Owners carry refund risk | Bundles are prepaid; refunds after session one are at the trainer's discretion; the Guarantee terms exclude professional training costs | Show refund terms on every profile |

**Where Rover is strong**

- About 100 city pages at `rover.com/<city>--<state>--dog-training/`, backed by Rover's domain and brand. Its estimated 1.9M monthly US visits come mostly from breed and dog-park blog posts; none of its top 20 keywords are about training (Ubersuggest, 9 Dec 2026).
- Background checks (40 of 50 enhanced), in-app payments, a training safety line and 50 million bookings to date.
- 37 of 50 trainers sell bundles and 24 of 50 offer a free virtual consult.
- New product leadership since 4 Nov 2026, so expect improvements. Wag! has no training service, so Rover is the only big marketplace here.

**What Rover can fix fast vs. what is structural**

- **Fast for Rover** (don't build the business on these): filters and sorting, distance, training-only review counts, fee-inclusive prices, city averages.
- **Structural for Rover** (build on these): the 20% provider plus 11% owner fee is its core revenue; sitter-heavy supply follows from that fee; the reward-based-only stance is a brand position; its booking flow is built for 1:1 sessions, not consult-led programs.

Rover's training commission is not disclosed; the general provider fee is 20%. Reddit and trainer forums could not be checked, so trainer sentiment is still unknown.

## Positioning and target users

**Positioning:** for dogs with real problems, the right professional, real prices and no middleman fee. We serve owners whose problem is worth a professional's time, and the dedicated trainers who solve it.

| Who | What they need | What they spend | Why they come to us, not Rover |
| --- | --- | --- | --- |
| Owners of dogs with behaviour problems (reactivity, fear, separation distress, resource guarding, aggression) | The right level of expert, fast, with proof it works for this problem | $100–$200 a session, multi-session programs | Severity routing, training-only outcome reviews, credentials explained |
| New puppy owners | A solid foundation from a professional, near home | Packages and group courses | Real prices, true distance, clear methods |
| Board-and-train buyers | A safe program they can trust with their dog for 2–4 weeks | $1,500–$5,000 per program | Safety scorecard and refund terms; rare on Rover (3 of 50) |
| Independent training businesses (the paying side) | Qualified clients without a 20% cut | $29–49 a month flat | Keep the client and the full fee; leads matched to their specialties |
| Behaviour consultants and board-and-train programs | Serious cases and high-value clients | Pro plan, later paid matches | Severity routing sends them the cases they are trained for |

Rover's own request mix shows where volume is: leash manners 53% of requests, puppy training 47%, barking 41%, leash reactivity 24%. Puppy and manners bring traffic; behaviour and board-and-train bring revenue.

**We do not compete on:** $60–80 basic sessions from part-time sitters (Rover, PetSmart, Petco), payments and booking (not in the MVP), or group-class scheduling.

Whether to list balanced and e-collar trainers is an open decision (see Open decisions).

## Product principles

Eight rules settle design arguments; each answers a Rover gap.

1. **Problem first, list second.** The front door is "what's going on with your dog?", not a grid of faces.
2. **Training trust only.** Every rating, review count and repeat-client figure is about training. A Google rating is labelled as Google's.
3. **All-in, dated prices.** Show what the owner pays, with a "verified on" date.
4. **Real distance.** Results stay inside the radius the owner sets; no 70-mile surprises.
5. **The right level of help.** Severe cases go to behaviour professionals, never to a basic trainer.
6. **Trainers keep the client.** No commission; matched owners get direct contact details.
7. **Facts, not verdicts.** Methods and credentials are shown with plain definitions; we say what we verified and what we didn't.
8. **Fresh or hidden.** Availability older than 45 days is hidden; prices older than 12 months are flagged.

## MVP scope

The MVP is a matching and listing site for 5 metros, with no payments: owners request a free consult, trainers get the lead directly, and our ops team keeps the data true.

### Owner side

- **Intake quiz** (about 2 minutes) that returns 3 matched trainers with a one-line reason each, plus "see all".
- **Metro and problem pages** with filters: distance, problem, format (in-home, facility, virtual, board-and-train, group), method, credential tier, price range, accepting new clients.
- **Trainer profiles** with training-only reviews, all-in prices, openings, credentials and, where offered, the board-and-train scorecard.
- **"Request a free consult" form** that sends the owner's answers to the trainer by email and SMS and gives the owner the trainer's direct contact.
- **Outcome review requests** by email 30 and 90 days after a consult request.

### Trainer side

- **Claim a profile** by email, phone or a code placed on their website.
- **Edit the profile** and upload credential proof.
- **Lead inbox:** email alerts plus a simple dashboard; we track response time.
- **Monthly one-tap check-in** by SMS or email: accepting, waitlist or full.
- **Review link** to send past clients; reviews from clients who came through us are marked verified.
- **Pro plan billing** through Stripe on a US company.

### Ops and data

- **Seed:** scrape Google Maps per metro for "dog trainer", "dog training", "dog behaviorist" and "board and train"; dedupe; tag franchises and big-box stores.
- **Enrich:** crawl trainer websites; an LLM extracts specialties, formats, methods, credentials and prices, each with a confidence score.
- **Verify:** the ops team phones or emails to confirm prices, openings and board-and-train details, and checks credentials against public registries (CCPDT, IAABC, KPA, APDT).
- **Keep fresh:** monthly availability pings, price re-checks every 6 months, a takedown and correction process.
- **Admin panel** for the ops team: review queue, verification status, moderation.

**Not in the MVP:** payments and deposits, in-app booking, owner accounts and saved alerts, mobile app, calendar sync, group-class scheduling, markets outside the US.

## Problem-first intake

Ten questions, about 2 minutes, decide eligibility first and ranking second. Contact details come last, after the owner has seen that matches exist.

| # | Question | Answer options | Used for |
| --- | --- | --- | --- |
| 1 | What do you most want help with? (up to 3) | Puppy basics and potty training; leash pulling; barking; jumping and house manners; recall; reacting to dogs or people on leash; fear or anxiety; being left alone; guarding food or toys; puppy biting and mouthing; aggression toward people; aggression toward dogs; advanced, sport or tricks; service or therapy dog prep | Specialty match; severity |
| 2 | Has your dog bitten a person or another dog? | No; yes, skin not broken; yes, skin broken; yes, deep or repeated bites; not sure | Severity routing |
| 3 | Who lives with or often visits the dog? | Children; older or vulnerable adults; other dogs; cats or other pets; none of these | Severity routing |
| 4 | When did the problem start? | Always been this way; built up over time; suddenly, in the last few weeks | Sudden change triggers a vet-check note |
| 5 | Dog's age, breed and weight | Age band; breed (optional); under 25 lb, 25–60 lb, over 60 lb | Puppy routing; trainer size limits |
| 6 | How would you like training? | In my home; at the trainer's place; online; board-and-train; group class; no preference | Hard filter on format |
| 7 | Training methods | Reward-based only; open to any method; not sure (opens a plain explainer) | Filter; depends on the method decision |
| 8 | Budget | Per session: under $100, $100–150, over $150. Board-and-train: under $2,000, $2,000–3,500, over $3,500 | Ranking |
| 9 | Where are you? | ZIP code; how far you'll travel or let a trainer come: 10, 20 or 30 miles | Hard filter on distance |
| 10 | How soon? | Within a week; within a month; flexible | Ranking by openings |

**Matching logic.** Hard filters remove anyone outside the distance, format or severity level. The rest are ranked on specialty fit, training reviews for this problem, budget fit, current openings and response time. A paid "Featured" trainer can appear in matches only if eligible, and always carries the label.

## Severity routing

&#91;embedded content: severity routing · 2 checks, 3 levels\]

Level 3 cases never match a basic trainer, and board-and-train appears for them only from programs whose lead trainer holds a behaviour-consultant credential. These rules are a draft: a certified behaviour consultant or veterinary behaviourist should review them before launch. The site gives matching guidance, not a diagnosis, and tells owners to get medical care first if a person was hurt.

## Trainer profile data and credential tiers

Every field has a source and a verification status, so the site can always say what it checked.

| Field group | Fields | First source | How it gets verified |
| --- | --- | --- | --- |
| Business | Business and trainer names, website, phone, email, Instagram, years in business, training is the main job (yes/no), franchise or brand tag | Google Maps, website | Trainer claims the profile |
| Reach | Base area (exact address hidden for home businesses), service radius, ZIP codes served | Website | Trainer confirms |
| Formats | In-home, own facility, virtual, group class, board-and-train | Website (LLM extraction) | Trainer confirms |
| Specialties | The 14 intake problems plus service dog, sport and scent work | Website (LLM extraction) | Trainer confirms; Level 2 needs reviews or a Tier A credential |
| Methods | Self-declared approach; tools used (flat collar, harness, head halter, slip lead, prong, e-collar), each with a plain definition | Trainer declaration | Shown as self-declared |
| Credentials | Type, issuer, ID, year, tier, status (verified, submitted, unverified), verified date | Website, trainer upload | Ops checks public registries (CCPDT, IAABC, KPA, APDT) |
| Prices | All-in private session, packages (sessions and total), group course, board-and-train by length, consult fee, travel fee, verified date | Website | Ops call or email; re-checked every 6 months |
| Availability | Accepting, waitlist or full; next opening; last check-in date | Trainer | Monthly one-tap check-in; hidden after 45 days |
| Trust | Training-only outcome reviews, Google rating and count (labelled, linked), liability insurance (self-declared), measured response time | Our reviews, Google | Review moderation |

**Credential tiers** describe the credential, never the person, in words owners understand.

| Tier | What owners see | Examples |
| --- | --- | --- |
| A | Certified by exam or practical assessment, with ongoing education | CPDT-KA, CPDT-KSA, CBCC-KA, IAABC CDBC, KPA CTP, Academy for Dog Trainers CTC, CAAB, veterinary behaviourist (DACVB) |
| B | Completed a dog-training school or course | Animal Behavior College, CATCH, Penn Foster, Victoria Stilwell Academy, Animal Behavior Institute |
| C | Trained by a company to teach its classes | GoodPup, PetSmart, Petco, Zoom Room, franchise programs |
| Related | Useful skills, not a training credential | Pet first aid and CPR, veterinary technician, Fear Free, AKC CGC Evaluator |

The tier list is a draft for an advisor to review; borderline programs are placed by their assessment method.

## Trust layer

Four features carry the trust Rover borrows from pet sitting: outcome reviews, all-in prices, live openings and a board-and-train scorecard.

### Outcome reviews (training only)

The review form asks:

1. Which problem did you work on? (the intake list)
2. Format and number of sessions.
3. How is it now? Much better, somewhat better, no change, worse.
4. Would you hire this trainer again? Yes or no.
5. Value for money, 1–5, and a written comment.

Profiles show results per problem, for example "Leash reactivity: 23 owners, 78% much better". Each review is marked verified (came through our match), invited (sent by the trainer) or unverified.

### All-in prices and openings

- Every price is what the owner pays, including travel fees, with a "verified on" date and its source (website, phone, trainer).
- Openings show as accepting, waitlist or full, with the date of the last check-in; anything older than 45 days is hidden.

### Board-and-train safety scorecard

Shown on every board-and-train profile; each item reads self-reported until ops verifies it by call or document.

| Item | What it tells the owner |
| --- | --- |
| Where dogs sleep (trainer's home, kennel run, crate in facility) | The dog's living conditions |
| Overnight staff on site | Someone is there if something goes wrong |
| Most dogs per trainer at one time | How much attention each dog gets |
| Owner visits allowed, and when | Openness of the program |
| Daily video or photo updates | Ongoing proof of care |
| Tools used during the program | Matches the owner's method preference |
| Named emergency vet and written plan | Readiness for injury or illness |
| Liability insurance (care, custody and control) | Cover if the dog is hurt |
| Written contract with refund terms | What happens if it doesn't work out |
| Transfer sessions after pick-up | Help keeping results at home |

## Business model and pricing

Trainers pay a flat monthly fee and keep everything their clients pay; owners pay nothing. Against Rover's published general fees (20% from the provider, 11% from the owner), the gap is widest on high-value programs.

| Example | Owner pays on Rover | Trainer keeps on Rover | Owner pays with us | Trainer keeps with us |
| --- | --- | --- | --- | --- |
| $100 session | $111 | $80 | $100 | $100, less the flat plan |
| $3,000 board-and-train | $3,330 | $2,400 | $3,000 | $3,000, less the flat plan |

Rover does not publish a training-specific commission, so these use its general fees.

| Plan | Price | What's included |
| --- | --- | --- |
| Free | $0 | Claimed profile, appears in search, receives up to 2 matched leads a month |
| Pro | $39/month or $390/year; $29/month for the first 50 trainers per metro | Labelled placement on metro and problem pages, full profile (photos, packages, scorecard), review invitations, lead dashboard and analytics |
| Paid matches (phase 3) | To test, per qualified board-and-train or behaviour match | Only cases that pass severity routing and budget fit |
| Website and marketing (agency) | Separate pricing | Trainer website, Google profile, review management |

Competitor anchors: Dog Trainer Match $29/month, Barklopedia $19–39/month, DogTrainerLocator $50/month.

**Two rules protect match quality:** matches are chosen only on fit (once a free trainer has had 2 leads in a month, the next best eligible trainer gets the lead), and paid placement never overrides eligibility and always carries a "Featured" label.

**Illustrative revenue (assumptions, not data):** 100 metros × 30 trainers = 3,000 listings. At 5% on Pro at $39, that is about $5,900 a month; at 10%, about $11,700, before paid matches and agency work.

## SEO and content plan

We win the specific searches Rover's \~100 city pages don't target (problem × city, format × city and cost), and leave "dog training \[city\]" for later. Each page type publishes only above a listing threshold, to stay clear of Google's rules on thin, mass-produced pages.

| Page type | URL pattern | Example search | Publish when |
| --- | --- | --- | --- |
| Metro × problem | /austin-tx/reactive-dog-trainers | reactive dog trainer austin | 8+ eligible trainers |
| Metro × format | /austin-tx/board-and-train | board and train austin | 5+ programs |
| Metro cost | /austin-tx/dog-training-cost | dog training cost austin | Verified prices from 10+ trainers |
| Metro hub | /austin-tx/dog-trainers | dog trainers austin | 20+ trainers |
| Trainer profile | /trainers/\[slug\] | trainer or business name | Claimed or ops-verified |
| Problem guide | /guides/leash-reactivity | how to fix leash reactivity | Reviewed by a credentialed trainer |
| Credential explainer | /credentials/cpdt-ka | what is CPDT-KA | Always |

**What competitors' search data shows** (Ubersuggest estimates, US, 9 Dec 2026)

| Site | Listings | Est. Google visits a month | Best-ranking page | City pages' positions |
| --- | --- | --- | --- | --- |
| Dog Trainer Match | 3,500+ in 98 cities | \~232 | Cost blog post, #4–5 for "cost dog training" | 30–57 |
| Barklopedia | 5,330 in 2,943 cities | \~0 | None on page 1 | 74–94 |
| Rover (whole site) | About 100 training city pages | \~1.9M | Breed and dog-park blog posts | Not yet checked |

- Scraped listings spread over thousands of thin city pages earn almost nothing, so we launch fewer, richer pages.
- Cost searches are the easiest way in: difficulty 10–33 out of 100, and a generic blog post already ranks #4.
- Demand is real (rough, grouped volumes): "dogs trainers" 165K a month, "dog trainer" 40.5K, "therapy dog trainers" 6.6K, "dog trainers for anxious dogs" 3.6K, Chicago trainer searches about 2.4K each.
- Clicks cost $3–10 ("dog trainer" $8.57, "portland puppy classes" $9.72), a sign of lead value.
- Organic search is a 6–12-month build; the first owners come from Meta ads, trainer outreach and owner communities.

**Links and citations**

- A yearly "What dog training costs in America" report built from verified prices, pitched to local news and pet media.
- A "Featured on" badge trainers place on their own sites.
- A board-and-train safety checklist owners can download and share.
- Structured data on every page (business, prices, reviews) so search engines and AI assistants can read and cite it.

A search-results check and metro search volumes will set which 5 metros launch first and which keywords each page targets.

## Launch plan and success metrics

&#91;embedded content: launch roadmap · 4 phases, 3 gates\]

Phase 0 now runs Meta ads ($500–1,000) for 5 weeks: cheaper clicks than Google's $3–10 but lower intent, so the test judges cost per client won. The build plan holds the current dates and gates. Gate thresholds are proposals to confirm after Phase 0. From Phase 1, track weekly: intake completion, matches that become consult requests, trainer replies within 48 hours, outcome reviews collected, claim rate, Pro conversion and churn, and organic visits by page type.

## Risks and mitigations

The two biggest risks are that trainers won't pay and that Rover copies the easy fixes; Phase 0 tests the first, and building on structural edges answers the second.

| Risk | Mitigation | Early warning sign |
| --- | --- | --- |
| Trainers won't pay (competitors' paid tiers look early-stage) | Gate 1 needs 5+ paid pilots; send matches free before asking; agency services as a second revenue line | Fewer than 5 pilots after 100 outreach messages |
| Rover adds filters and training-only reviews | Build on what Rover can't change easily: no commission, pro-focused supply, severity routing, verified prices, the scorecard | Rover ships new training filters or review tags |
| Harm in a board-and-train program or a misrouted aggression case | Expert-reviewed routing; scorecard items marked self-reported until verified; no safety promises; US legal review of terms; business liability cover | Any incident or complaint |
| Method labels cause backlash or errors | Trainers self-declare; neutral definitions; fast correction process | Complaints from either training camp |
| Prices and openings go stale | Monthly one-tap check-ins, auto-hide after 45 days, 6-monthly price re-checks | Check-in reply rate under 50% |
| Google treats pages as thin | Publish thresholds; unique prices and outcomes on every page; Barklopedia's \~2 trainers per city page earn \~0 visits | Pages not indexed after 4–6 weeks |
| Rover and older sites own head terms | Long-tail problem, format and cost pages first | Head-term rankings stay off page 1, as expected |
| Data and content rights | Show Google ratings only through Google's official API with attribution, or link out; use association directories only to verify, never to copy; legal review of scraping | A takedown request |
| Running US operations from Bangladesh | US company and phone numbers; email and SMS first; phone verification in US hours | Low trainer reply rates to outreach |
| AI answers reduce clicks | Structured data so AI can cite our prices and outcomes; owner email capture | Impressions rise while clicks fall |

The liability, data-rights and terms items need advice from a US lawyer before launch; this spec is not legal advice.

## Open decisions and missing data

Seven decisions and five data gaps stand between this spec and Phase 0; the method policy and the search-results check matter most.

### Decisions for Ahmed

- [ ] **Method policy.** Reward-based only (like Rover; trusted by vets and force-free trainers; smaller supply) or all methods with clear labels (more supply; serves owners Rover turns away; risk of backlash).
- [ ] **Brand name and domain.**
- [ ] **Phase 0 metro and the 5 launch metros**, after the Ahrefs data.
- [ ] **Virtual-only trainers:** list them or not.
- [ ] **Paid advisor:** a certified behaviour consultant or veterinary behaviourist to review routing rules and credential tiers.
- [ ] **US company, bank and Stripe setup.**
- [ ] **US legal review** of terms, liability and data use.

### Data still missing

- [ ] SEO tool: traffic and keywords for `rover.com/training/` and Rover's city training pages.
- [ ] SEO tool: traffic for DogTrainerLocator and Barklen (Dog Trainer Match and Barklopedia checked: \~232 and \~0 a month).
- [ ] SEO tool: search volumes for problem × city, format × city and cost keywords in candidate metros, plus the top 10 results for "dog trainer chicago" and "board and train austin".
- [ ] Rover's training-specific commission, and trainer sentiment from Reddit and Facebook groups (not reachable in the teardown).
- [ ] 20 trainer interviews: where clients come from, what they pay per lead, whether and why they use Rover.

### Sources

From the Rover teardown and the directory research, both viewed 9 Dec 2026: [Rover training search](https://www.rover.com/training/search/), [Rover: become a trainer](https://www.rover.com/become-a-trainer/), [Rover training launch release](https://www.rover.com/blog/press-release/rover-launches-dog-training/), [Rover service fees](https://support.rover.com/hc/en-us/articles/205385304-What-are-the-service-fees), [Rover Guarantee terms](https://www.rover.com/terms/guarantee/), [Dog Trainer Match for trainers](https://dogtrainermatch.com/for-trainers), [Barklopedia featured plans](https://www.barklopedia.com/for-trainers/featured/), [DogTrainerLocator](https://www.dogtrainerlocator.com), [Barklen industry report](https://barklen.com/dog-training-industry-report).
