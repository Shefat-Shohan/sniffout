"""Minimal Supabase (PostgREST) client on the standard library. Uses the service-role key,
which bypasses row-level security: run only from ops machines or GitHub Actions secrets."""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request


class Supabase:
    def __init__(self, url: str | None = None, key: str | None = None):
        self.url = (url or os.environ.get("SUPABASE_URL", "")).rstrip("/")
        self.key = key or os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
        if not self.url or not self.key:
            raise RuntimeError("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (see .env.example).")

    def request(self, method: str, path: str, params: dict | None = None, body=None, prefer: str | None = None):
        qs = ("?" + urllib.parse.urlencode(params)) if params else ""
        req = urllib.request.Request(f"{self.url}/rest/v1/{path}{qs}", method=method)
        req.add_header("apikey", self.key)
        req.add_header("Authorization", f"Bearer {self.key}")
        req.add_header("Content-Type", "application/json")
        if prefer:
            req.add_header("Prefer", prefer)
        data = json.dumps(body).encode() if body is not None else None
        try:
            with urllib.request.urlopen(req, data=data, timeout=60) as resp:
                text = resp.read().decode()
                return json.loads(text) if text else None
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"Supabase {method} {path} failed: {e.code} {e.read().decode()}") from e

    def metro_id(self, slug: str) -> str:
        rows = self.request("GET", "metros", {"slug": f"eq.{slug}", "select": "id"})
        if not rows:
            raise RuntimeError(f"No metro with slug {slug!r}; insert it into the metros table first.")
        return rows[0]["id"]
