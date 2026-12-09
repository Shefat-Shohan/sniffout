"""Daily ops report to OPS_EMAIL (Build Plan, engineering basics: "a daily pipeline report to the team
inbox"): rows pulled, extraction and other pipeline failures, stale openings, new intakes waiting,
open trainer requests, pending claims, and intakes older than 1 business day with no reply.

Usage (from pipeline/):
  python jobs/daily_report.py           # dry run: prints the report
  python jobs/daily_report.py --send    # emails it to OPS_EMAIL
Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY, MAIL_FROM, OPS_EMAIL, POSTAL_ADDRESS.
"""

from __future__ import annotations

import argparse
import html
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from jobs.mail import env, render, send  # noqa: E402

STALE_DAYS = 45
MAX_LIST = 15


def business_day_cutoff(now: datetime, days: int = 1) -> datetime:
    """The moment `days` business days (Mon-Fri; holidays ignored) before now."""
    d, n = now, 0
    while n < days:
        d -= timedelta(days=1)
        if d.weekday() < 5:
            n += 1
    return d


def build_report(data: dict, day: str) -> tuple[str, list[tuple[str, list[str]]]]:
    """(subject, sections). data holds counts and short lists of lines; see main()."""
    attention = (len(data["failures"]) + len(data["overdue_intakes"]) + data["new_intakes"]
                 + data["open_trainer_requests"] + data["pending_claims"])
    subject = f"Daily report {day}: {attention} item{'s' if attention != 1 else ''} need attention"
    sections = [
        ("Pipeline", [f"Rows pulled into raw_places (last 24h): {data['rows_pulled']}",
                      f"Pipeline runs (last 24h): {data['runs']}",
                      f"Runs with errors: {len(data['failures'])}", *data["failures"][:MAX_LIST]]),
        ("Owners", [f"New intakes waiting: {data['new_intakes']}",
                    f"Intakes older than 1 business day with no reply: {len(data['overdue_intakes'])}",
                    *data["overdue_intakes"][:MAX_LIST]]),
        ("Trainers", [f"Open correction/removal requests (2 business days): {data['open_trainer_requests']}",
                      f"Pending claim requests: {data['pending_claims']}",
                      f"Published trainers with openings older than {STALE_DAYS} days (hidden): "
                      f"{len(data['stale_openings'])}", *data["stale_openings"][:MAX_LIST]]),
    ]
    return subject, sections


def render_report(sections: list[tuple[str, list[str]]], postal: str) -> tuple[str, str]:
    text = "\n\n".join(f"{title}\n" + "\n".join(f"- {line}" for line in lines) for title, lines in sections)
    body = "".join(f"<h3 style=\"margin:16px 0 4px\">{html.escape(title)}</h3><ul>"
                   + "".join(f"<li>{html.escape(line)}</li>" for line in lines) + "</ul>"
                   for title, lines in sections)
    return render(text, body, postal)


def gather(db, now: datetime) -> dict:
    since = (now - timedelta(hours=24)).isoformat()
    runs = db.select("pipeline_runs", {"select": "step,metro_slug,error,started_at", "started_at": f"gte.{since}"})
    stale_before = (now - timedelta(days=STALE_DAYS)).isoformat()
    stale = db.select("availability", {
        "select": "checked_in_at,trainers!inner(slug,publish_status)", "checked_in_at": f"lt.{stale_before}",
        "trainers.publish_status": "eq.published"})
    overdue = db.select("intakes", {
        "select": "id,created_at,status", "replied_at": "is.null", "status": "in.(new,matching)",
        "created_at": f"lt.{business_day_cutoff(now).isoformat()}", "order": "created_at"})
    return {
        "rows_pulled": len(db.select("raw_places", {"select": "id", "pulled_at": f"gte.{since}"})),
        "runs": len(runs),
        "failures": [f"{r['step']} {r.get('metro_slug') or ''}: {(r['error'] or '')[:200]}".replace("  ", " ")
                     for r in runs if r.get("error")],
        "stale_openings": [f"{s['trainers']['slug']} (last check-in {s['checked_in_at'][:10]})" for s in stale],
        "new_intakes": len(db.select("intakes", {"select": "id", "status": "eq.new"})),
        "overdue_intakes": [f"intake {i['id'][:8]} ({i['status']}, created {i['created_at'][:16]} UTC)"
                            for i in overdue],
        "open_trainer_requests": len(db.select("trainer_requests", {"select": "id", "status": "eq.open"})),
        "pending_claims": len(db.select("claim_requests", {"select": "id", "status": "eq.pending"})),
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--send", action="store_true", help="email the report (default: print it)")
    args = ap.parse_args(argv)

    from supabase_client import Supabase

    now = datetime.now(timezone.utc)
    db = Supabase()
    data = gather(db, now)
    subject, sections = build_report(data, now.date().isoformat())
    postal = env("POSTAL_ADDRESS")
    text, page = render_report(sections, postal)
    if args.send:
        send(env("OPS_EMAIL"), subject, text, page)
    else:
        print(f"Subject: {subject}\n\n{text}", file=sys.stderr)
    print(json.dumps({"subject": subject, "sent": args.send}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
