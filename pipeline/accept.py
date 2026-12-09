"""Supports pipeline step 6 (ops verification): spot-check sampling and applying accepted extractions.

How the quality bar works (Build Plan: "ops spot-checks 10% of extracted fields in each metro;
extracted values go live without a human check only once accuracy reaches 95%"):

  * `extractions.spot_checked = true` means "selected for the spot-check sample". This script picks
    the sample at random so it always covers 10% of the metro's extractions.
  * Ops opens each sampled row in Supabase Studio, compares it with the evidence quote and the page,
    and sets `spot_check_ok` (true = correct, false = wrong), plus `status` accepted/rejected.
  * Measured accuracy for a metro = sampled rows with spot_check_ok true / sampled rows ops has checked.
    It counts only once at least MIN_CHECKED rows are checked, so 3 out of 3 is not "100%".
  * Ops may also accept or reject any other row by hand (status), at any time.

Modes:
  python accept.py --metro austin-tx                   # dry run: accuracy, sample and what would be applied
  python accept.py --metro austin-tx --apply           # apply extractions ops accepted to the profile tables
  python accept.py --metro austin-tx --auto            # dry run of the auto mode below
  python accept.py --metro austin-tx --auto --apply    # top up the 10% sample; if accuracy >= 95%, accept
                                                       # the remaining pending rows (confidence >= 0.7) and apply

Applying is idempotent and never overwrites: formats, specialties and methods are inserted only when the
trainer has no row for them yet (so trainer- or ops-sourced rows win); prices and credentials are skipped
when an equal row exists; years_in_business is set only when empty; scorecard items only when missing.
Everything lands with source 'extracted' and verified_at null (credentials status 'unverified') until ops
confirms it.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import sys
from datetime import datetime, timezone

ACCURACY_BAR = 0.95
SAMPLE_RATE = 0.10
MIN_CHECKED = 30
AUTO_MIN_CONFIDENCE = 0.7


# ---------------------------------------------------------------- quality bar (pure)
def measured_accuracy(rows: list[dict]) -> tuple[int, int, float | None]:
    """(correct, checked, accuracy) over sampled rows that ops has checked."""
    checked = [r for r in rows if r.get("spot_checked") and r.get("spot_check_ok") is not None]
    ok = sum(1 for r in checked if r["spot_check_ok"])
    return ok, len(checked), (ok / len(checked) if checked else None)


def auto_allowed(rows: list[dict], bar: float = ACCURACY_BAR, min_checked: int = MIN_CHECKED) -> bool:
    _, checked, acc = measured_accuracy(rows)
    return checked >= min_checked and acc is not None and acc >= bar


def pick_sample(rows: list[dict], rate: float = SAMPLE_RATE, rng: random.Random | None = None) -> list[str]:
    """Ids of pending, unsampled rows to add so the sample covers `rate` of all rows (rounded up)."""
    rng = rng or random.Random()
    target = math.ceil(rate * len(rows))
    already = sum(1 for r in rows if r.get("spot_checked"))
    pool = sorted(r["id"] for r in rows if r.get("status") == "pending" and not r.get("spot_checked"))
    need = max(0, min(target - already, len(pool)))
    return rng.sample(pool, need)


def auto_accept_ids(rows: list[dict], min_conf: float = AUTO_MIN_CONFIDENCE) -> list[str]:
    """Pending rows outside the sample that are confident enough to accept without a human check."""
    return [r["id"] for r in rows if r.get("status") == "pending" and not r.get("spot_checked")
            and float(r.get("confidence") or 0) >= min_conf]


# ---------------------------------------------------------------- profile rows (pure)
def profile_rows(extractions: list[dict]) -> dict:
    """Turn accepted extractions into rows for the profile tables."""
    out = {"trainer_formats": {}, "trainer_specialties": {}, "methods": {}, "credentials": {}, "prices": {},
           "scorecard": {}, "years": {}}
    for e in sorted(extractions, key=lambda e: -float(e.get("confidence") or 0)):
        tid, v, f = e.get("trainer_id"), e.get("value") or {}, e["field"]
        if not tid:
            continue
        if f == "formats":
            out["trainer_formats"].setdefault((tid, v["format"]), {
                "trainer_id": tid, "format": v["format"], "source": "extracted"})
        elif f == "specialties":
            out["trainer_specialties"].setdefault((tid, v["problem_code"]), {
                "trainer_id": tid, "problem_code": v["problem_code"], "source": "extracted",
                "evidence_quote": e.get("evidence_quote"), "confidence": e.get("confidence")})
        elif f == "methods":
            m = out["methods"].setdefault(tid, {"trainer_id": tid, "declared_approach": None, "tools_used": [],
                                                "source": "extracted"})
            if v.get("declared_approach") and not m["declared_approach"]:
                m["declared_approach"] = v["declared_approach"]
            if v.get("tool") and v["tool"] not in m["tools_used"]:
                m["tools_used"].append(v["tool"])
        elif f == "credentials":
            key = (tid, v["type"].strip().lower())
            out["credentials"].setdefault(key, {
                "trainer_id": tid, "type": v["type"].strip(), "issuer": v.get("issuer"), "tier": v["tier"],
                "status": "unverified", "source": "extracted"})
        elif f == "prices":
            key = (tid, v["item"], v["amount_cents"], v.get("sessions"), v.get("program_weeks"))
            out["prices"].setdefault(key, {
                "trainer_id": tid, "item": v["item"], "label": v.get("label"), "amount_cents": v["amount_cents"],
                "sessions": v.get("sessions"), "program_weeks": v.get("program_weeks"),
                "all_in": bool(v.get("all_in")), "source": "extracted", "verified_at": None})
        elif f == "scorecard":
            out["scorecard"].setdefault(tid, {}).setdefault(v["item"], {
                "value": v["value"], "status": "self_reported", "source": "extracted"})
        elif f == "years_in_business":
            out["years"].setdefault(tid, v["years"])
    return out


def price_key(r: dict) -> tuple:
    return (r["trainer_id"], r["item"], r["amount_cents"], r.get("sessions"), r.get("program_weeks"))


# ---------------------------------------------------------------- database
def load_extractions(db, metro_id: str) -> list[dict]:
    tids = [t["id"] for t in db.select("trainers", {"select": "id", "metro_id": f"eq.{metro_id}"})]
    return db.select_in("extractions", "trainer_id", tids, {
        "select": "id,trainer_id,field,value,evidence_quote,confidence,status,spot_checked,spot_check_ok"})


def apply_rows(db, rows: dict) -> dict:
    stats = {}
    for table, conflict in (("trainer_formats", "trainer_id,format"),
                            ("trainer_specialties", "trainer_id,problem_code"), ("methods", "trainer_id")):
        items = list(rows[table].values())
        if items:
            db.upsert(table, items, conflict, ignore_duplicates=True)
        stats[table] = len(items)

    tids = {k[0] for k in rows["credentials"]} | {k[0] for k in rows["prices"]}
    have_creds = {(c["trainer_id"], c["type"].strip().lower()) for c in
                  db.select_in("credentials", "trainer_id", tids, {"select": "trainer_id,type"})}
    new_creds = [r for k, r in rows["credentials"].items() if k not in have_creds]
    have_prices = {price_key(p) for p in db.select_in("prices", "trainer_id", tids, {
        "select": "trainer_id,item,amount_cents,sessions,program_weeks"})}
    new_prices = [r for k, r in rows["prices"].items() if k not in have_prices]
    if new_creds:
        db.insert("credentials", new_creds)
    if new_prices:
        db.insert("prices", new_prices)
    stats.update(credentials=len(new_creds), prices=len(new_prices))

    if rows["scorecard"]:
        current = {r["trainer_id"]: r["items"] or {} for r in db.select_in(
            "bt_scorecards", "trainer_id", rows["scorecard"], {"select": "trainer_id,items"})}
        merged = []
        for tid, items in rows["scorecard"].items():
            have = current.get(tid, {})
            add = {k: v for k, v in items.items() if k not in have}
            if add:
                merged.append({"trainer_id": tid, "items": {**have, **add}})
        if merged:
            db.upsert("bt_scorecards", merged, "trainer_id")
        stats["bt_scorecards"] = len(merged)

    years_set = 0
    if rows["years"]:
        for t in db.select_in("trainers", "id", rows["years"], {"select": "id,years_in_business,field_sources"}):
            if t["years_in_business"] is None:
                fs = {**(t["field_sources"] or {}), "years_in_business": {"source": "extracted", "verified_at": None}}
                db.update("trainers", {"id": f"eq.{t['id']}"},
                          {"years_in_business": rows["years"][t["id"]], "field_sources": fs})
                years_set += 1
    stats["years_in_business"] = years_set
    return stats


def mark(db, ids: list[str], body: dict) -> None:
    from supabase_client import in_list
    for i in range(0, len(ids), 100):
        db.update("extractions", {"id": in_list(ids[i:i + 100])}, body)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--metro", required=True)
    ap.add_argument("--auto", action="store_true", help="sample, and auto-accept when accuracy >= 95%%")
    ap.add_argument("--apply", action="store_true", help="write to Supabase")
    ap.add_argument("--seed", type=int, help="random seed for the sample (repeatable runs)")
    args = ap.parse_args(argv)

    from supabase_client import Supabase, now_iso

    started = now_iso()
    db = Supabase()
    step = "accept-auto" if args.auto else "accept"
    try:
        metro_id = db.metro_id(args.metro)
        rows = load_extractions(db, metro_id)
        ok, checked, acc = measured_accuracy(rows)
        stats = {"extractions": len(rows), "pending": sum(r["status"] == "pending" for r in rows),
                 "accepted": sum(r["status"] == "accepted" for r in rows),
                 "sampled": sum(bool(r["spot_checked"]) for r in rows), "checked": checked, "correct": ok,
                 "accuracy": round(acc, 3) if acc is not None else None, "auto_allowed": auto_allowed(rows)}

        if args.auto:
            sample = pick_sample(rows, rng=random.Random(args.seed))
            stats["new_sample"] = len(sample)
            if args.apply and sample:
                mark(db, sample, {"spot_checked": True})
            sampled = set(sample)
            for r in rows:
                r["spot_checked"] = r["spot_checked"] or r["id"] in sampled
            if stats["auto_allowed"]:
                ids = auto_accept_ids(rows)
                stats["auto_accepted"] = len(ids)
                if args.apply and ids:
                    mark(db, ids, {"status": "accepted", "reviewed_at": datetime.now(timezone.utc).isoformat(),
                                   "reviewed_by": "pipeline:auto"})
                accepted_ids = set(ids)
                for r in rows:
                    if r["id"] in accepted_ids:
                        r["status"] = "accepted"
            else:
                print(f"Accuracy bar not met ({checked} checked, need {MIN_CHECKED}+ at {ACCURACY_BAR:.0%}): "
                      "only the spot-check sample was marked.", file=sys.stderr)

        accepted = [r for r in rows if r["status"] == "accepted"]
        planned = profile_rows(accepted)
        stats["would_apply"] = {k: len(v) for k, v in planned.items()}
        if args.apply:
            stats["applied"] = apply_rows(db, planned)
        if args.apply:
            db.log_run(step, args.metro, started, stats)
    except Exception as e:
        if args.apply:
            db.log_run(step, args.metro, started, {}, repr(e)[:1000])
        raise
    print(json.dumps({"metro": args.metro, **stats, "applied_to_db": args.apply}, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
