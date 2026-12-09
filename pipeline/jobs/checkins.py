"""Monthly availability check-in (Build Plan step 8): one email to every published trainer with an
email address, with three one-tap links (accepting / waitlist / full) signed with CHECKIN_SECRET.

Resend's free tier sends 100 emails a day, so a run sends at most --limit emails and remembers who
was emailed this month (pipeline_runs.stats.sent_ids); running it again the next day continues
where it stopped and never emails anyone twice in a month.

Unsubscribes: trainers email OPS_EMAIL with the subject "unsubscribe"; ops then sets
trainers.field_sources -> "email_opt_out": {"source": "ops", "verified_at": "<date>"} and the trainer
is skipped from then on.

Usage (from pipeline/):
  python jobs/checkins.py                # dry run: prints the first email and the count
  python jobs/checkins.py --send         # sends and logs a pipeline_runs row
Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY, MAIL_FROM, OPS_EMAIL, SITE_URL,
     POSTAL_ADDRESS, CHECKIN_SECRET.
"""

from __future__ import annotations

import argparse
import html
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from jobs.mail import button, env, render, send  # noqa: E402
from jobs.tokens import checkin_links  # noqa: E402

STATUS_LABELS = {"accepting": "Accepting new clients", "waitlist": "Waitlist only", "full": "Full"}


def checkin_email(trainer: dict, links: dict[str, str], current: str | None, postal: str,
                  ops_email: str) -> tuple[str, str, str]:
    """(subject, text, html) for one trainer."""
    name = trainer["business_name"]
    subject = f"Are you taking new clients this month, {name}?"
    if current in STATUS_LABELS:
        now_line = f"Your profile currently shows: {STATUS_LABELS[current]}."
    else:
        now_line = "Your profile does not show your openings yet."
    text = "\n".join([
        f"Hi {name},",
        "",
        "Owners matched with you see whether you are taking new clients. Openings older than 45 days are "
        "hidden, so please tap one link to keep yours current:",
        "",
        *[f"{STATUS_LABELS[s]}: {u}" for s, u in links.items()],
        "",
        now_line,
        "One tap is all it takes; no login needed.",
    ])
    buttons = "".join(button(u, STATUS_LABELS[s]) for s, u in links.items())
    body = (f"<p>Hi {html.escape(name)},</p>"
            "<p>Owners matched with you see whether you are taking new clients. Openings older than 45 days are "
            "hidden, so please tap one button to keep yours current:</p>"
            f"<p>{buttons}</p>"
            f"<p>{html.escape(now_line)} One tap is all it takes; no login needed.</p>")
    text, page = render(text, body, postal, unsubscribe_email=ops_email)
    return subject, text, page


def opted_out(trainer: dict) -> bool:
    return bool((trainer.get("field_sources") or {}).get("email_opt_out"))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--send", action="store_true", help="send the emails (default: dry run)")
    ap.add_argument("--limit", type=int, default=90, help="max emails this run (Resend free tier: 100/day)")
    args = ap.parse_args(argv)

    from supabase_client import Supabase, now_iso

    started = now_iso()
    now = datetime.now(timezone.utc)
    yyyymm = now.strftime("%Y%m")
    site, secret = env("SITE_URL"), env("CHECKIN_SECRET")
    postal, ops_email = env("POSTAL_ADDRESS"), env("OPS_EMAIL")
    db = Supabase()

    trainers = db.select("trainers", {"select": "id,business_name,email,field_sources",
                                      "publish_status": "eq.published", "email": "not.is.null"})
    trainers = [t for t in trainers if t["email"].strip() and not opted_out(t)]
    month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0).isoformat()
    runs = db.select("pipeline_runs", {"select": "stats", "step": "eq.checkins", "started_at": f"gte.{month_start}"})
    sent_before = {i for r in runs for i in (r.get("stats") or {}).get("sent_ids", [])}
    todo = [t for t in trainers if t["id"] not in sent_before]
    status = {a["trainer_id"]: a["status"] for a in db.select_in(
        "availability", "trainer_id", [t["id"] for t in todo], {"select": "trainer_id,status"})}

    sent, errors = [], []
    for t in todo[:args.limit]:
        links = checkin_links(site, t["id"], yyyymm, secret)
        subject, text, page = checkin_email(t, links, status.get(t["id"]), postal, ops_email)
        if not args.send:
            if not sent:
                print(f"To: {t['email']}\nSubject: {subject}\n\n{text}", file=sys.stderr)
            sent.append(t["id"])
            continue
        try:
            send(t["email"], subject, text, page, unsubscribe_email=ops_email, reply_to=ops_email)
            sent.append(t["id"])
        except Exception as e:
            errors.append(f"{t['id']}: {e}")
    stats = {"month": yyyymm, "eligible": len(trainers), "already_sent": len(trainers) - len(todo),
             "sent": len(sent), "left": max(0, len(todo) - args.limit), "failed": len(errors)}
    if args.send:
        db.log_run("checkins", None, started, {**stats, "sent_ids": sent}, "; ".join(errors)[:1000] or None)
    print(json.dumps({**stats, "sent_for_real": args.send}))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
