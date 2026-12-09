"""Email rendering and sending through Resend (https://resend.com).

Every email has a plain-text and a simple HTML part and ends with the postal address; marketing-type
emails (check-ins) also carry an unsubscribe line and a List-Unsubscribe header (CAN-SPAM, plan rule 2).

Env: RESEND_API_KEY, MAIL_FROM, OPS_EMAIL, SITE_URL, POSTAL_ADDRESS.
"""

from __future__ import annotations

import html
import json
import os
import urllib.error
import urllib.request

RESEND_URL = "https://api.resend.com/emails"


def env(name: str, required: bool = True) -> str:
    v = os.environ.get(name, "").strip()
    if required and not v:
        raise RuntimeError(f"Set {name}.")
    return v


def unsubscribe_mailto(ops_email: str) -> str:
    return f"mailto:{ops_email}?subject=unsubscribe"


def footer_text(postal_address: str, unsubscribe_email: str | None = None) -> str:
    lines = ["--"]
    if unsubscribe_email:
        lines.append(f"Don't want these emails? Unsubscribe: email {unsubscribe_email} with the subject "
                     f"\"unsubscribe\" ({unsubscribe_mailto(unsubscribe_email)}).")
    lines.append(postal_address)
    return "\n".join(lines)


def footer_html(postal_address: str, unsubscribe_email: str | None = None) -> str:
    parts = []
    if unsubscribe_email:
        href = html.escape(unsubscribe_mailto(unsubscribe_email), quote=True)
        parts.append(f"Don't want these emails? <a href=\"{href}\">Unsubscribe</a> "
                     f"(email {html.escape(unsubscribe_email)} with the subject \"unsubscribe\").")
    parts.append(html.escape(postal_address).replace("\n", "<br>"))
    return "".join(f"<p style=\"margin:4px 0\">{p}</p>" for p in parts)


def render(text_body: str, html_body: str, postal_address: str, unsubscribe_email: str | None = None) -> tuple[str, str]:
    """(text, html) with the footer added. html_body is trusted HTML built by the caller (escape inputs)."""
    if not postal_address:
        raise ValueError("POSTAL_ADDRESS is required in every email")
    text = text_body.rstrip() + "\n\n" + footer_text(postal_address, unsubscribe_email) + "\n"
    page = (
        "<!doctype html><html><body style=\"margin:0;padding:24px;background:#ffffff\">"
        "<div style=\"font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#222;"
        "max-width:560px\">"
        f"{html_body}"
        "<hr style=\"border:none;border-top:1px solid #ddd;margin:24px 0 12px\">"
        f"<div style=\"font-size:12px;color:#666\">{footer_html(postal_address, unsubscribe_email)}</div>"
        "</div></body></html>"
    )
    return text, page


def button(url: str, label: str) -> str:
    return (f"<a href=\"{html.escape(url, quote=True)}\" style=\"display:inline-block;margin:4px 8px 4px 0;"
            f"padding:10px 16px;background:#1f5f4a;color:#fff;text-decoration:none;border-radius:6px\">"
            f"{html.escape(label)}</a>")


def send(to: str, subject: str, text: str, html_page: str, unsubscribe_email: str | None = None,
         reply_to: str | None = None) -> str:
    """Send one email; returns the Resend id."""
    body = {"from": env("MAIL_FROM"), "to": [to], "subject": subject, "text": text, "html": html_page}
    if reply_to:
        body["reply_to"] = reply_to
    if unsubscribe_email:
        body["headers"] = {"List-Unsubscribe": f"<{unsubscribe_mailto(unsubscribe_email)}>"}
    req = urllib.request.Request(RESEND_URL, data=json.dumps(body).encode(), method="POST")
    req.add_header("Authorization", f"Bearer {env('RESEND_API_KEY')}")
    req.add_header("Content-Type", "application/json")
    # Resend sits behind Cloudflare, which rejects urllib's default User-Agent.
    req.add_header("User-Agent", "directory-jobs/0.1")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode()).get("id", "")
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"Resend failed for {to}: {e.code} {e.read().decode()[:300]}") from e
