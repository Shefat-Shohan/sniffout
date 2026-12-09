"""Pure-logic tests for pipeline steps 3-8 and the email jobs. No network: OpenAI, HTTP and
Supabase are not called (and requests/trafilatura need not be installed)."""

import hashlib
import hmac
import json
import random
import sys
import unittest
from datetime import date, datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import accept  # noqa: E402
import classify  # noqa: E402
import crawl  # noqa: E402
import extract  # noqa: E402
import llm  # noqa: E402
import publish  # noqa: E402
import refresh  # noqa: E402
from jobs import checkins, daily_report, mail, review_requests  # noqa: E402
from jobs.tokens import checkin_links, make_checkin_token  # noqa: E402


class ClassifyTests(unittest.TestCase):
    def c(self, name, category=None, categories=None):
        return classify.classify_rules(name, category, categories)[0]

    def test_trainer_by_category_and_name(self):
        self.assertEqual(self.c("Happy Paws", "Dog trainer"), "training")
        self.assertEqual(self.c("Austin K9 Academy", "Corporate office"), "training")
        self.assertEqual(self.c("Calm Canine Behavior", None), "training")

    def test_excludes_non_training_unless_they_train(self):
        self.assertEqual(self.c("Fluffy Cuts", "Pet groomer", "Pet groomer, Pet supply store"), "exclude")
        self.assertEqual(self.c("South Austin Animal Hospital", "Veterinarian"), "exclude")
        self.assertEqual(self.c("Lone Star Kennels", "Kennel", "Kennel, Pet boarding service"), "exclude")
        # Boarding kennel that also trains (subtype says so) is kept.
        self.assertEqual(self.c("Hill Country Kennels", "Kennel", "Kennel, Dog trainer"), "training")

    def test_mixed_and_unknown_go_to_llm(self):
        self.assertIsNone(self.c("Paws Grooming and Training", "Pet groomer"))
        self.assertIsNone(self.c("Good Dog Co", "Corporate office"))

    def test_franchises_tagged(self):
        self.assertEqual(classify.franchise_tag("Sit Means Sit Dog Training Austin"), ("Sit Means Sit", "training"))
        self.assertEqual(self.c("Zoom Room Dog Training", "Dog trainer"), "training")
        self.assertEqual(self.c("PetSmart", "Pet supply store"), "exclude")
        self.assertEqual(self.c("PetSmart Dog Training", "Pet supply store", "Pet supply store, Dog trainer"),
                         "training")
        self.assertEqual(self.c("Camp Bow Wow", "Dog day care center"), "exclude")
        self.assertEqual(classify.franchise_tag("Independent Dogs")[0], None)

    def test_all_franchises_in_one_constant(self):
        for brand in ("PetSmart", "Petco", "Zoom Room", "Sit Means Sit", "Bark Busters", "Dogtopia",
                      "Camp Bow Wow", "Off Leash K9", "Puppy Academy"):
            self.assertIn(brand, classify.FRANCHISES)

    def test_llm_mapping(self):
        self.assertEqual(classify.llm_to_class({"trains_dogs": "yes", "reason": "x"})[0], "training")
        self.assertEqual(classify.llm_to_class({"trains_dogs": "no", "reason": "x"})[0], "exclude")
        self.assertEqual(classify.llm_to_class({"trains_dogs": "unsure", "reason": "x"})[0], "unsure")

    def test_llm_called_only_for_undecided(self):
        class FakeClient:
            calls = 0

            def chat_json(self, messages, schema, name):
                FakeClient.calls += 1
                self.last = json.loads(messages[1]["content"])
                return {"trains_dogs": "yes", "reason": "offers lessons"}

        fake = FakeClient()
        cls, reason = classify.classify_llm(fake, {"name": "Good Dog Co", "category": "Store"}, "Good Dog Co | Lessons")
        self.assertEqual((cls, FakeClient.calls), ("training", 1))
        self.assertEqual(fake.last["website_title"], "Good Dog Co | Lessons")


class CrawlTests(unittest.TestCase):
    HTML = """<html><head><title> Happy Paws | Austin </title></head><body>
      <a href="/services">Our Services</a>
      <a href="https://www.happypaws.com/pricing/">Prices</a>
      <a href="/board-and-train#top">Board &amp; Train</a>
      <a href="/faq">FAQ</a>
      <a href="/meet-the-team">Meet the team</a>
      <a href="/blog/leash-tips">Leash tips</a>
      <a href="/brochure.pdf">Pricing PDF</a>
      <a href="https://facebook.com/happypaws">Facebook</a>
      <a href="mailto:hi@happypaws.com">Email</a>
      <a href="/">Home</a>
      <a href="/contact">Contact</a>
      <a href="/services?ref=nav">Services again</a>
    </body></html>"""

    def test_parse_and_select(self):
        title, links = crawl.parse_html(self.HTML)
        self.assertEqual(title, "Happy Paws | Austin")
        picked = crawl.select_links("https://happypaws.com/", links)
        self.assertIn("https://www.happypaws.com/pricing", picked)
        self.assertIn("https://happypaws.com/board-and-train", picked)
        self.assertIn("https://happypaws.com/faq", picked)
        self.assertIn("https://happypaws.com/meet-the-team", picked)
        self.assertIn("https://happypaws.com/services", picked)
        for bad in ("blog", ".pdf", "facebook", "mailto", "contact", "?ref"):
            self.assertFalse(any(bad in u for u in picked), bad)
        self.assertNotIn("https://happypaws.com", picked)

    def test_limit_and_order(self):
        links = [(f"/training-{i}", "") for i in range(20)] + [("/pricing", "Prices")]
        picked = crawl.select_links("https://x.com", links, limit=10)
        self.assertEqual(len(picked), 10)
        self.assertEqual(picked[0], "https://x.com/pricing")  # highest score first

    def test_fallback_text(self):
        self.assertEqual(crawl.fallback_text("<style>x{}</style><p>Hi &amp; bye</p>"), "Hi & bye")


class ExtractTests(unittest.TestCase):
    PAGE = ("Welcome to Happy Paws! Call us at (512) 555-0101 or email jane.doe@happypaws.com.\n"
            "We offer in-home private lessons across Austin.  Private sessions are $150 each, travel included.\n"
            "Our head trainer holds the CPDT-KA certification.\nWe’ve helped reactive dogs since 2015.")

    def test_strip_pii(self):
        s = extract.strip_pii(self.PAGE)
        self.assertNotIn("555-0101", s)
        self.assertNotIn("jane.doe@", s)
        self.assertIn("[phone]", s)
        self.assertIn("[email]", s)
        self.assertIn("$150", s)  # prices survive
        self.assertEqual(extract.strip_pii("+1 512.555.0101 and 5125550101"), "[phone] and [phone]")

    def test_quote_found(self):
        text = extract.strip_pii(self.PAGE)
        self.assertTrue(extract.quote_found("We offer in-home private lessons across Austin.", text))
        self.assertTrue(extract.quote_found("private sessions are $150 each,   travel included", text))
        self.assertTrue(extract.quote_found("We've helped reactive dogs since 2015.", text))  # curly vs straight
        self.assertTrue(extract.quote_found("Private sessions are $150 each ... travel included.", text))
        self.assertFalse(extract.quote_found("We specialise in aggressive dogs.", text))
        self.assertFalse(extract.quote_found("Austin", text))  # too short to be evidence

    def test_to_rows_drops_hallucinations_and_fixes_url(self):
        pages = extract.prepare_pages([{"url": "https://hp.com", "text": self.PAGE, "fetched_at": "2026-12-01"},
                                       {"url": "https://hp.com/faq", "text": "We do not board dogs.",
                                        "fetched_at": "2026-12-01T00:00:01"}])
        ev = lambda q, url="https://hp.com": {"evidence_quote": q, "source_url": url, "confidence": 0.9}  # noqa: E731
        result = {
            "formats": [{"format": "in_home", **ev("We offer in-home private lessons across Austin.")},
                        {"format": "board_and_train", **ev("We offer two-week board and train programs.")}],
            "specialties": [{"problem_code": "leash_reactivity",
                             **ev("We’ve helped reactive dogs since 2015.", "https://hp.com/faq")}],
            "approach": [], "tools": [],
            "credentials": [{"type": "CPDT-KA", "issuer": "CCPDT", "tier": "A",
                             **ev("Our head trainer holds the CPDT-KA certification.")}],
            "prices": [{"item": "session", "label": "Private session", "amount_cents": 15000, "sessions": None,
                        "program_weeks": None, "all_in": True,
                        **ev("Private sessions are $150 each, travel included.")},
                       {"item": "session", "label": None, "amount_cents": 0, "sessions": None,
                        "program_weeks": None, "all_in": False, **ev("Private sessions are $150 each, travel included.")}],
            "scorecard": [],
            "years_in_business": [{"years": 11, **ev("We’ve helped reactive dogs since 2015.")}],
        }
        rows, dropped = extract.to_rows(result, pages, "m")
        fields = sorted(r["field"] for r in rows)
        self.assertEqual(fields, ["credentials", "formats", "prices", "specialties", "years_in_business"])
        self.assertEqual(dropped, 2)  # invented board-and-train quote, zero price
        spec = next(r for r in rows if r["field"] == "specialties")
        self.assertEqual(spec["source_url"], "https://hp.com")  # moved to the page that has the quote
        self.assertEqual(spec["value"], {"problem_code": "leash_reactivity"})

    def test_prepare_pages_strips_pii_and_caps(self):
        pages = extract.prepare_pages([{"url": "u", "text": "x@y.com " + "a" * 50_000, "fetched_at": "1"}])
        self.assertNotIn("x@y.com", pages[0]["text"])
        self.assertLessEqual(len(pages[0]["text"]), extract.MAX_PAGE_CHARS)

    def test_schema_is_strict(self):
        schema = extract.build_schema()
        self.assertFalse(schema["additionalProperties"])
        self.assertEqual(set(schema["required"]), set(schema["properties"]))
        for prop in schema["properties"].values():
            item = prop["items"]
            self.assertFalse(item["additionalProperties"])
            self.assertEqual(set(item["required"]), set(item["properties"]))
        body = llm.chat_body([{"role": "user", "content": "x"}], schema, "trainer_profile", model="m")
        self.assertTrue(body["response_format"]["json_schema"]["strict"])

    def test_batch_line_and_parse(self):
        place = {"id": "rp1", "name": "HP", "pages": [{"url": "u", "text": "hello"}]}
        line = json.loads(extract.batch_lines([place], extract.build_schema())[0])
        self.assertEqual((line["custom_id"], line["url"]), ("rp1", "/v1/chat/completions"))
        resp = {"choices": [{"finish_reason": "stop", "message": {"content": "{\"a\": 1}"}}]}
        self.assertEqual(llm.parse_chat_response(resp), {"a": 1})
        with self.assertRaises(ValueError):
            llm.parse_chat_response({"choices": [{"message": {"refusal": "no", "content": None}}]})

    def test_slugs(self):
        taken = {"happy-paws-austin"}
        self.assertEqual(extract.slugify("Café & Canine's K9!"), "cafe-and-canines-k9")
        self.assertEqual(extract.make_slug("Happy Paws", "Austin", taken), "happy-paws-austin-2")
        self.assertEqual(extract.make_slug("Happy Paws", "Austin", taken), "happy-paws-austin-3")
        self.assertEqual(extract.make_slug("Dog Training Austin", "Austin", taken), "dog-training-austin")
        self.assertEqual(extract.make_slug("Sit", None, taken), "sit")

    def test_city_and_trainer_row(self):
        place = {"name": "HP", "address": "1 Main St, Round Rock, TX 78664", "lat": 30.5, "lng": -97.6,
                 "website": "https://hp.com", "phone": "+15125550101", "google_place_id": "P1",
                 "franchise_tag": None, "raw": {}}
        self.assertEqual(extract.city_of(place), "Round Rock")
        self.assertEqual(extract.city_of({"raw": {"city": "Austin"}}), "Austin")
        row = extract.trainer_row(place, "m1", "hp-round-rock")
        self.assertEqual(row["base_point"], "SRID=4326;POINT(-97.6 30.5)")
        self.assertEqual(row["publish_status"], "draft")
        self.assertEqual(row["base_area"], "Round Rock")


class AcceptTests(unittest.TestCase):
    def rows(self, n, checked=0, ok=0):
        out = []
        for i in range(n):
            out.append({"id": f"e{i:03d}", "status": "pending", "confidence": 0.9,
                        "spot_checked": i < checked, "spot_check_ok": (i < ok) if i < checked else None})
        return out

    def test_accuracy(self):
        self.assertEqual(accept.measured_accuracy(self.rows(100, checked=40, ok=39))[:2], (39, 40))
        self.assertTrue(accept.auto_allowed(self.rows(100, checked=40, ok=39)))   # 97.5%
        self.assertFalse(accept.auto_allowed(self.rows(100, checked=40, ok=37)))  # 92.5%
        self.assertFalse(accept.auto_allowed(self.rows(100, checked=5, ok=5)))    # too few checked
        self.assertIsNone(accept.measured_accuracy(self.rows(10))[2])

    def test_sample_tops_up_to_ten_percent(self):
        rows = self.rows(95)
        ids = accept.pick_sample(rows, rng=random.Random(1))
        self.assertEqual(len(ids), 10)  # ceil(9.5)
        self.assertEqual(len(set(ids)), 10)
        for r in rows:
            r["spot_checked"] = r["id"] in ids
        rows += [{"id": f"n{i}", "status": "pending", "spot_checked": False} for i in range(20)]
        more = accept.pick_sample(rows, rng=random.Random(1))
        self.assertEqual(len(more), 2)  # ceil(11.5) - 10
        self.assertTrue(all(m.startswith(("e", "n")) and m not in ids for m in more))

    def test_auto_accept_skips_sample_and_low_confidence(self):
        rows = self.rows(4, checked=1)
        rows[2]["confidence"] = 0.4
        self.assertEqual(accept.auto_accept_ids(rows), ["e001", "e003"])

    def test_profile_rows(self):
        ex = [
            {"trainer_id": "t1", "field": "formats", "value": {"format": "in_home"}, "confidence": 0.9},
            {"trainer_id": "t1", "field": "specialties", "value": {"problem_code": "barking"},
             "evidence_quote": "We fix barking.", "confidence": 0.8},
            {"trainer_id": "t1", "field": "methods", "value": {"tool": "harness"}, "confidence": 0.8},
            {"trainer_id": "t1", "field": "methods", "value": {"declared_approach": "Positive"}, "confidence": 0.7},
            {"trainer_id": "t1", "field": "prices", "confidence": 0.9, "value": {
                "item": "session", "label": None, "amount_cents": 15000, "sessions": None, "program_weeks": None,
                "all_in": True}},
            {"trainer_id": "t1", "field": "scorecard", "value": {"item": "sleeping", "value": "Crate in home"},
             "confidence": 0.6},
            {"trainer_id": "t1", "field": "years_in_business", "value": {"years": 8}, "confidence": 0.9},
            {"trainer_id": None, "field": "formats", "value": {"format": "group"}, "confidence": 0.9},
        ]
        out = accept.profile_rows(ex)
        self.assertEqual(list(out["trainer_formats"].values()),
                         [{"trainer_id": "t1", "format": "in_home", "source": "extracted"}])
        self.assertEqual(out["trainer_specialties"][("t1", "barking")]["evidence_quote"], "We fix barking.")
        self.assertEqual(out["methods"]["t1"]["tools_used"], ["harness"])
        self.assertEqual(out["methods"]["t1"]["declared_approach"], "Positive")
        price = list(out["prices"].values())[0]
        self.assertEqual((price["source"], price["verified_at"]), ("extracted", None))
        self.assertEqual(out["scorecard"]["t1"]["sleeping"]["status"], "self_reported")
        self.assertEqual(out["years"], {"t1": 8})


class PublishTests(unittest.TestCase):
    def t(self, **kw):
        base = {"business_name": "HP", "base_area": "Austin", "formats": {"in_home"}, "specialties": {"barking"},
                "claim_status": "unclaimed", "field_sources": {}, "child_sources": {"extracted"}}
        return {**base, **kw}

    def test_bar_and_verification(self):
        self.assertEqual(publish.publish_decision(self.t()),
                         (False, "not verified by ops, a claim, the trainer or a registry"))
        self.assertTrue(publish.publish_decision(self.t(child_sources={"extracted", "ops"}))[0])
        self.assertTrue(publish.publish_decision(self.t(claim_status="claimed"))[0])
        self.assertTrue(publish.publish_decision(self.t(field_sources={"phone": {"source": "ops"}}))[0])
        self.assertFalse(publish.publish_decision(self.t(field_sources={"phone": {"source": "google"}}))[0])
        ok, why = publish.publish_decision(self.t(base_area=None, specialties=set(), claim_status="claimed"))
        self.assertFalse(ok)
        self.assertEqual(why, "missing base_area, specialty")

    def test_page_thresholds(self):
        trainers = [self.t(specialties={"leash_reactivity"}, formats={"in_home"}, has_verified_price=i < 10)
                    for i in range(20)]
        trainers[0]["formats"] = {"board_and_train"}
        pages = publish.page_thresholds(trainers)
        self.assertTrue(pages["hub"]["live"])
        self.assertTrue(pages["cost"]["live"])
        self.assertTrue(pages["problem"]["leash_reactivity"]["live"])
        self.assertFalse(pages["format"]["board_and_train"]["live"])
        pages = publish.page_thresholds(trainers[:7])
        self.assertFalse(pages["hub"]["live"])
        self.assertFalse(pages["problem"]["leash_reactivity"]["live"])
        self.assertTrue(pages["format"]["in_home"]["live"])  # 6 offer in-home (one is board-and-train)


class RefreshTests(unittest.TestCase):
    def test_due_rows(self):
        trainers = [{"id": "t1", "slug": "a", "business_name": "A"}, {"id": "t2", "slug": "b", "business_name": "B"}]
        prices = [{"trainer_id": "t1", "verified_at": "2026-05-01"}, {"trainer_id": "t2", "verified_at": "2026-11-01"}]
        places = [{"id": "r1", "trainer_id": "t1", "crawled_at": "2026-11-20T10:00:00+00:00"},
                  {"id": "r2", "trainer_id": "t2", "crawled_at": "2026-08-01T10:00:00+00:00"}]
        rows = refresh.due_rows(trainers, prices, places, date(2026, 12, 9))
        self.assertEqual([(r["id"], r["reason"]) for r in rows], [("t1", "price_recheck"), ("t2", "recrawl")])
        self.assertEqual(rows[1]["raw_place_id"], "r2")


class JobsTests(unittest.TestCase):
    def test_checkin_token_exact(self):
        tid = "123e4567-e89b-12d3-a456-426614174000"
        # Fixed vector: the site's /api/checkin must accept exactly this string.
        self.assertEqual(
            make_checkin_token(tid, "202701", "s3cret"),
            "123e4567-e89b-12d3-a456-426614174000.202701."
            "97587ccc325de9c7b18537476ed018005ee86e733fb71f4c4095e54ec7ed633d")
        with self.assertRaises(ValueError):
            make_checkin_token(tid, "202701", "")

    def test_checkin_links(self):
        links = checkin_links("https://site.test/", "t1", "202701", "k")
        mac = hmac.new(b"k", b"t1.202701", hashlib.sha256).hexdigest()
        self.assertEqual(links["waitlist"], f"https://site.test/api/checkin?t=t1.202701.{mac}&s=waitlist")
        self.assertEqual(sorted(links), ["accepting", "full", "waitlist"])

    def test_checkin_email_has_footer_and_unsubscribe(self):
        links = checkin_links("https://site.test", "t1", "202701", "k")
        subject, text, page = checkins.checkin_email({"business_name": "Paws <&> Co"}, links, "waitlist",
                                                     "PO Box 1, Austin, TX 78701", "ops@site.test")
        self.assertIn("PO Box 1, Austin, TX 78701", text)
        self.assertIn("PO Box 1, Austin, TX 78701", page)
        self.assertIn("mailto:ops@site.test?subject=unsubscribe", text)
        self.assertIn("mailto:ops@site.test?subject=unsubscribe", page)
        self.assertIn(links["full"], text)
        self.assertIn("Paws &lt;&amp;&gt; Co", page)  # escaped in HTML
        self.assertIn("Waitlist only", text)

    def test_review_email(self):
        link = review_requests.review_link("https://site.test/", "tok123")
        self.assertEqual(link, "https://site.test/review?t=tok123")
        subject, text, page = review_requests.review_email("HP", link, "PO Box 1")
        self.assertIn(link, text)
        self.assertIn("PO Box 1", page)
        self.assertNotIn("unsubscribe", text.lower())  # transactional

    def test_render_requires_postal(self):
        with self.assertRaises(ValueError):
            mail.render("x", "<p>x</p>", "")

    def test_business_day_cutoff(self):
        mon = datetime(2026, 12, 14, 13, 0, tzinfo=timezone.utc)  # Monday
        self.assertEqual(daily_report.business_day_cutoff(mon), datetime(2026, 12, 11, 13, 0, tzinfo=timezone.utc))
        wed = datetime(2026, 12, 9, 13, 0, tzinfo=timezone.utc)
        self.assertEqual(daily_report.business_day_cutoff(wed), datetime(2026, 12, 8, 13, 0, tzinfo=timezone.utc))

    def test_daily_report(self):
        data = {"rows_pulled": 120, "runs": 3, "failures": ["extract austin-tx: 2 failed"], "stale_openings": [],
                "new_intakes": 2, "overdue_intakes": ["intake abcd1234"], "open_trainer_requests": 1,
                "pending_claims": 0}
        subject, sections = daily_report.build_report(data, "2026-12-09")
        self.assertEqual(subject, "Daily report 2026-12-09: 5 items need attention")
        text, page = daily_report.render_report(sections, "PO Box 1")
        self.assertIn("Rows pulled into raw_places (last 24h): 120", text)
        self.assertIn("extract austin-tx: 2 failed", page)
        self.assertIn("PO Box 1", text)


if __name__ == "__main__":
    unittest.main()
