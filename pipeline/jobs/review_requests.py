"""Daily outcome-review requests: for each review_invites row with kind 'match', due_on today or
earlier, not yet sent and not used, email the owner a link to {SITE_URL}/review?t=<token>, then set
sent_at.

Usage (from pipeline/):
  python jobs/review_requests.py           # dry run
  python jobs/review_requests.py --send    # sends, sets sent_at, logs a pipeline_runs row
Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY, MAIL_FROM, OPS_EMAIL, SITE_URL, POSTAL_ADDRESS.
"""

from __future__ import annotations

import argparse
import html
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from jobs.mail import button, env, render, send  # noqa: E402


def review_link(site_url: str, token: str) -> str:
    return f"{site_url.rstrip('/')}/review?t={quote(token, safe='')}"


def review_email(business_name: str, link: str, postal: str) -> tuple[str, str, str]:
    """(subject, text, html). A transactional follow-up to the owner's own request: no unsubscribe line."""
    subject = f"How is training going with {business_name}?"
    intro = (f"A while ago we matched you with {business_name}. Two minutes of your time helps other owners: "
             "which problem you worked on, how it is now, and whether you would hire them again.")
    outro = "Reviews are about training results only, and we publish good and bad ones alike."
    text = "\n".join(["Hi,", "", intro, "", f"Leave a training review: {link}", "", outro])
    body = (f"<p>Hi,</p><p>{html.escape(intro)}</p>"
            f"<p>{button(link, 'Leave a training review')}</p><p>{html.escape(outro)}</p>")
    text, page = render(text, body, postal)
    return subject, text, page


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--send", action="store_true", help="send the emails (default: dry run)")
    ap.add_argument("--limit", type=int, default=50, help="max emails this run (Resend free tier: 100/day)")
    args = ap.parse_args(argv)

    from supabase_client import Supabase, now_iso

    started = now_iso()
    site, postal, ops_email = env("SITE_URL"), env("POSTAL_ADDRESS"), env("OPS_EMAIL")
    db = Supabase()
    today = datetime.now(timezone.utc).date().isoformat()
    invites = db.select("review_invites", {
        "select": "id,token,email,due_on,trainers(business_name)", "kind": "eq.match",
        "due_on": f"lte.{today}", "sent_at": "is.null", "used_at": "is.null", "email": "not.is.null",
        "order": "due_on"})
    sent, errors = 0, []
    for inv in invites[:args.limit]:
        name = (inv.get("trainers") or {}).get("business_name") or "your trainer"
        subject, text, page = review_email(name, review_link(site, inv["token"]), postal)
        if not args.send:
            if sent == 0:
                print(f"To: {inv['email']}\nSubject: {subject}\n\n{text}", file=sys.stderr)
            sent += 1
            continue
        try:
            send(inv["email"], subject, text, page, reply_to=ops_email)
            db.update("review_invites", {"id": f"eq.{inv['id']}"}, {"sent_at": now_iso()})
            sent += 1
        except Exception as e:
            errors.append(f"{inv['id']}: {e}")
    stats = {"due": len(invites), "sent": sent, "failed": len(errors)}
    if args.send:
        db.log_run("review_requests", None, started, stats, "; ".join(errors)[:1000] or None)
    print(json.dumps({**stats, "sent_for_real": args.send}))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
