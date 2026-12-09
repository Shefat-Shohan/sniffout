import csv
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from places import Place, dedupe, normalise_domain, normalise_phone, parse_row, read_csv, summary  # noqa: E402


class NormaliseTests(unittest.TestCase):
    def test_phone(self):
        self.assertEqual(normalise_phone("(512) 555-0101"), "+15125550101")
        self.assertEqual(normalise_phone("+1 512.555.0101"), "+15125550101")
        self.assertIsNone(normalise_phone(""))
        self.assertIsNone(normalise_phone(None))

    def test_domain(self):
        self.assertEqual(normalise_domain("https://www.Example-Dogs.com/about"), "example-dogs.com")
        self.assertEqual(normalise_domain("example-dogs.com"), "example-dogs.com")
        self.assertIsNone(normalise_domain("https://www.facebook.com/somepage"))
        self.assertIsNone(normalise_domain("https://foo.business.site"))
        self.assertIsNone(normalise_domain(""))


class ParseTests(unittest.TestCase):
    def test_outscraper_columns(self):
        p = parse_row({
            "name": "A Dogs", "place_id": "P1", "site": "http://adogs.com", "phone": "512-555-0101",
            "postal_code": "78704.0", "latitude": "30.2", "longitude": "-97.7", "rating": "4.8", "reviews": "37",
            "subtypes": "Dog trainer, Pet store",
        })
        self.assertEqual(p.google_place_id, "P1")
        self.assertEqual(p.domain, "adogs.com")
        self.assertEqual(p.zip, "78704")
        self.assertEqual(p.google_reviews, 37)
        self.assertEqual(p.categories, "Dog trainer, Pet store")

    def test_skips_closed_and_nameless(self):
        self.assertIsNone(parse_row({"name": "", "place_id": "P1"}))
        self.assertIsNone(parse_row({"name": "Gone", "business_status": "CLOSED_PERMANENTLY"}))

    def test_read_csv_with_bom(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "x.csv"
            with open(path, "w", newline="", encoding="utf-8-sig") as fh:
                w = csv.DictWriter(fh, fieldnames=["name", "place_id"])
                w.writeheader()
                w.writerow({"name": "A", "place_id": "P1"})
            places = read_csv([path])
            self.assertEqual(len(places), 1)
            self.assertEqual(places[0].google_place_id, "P1")


class DedupeTests(unittest.TestCase):
    def test_links_by_place_id_phone_and_domain_transitively(self):
        places = [
            Place(name="A", google_place_id="P1", phone="+15125550101", google_reviews=10),
            Place(name="A again", google_place_id="P1"),                         # same place ID
            Place(name="A other listing", google_place_id="P2", phone="+15125550101", domain="a.com"),  # same phone
            Place(name="A site", google_place_id="P3", domain="a.com"),         # same domain as row 2
            Place(name="B", google_place_id="P4", phone="+15125550199", google_reviews=3),
        ]
        dedupe(places)
        self.assertIsNone(places[0].duplicate_of)  # most reviews wins
        self.assertEqual([p.duplicate_of for p in places[1:4]], [0, 0, 0])
        self.assertIsNone(places[4].duplicate_of)
        self.assertEqual(summary(places), {"rows": 5, "unique": 2, "duplicates": 3})

    def test_missing_keys_do_not_link(self):
        places = [Place(name="X"), Place(name="Y")]
        dedupe(places)
        self.assertEqual(summary(places)["duplicates"], 0)


if __name__ == "__main__":
    unittest.main()
