"""Import Outscraper CSV exports for a metro, dedupe them, and save or push them.

Usage:
  python import_places.py --metro austin-tx exports/*.csv            # dry run, writes out/<metro>-places.csv
  python import_places.py --metro austin-tx exports/*.csv --push     # also upserts into Supabase raw_places
  python import_places.py --queries zips.txt                         # prints the Outscraper query list

Rows are upserted on (metro_id, google_place_id), so re-importing a fresh export is safe.
"""

from __future__ import annotations

import argparse
import csv
import glob
import json
import sys
from pathlib import Path

from places import QUERIES, dedupe, read_csv, summary

OUT_DIR = Path(__file__).parent / "out"


def write_review_csv(places, path: Path) -> None:
    """A flat file ops can open in a spreadsheet: unique rows first, duplicates after."""
    path.parent.mkdir(parents=True, exist_ok=True)
    cols = ["name", "category", "phone", "website", "domain", "address", "zip", "google_rating",
            "google_reviews", "google_place_id", "google_url", "query", "duplicate_of_name"]
    order = sorted(range(len(places)), key=lambda i: (places[i].duplicate_of is not None, places[i].name.lower()))
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=cols, extrasaction="ignore")
        w.writeheader()
        for i in order:
            p = places[i]
            row = p.to_row()
            row["duplicate_of_name"] = places[p.duplicate_of].name if p.duplicate_of is not None else ""
            w.writerow(row)


def push(places, metro_slug: str) -> None:
    from supabase_client import Supabase

    db = Supabase()
    metro_id = db.metro_id(metro_slug)
    # One row per place ID: Postgres rejects an upsert batch that touches the same key twice.
    # Canonical rows go first so they win over a duplicate export of the same place.
    with_id, seen = [], set()
    for p in sorted(places, key=lambda p: p.duplicate_of is not None):
        if p.google_place_id and p.google_place_id not in seen:
            seen.add(p.google_place_id)
            with_id.append(p)
    without_id = [p for p in places if not p.google_place_id]
    if without_id:
        print(f"Skipping {len(without_id)} rows without a Google place ID.", file=sys.stderr)

    # Pass 1: upsert every row and read back the database ids.
    ids: dict[str, str] = {}
    for start in range(0, len(with_id), 500):
        batch = [{**p.to_row(), "metro_id": metro_id, "duplicate_of": None} for p in with_id[start:start + 500]]
        rows = db.request(
            "POST", "raw_places",
            params={"on_conflict": "metro_id,google_place_id", "select": "id,google_place_id"},
            body=batch,
            prefer="resolution=merge-duplicates,return=representation",
        )
        ids.update({r["google_place_id"]: r["id"] for r in rows})

    # Pass 2: link duplicates to their canonical row.
    linked = 0
    for p in with_id:
        if p.duplicate_of is None:
            continue
        canon = places[p.duplicate_of]
        if canon.google_place_id and canon.google_place_id != p.google_place_id:
            db.request("PATCH", "raw_places",
                       params={"id": f"eq.{ids[p.google_place_id]}"},
                       body={"duplicate_of": ids[canon.google_place_id]})
            linked += 1
    print(f"Pushed {len(with_id)} rows to raw_places for {metro_slug}; linked {linked} duplicates.")


def print_queries(zips_file: str) -> None:
    zips = [z.strip() for z in Path(zips_file).read_text().split() if z.strip()]
    for z in zips:
        for q in QUERIES:
            print(f"{q}, {z}, USA")


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--metro", help="metro slug, e.g. austin-tx")
    ap.add_argument("--push", action="store_true", help="upsert into Supabase raw_places")
    ap.add_argument("--queries", metavar="ZIPS_FILE", help="print the Outscraper queries for a list of ZIP codes")
    ap.add_argument("files", nargs="*", help="Outscraper CSV exports (globs allowed)")
    args = ap.parse_args(argv)

    if args.queries:
        print_queries(args.queries)
        return 0
    if not args.metro or not args.files:
        ap.error("--metro and at least one CSV file are required")

    paths = [Path(p) for pattern in args.files for p in (glob.glob(pattern) or [pattern])]
    places = dedupe(read_csv(paths))
    stats = summary(places)
    out = OUT_DIR / f"{args.metro}-places.csv"
    write_review_csv(places, out)
    print(json.dumps({"metro": args.metro, **stats, "review_file": str(out)}))

    if args.push:
        push(places, args.metro)
    return 0


if __name__ == "__main__":
    sys.exit(main())
