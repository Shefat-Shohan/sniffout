"""Pipeline step 8 (Build Plan v0.1): refresh queue for ops.

Lists published trainers that are due
  * a price re-check: a price whose verified_at is more than 6 months old (182 days), and
  * a re-crawl: their website was last crawled more than 90 days ago (raw_places.crawled_at).
Monthly availability check-ins are sent by jobs/checkins.py.

Usage:
  python refresh.py --metro austin-tx               # writes out/<metro>-refresh-<date>.csv for ops
  python refresh.py --metro austin-tx --recrawl     # also re-crawls the due websites (dry run: no DB writes)
  python refresh.py --metro austin-tx --recrawl --push   # re-crawl, store pages and clear extracted_at,
                                                         # so the next extract.py run re-extracts them
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

OUT_DIR = Path(__file__).parent / "out"
PRICE_RECHECK_DAYS = 182
RECRAWL_DAYS = 90


def _day(s: str | None) -> date | None:
    if not s:
        return None
    return datetime.fromisoformat(s.replace("Z", "+00:00")).date() if "T" in s else date.fromisoformat(s[:10])


def due_rows(trainers: list[dict], prices: list[dict], places: list[dict], today: date) -> list[dict]:
    """One row per (trainer, reason). prices: trainer_id, verified_at. places: trainer_id, id, crawled_at."""
    price_cut = today - timedelta(days=PRICE_RECHECK_DAYS)
    crawl_cut = today - timedelta(days=RECRAWL_DAYS)
    oldest_price: dict[str, date] = {}
    for p in prices:
        d = _day(p.get("verified_at"))
        if d and d < price_cut and (p["trainer_id"] not in oldest_price or d < oldest_price[p["trainer_id"]]):
            oldest_price[p["trainer_id"]] = d
    crawl: dict[str, tuple[date, str]] = {}
    for pl in places:
        d = _day(pl.get("crawled_at"))
        if d and d < crawl_cut and pl.get("trainer_id"):
            crawl[pl["trainer_id"]] = (d, pl["id"])
    rows = []
    for t in trainers:
        base = {k: t.get(k) for k in ("id", "slug", "business_name", "phone", "email", "website")}
        if t["id"] in oldest_price:
            rows.append({**base, "reason": "price_recheck", "last_date": oldest_price[t["id"]].isoformat(),
                         "raw_place_id": ""})
        if t["id"] in crawl:
            rows.append({**base, "reason": "recrawl", "last_date": crawl[t["id"]][0].isoformat(),
                         "raw_place_id": crawl[t["id"]][1]})
    return rows


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--metro", required=True)
    ap.add_argument("--recrawl", action="store_true", help="re-crawl websites that are due")
    ap.add_argument("--push", action="store_true", help="store re-crawled pages in Supabase")
    args = ap.parse_args(argv)

    from supabase_client import Supabase, now_iso

    started = now_iso()
    db = Supabase()
    try:
        metro_id = db.metro_id(args.metro)
        trainers = db.select("trainers", {"select": "id,slug,business_name,phone,email,website",
                                          "metro_id": f"eq.{metro_id}", "publish_status": "eq.published"})
        ids = [t["id"] for t in trainers]
        prices = db.select_in("prices", "trainer_id", ids, {"select": "trainer_id,verified_at",
                                                             "verified_at": "not.is.null"})
        places = db.select_in("raw_places", "trainer_id", ids, {"select": "id,trainer_id,crawled_at",
                                                                 "duplicate_of": "is.null"})
        today = datetime.now(timezone.utc).date()
        rows = due_rows(trainers, prices, places, today)
        OUT_DIR.mkdir(exist_ok=True)
        out = OUT_DIR / f"{args.metro}-refresh-{today.isoformat()}.csv"
        with open(out, "w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=["reason", "business_name", "slug", "phone", "email", "website",
                                               "last_date", "id", "raw_place_id"])
            w.writeheader()
            w.writerows(rows)
        stats = {"price_recheck": sum(r["reason"] == "price_recheck" for r in rows),
                 "recrawl": sum(r["reason"] == "recrawl" for r in rows), "queue_file": str(out)}

        if args.recrawl and stats["recrawl"]:
            import crawl
            due = crawl.load_places(db, metro_id, recrawl=True,
                                    ids=[r["raw_place_id"] for r in rows if r["reason"] == "recrawl"])
            stats["crawl"] = crawl.crawl_places(db, due, args.push, OUT_DIR / f"{args.metro}-recrawl.jsonl")
            if args.push:  # so the next extract.py run picks these places up again
                from supabase_client import in_list
                for i in range(0, len(due), 100):
                    db.update("raw_places", {"id": in_list([p["id"] for p in due[i:i + 100]])},
                              {"extracted_at": None})
        if args.push:
            db.log_run("refresh", args.metro, started, stats)
    except Exception as e:
        if args.push:
            db.log_run("refresh", args.metro, started, {}, repr(e)[:1000])
        raise
    print(json.dumps({"metro": args.metro, **stats}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
