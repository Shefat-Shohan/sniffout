"""Pipeline step 7 (Build Plan v0.1): publish draft profiles that meet the bar and ops has verified,
and report which metro pages meet the spec's publish thresholds.

A draft publishes when it meets the bar AND is verified:
  bar       business name, base area, at least one format and at least one specialty
            (the same test as the database function publishable()).
  verified  claim_status = 'claimed', or at least one field in trainers.field_sources or one child row
            (formats, specialties, prices, credentials, methods, availability) with source
            'ops', 'trainer' or 'registry'. Extracted or Google-only profiles never publish by themselves.

Page thresholds (spec, "Publish when"), counted over published trainers:
  metro hub 20+ trainers; metro x problem 8+ trainers with that specialty;
  metro x format 5+ trainers offering it; metro cost page 10+ trainers with a verified price.

Usage:
  python publish.py --metro austin-tx            # dry run: lists what would publish and page thresholds
  python publish.py --metro austin-tx --apply    # publishes via rpc ops_set_publish(tid, 'published', 'pipeline')
"""

from __future__ import annotations

import argparse
import json
import sys

VERIFIED_SOURCES = {"ops", "trainer", "registry"}
CHILD_TABLES = ["trainer_formats", "trainer_specialties", "prices", "credentials", "methods", "availability"]
THRESHOLDS = {"hub": 20, "problem": 8, "format": 5, "cost": 10}


# ---------------------------------------------------------------- pure rules
def missing_for_bar(t: dict) -> list[str]:
    missing = []
    if not (t.get("business_name") or "").strip():
        missing.append("business_name")
    if not (t.get("base_area") or "").strip():
        missing.append("base_area")
    if not t.get("formats"):
        missing.append("format")
    if not t.get("specialties"):
        missing.append("specialty")
    return missing


def is_verified(t: dict) -> bool:
    if t.get("claim_status") == "claimed":
        return True
    for v in (t.get("field_sources") or {}).values():
        if isinstance(v, dict) and v.get("source") in VERIFIED_SOURCES:
            return True
    return bool(set(t.get("child_sources") or ()) & VERIFIED_SOURCES)


def publish_decision(t: dict) -> tuple[bool, str]:
    missing = missing_for_bar(t)
    if missing:
        return False, "missing " + ", ".join(missing)
    if not is_verified(t):
        return False, "not verified by ops, a claim, the trainer or a registry"
    return True, "ok"


def page_thresholds(published: list[dict]) -> dict:
    """Which metro pages may go live, given the published trainers."""
    problems: dict[str, int] = {}
    formats: dict[str, int] = {}
    for t in published:
        for p in t.get("specialties") or ():
            problems[p] = problems.get(p, 0) + 1
        for f in t.get("formats") or ():
            formats[f] = formats.get(f, 0) + 1
    priced = sum(1 for t in published if t.get("has_verified_price"))
    return {
        "hub": {"trainers": len(published), "need": THRESHOLDS["hub"], "live": len(published) >= THRESHOLDS["hub"]},
        "cost": {"trainers_with_verified_prices": priced, "need": THRESHOLDS["cost"],
                 "live": priced >= THRESHOLDS["cost"]},
        "problem": {k: {"trainers": n, "live": n >= THRESHOLDS["problem"]} for k, n in sorted(problems.items())},
        "format": {k: {"trainers": n, "live": n >= THRESHOLDS["format"]} for k, n in sorted(formats.items())},
    }


# ---------------------------------------------------------------- database
def load_trainers(db, metro_id: str) -> list[dict]:
    trainers = db.select("trainers", {
        "select": "id,slug,business_name,base_area,publish_status,claim_status,field_sources",
        "metro_id": f"eq.{metro_id}", "publish_status": "in.(draft,published)", "order": "business_name"})
    by_id = {t["id"]: {**t, "formats": set(), "specialties": set(), "child_sources": set(),
                       "has_verified_price": False} for t in trainers}
    ids = list(by_id)
    for table in CHILD_TABLES:
        cols = {"trainer_formats": "trainer_id,format,source", "trainer_specialties": "trainer_id,problem_code,source",
                "prices": "trainer_id,source,verified_at"}.get(table, "trainer_id,source")
        for r in db.select_in(table, "trainer_id", ids, {"select": cols}):
            t = by_id[r["trainer_id"]]
            t["child_sources"].add(r["source"])
            if table == "trainer_formats":
                t["formats"].add(r["format"])
            elif table == "trainer_specialties":
                t["specialties"].add(r["problem_code"])
            elif table == "prices" and r.get("verified_at"):
                t["has_verified_price"] = True
    return list(by_id.values())


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--metro", required=True)
    ap.add_argument("--apply", action="store_true", help="publish through the ops_set_publish RPC")
    args = ap.parse_args(argv)

    from supabase_client import Supabase, now_iso

    started = now_iso()
    db = Supabase()
    try:
        metro_id = db.metro_id(args.metro)
        trainers = load_trainers(db, metro_id)
        drafts = [t for t in trainers if t["publish_status"] == "draft"]
        ready, held = [], {}
        for t in drafts:
            ok, why = publish_decision(t)
            if ok:
                ready.append(t)
            else:
                held[why] = held.get(why, 0) + 1
        for t in ready:
            print(f"{'publish' if args.apply else 'would publish'}: {t['business_name']} ({t['slug']})",
                  file=sys.stderr)
            if args.apply:
                db.rpc("ops_set_publish", {"tid": t["id"], "status": "published", "who": "pipeline"})
        published = [t for t in trainers if t["publish_status"] == "published"] + ready
        stats = {"drafts": len(drafts), "published_now" if args.apply else "would_publish": len(ready),
                 "held": held, "published_total": len(published), "pages": page_thresholds(published)}
        if args.apply:
            db.log_run("publish", args.metro, started, stats)
    except Exception as e:
        if args.apply:
            db.log_run("publish", args.metro, started, {}, repr(e)[:1000])
        raise
    print(json.dumps({"metro": args.metro, **stats, "applied": args.apply}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
