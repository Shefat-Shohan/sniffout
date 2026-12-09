"""Signed one-tap check-in tokens. The site's /api/checkin function verifies the same format:

    token = f"{trainer_id}.{yyyymm}.{hmac_hex}"
    hmac_hex = HMAC-SHA256(key=CHECKIN_SECRET, msg=f"{trainer_id}.{yyyymm}"), lower-case hex

A token is valid for the month it was issued in (the function decides how long to accept it).
"""

from __future__ import annotations

import hashlib
import hmac
from urllib.parse import quote

STATUSES = ("accepting", "waitlist", "full")


def make_checkin_token(tid: str, yyyymm: str, secret: str) -> str:
    if not secret:
        raise ValueError("CHECKIN_SECRET is empty")
    msg = f"{tid}.{yyyymm}"
    digest = hmac.new(secret.encode(), msg.encode(), hashlib.sha256).hexdigest()
    return f"{msg}.{digest}"


def checkin_links(site_url: str, tid: str, yyyymm: str, secret: str) -> dict[str, str]:
    token = quote(make_checkin_token(tid, yyyymm, secret), safe="")
    base = site_url.rstrip("/")
    return {s: f"{base}/api/checkin?t={token}&s={s}" for s in STATUSES}
