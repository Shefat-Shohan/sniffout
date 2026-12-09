"""Minimal Supabase (PostgREST) client on the standard library. Uses the service-role key,
which bypasses row-level security: run only from ops machines or GitHub Actions secrets."""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def in_list(values) -> str:
    """PostgREST `in.(...)` filter value; values are quoted so commas and dots are safe."""
    quoted = ",".join('"' + str(v).replace('"', '\\"') + '"' for v in values)
    return f"in.({quoted})"


class Supabase:
    PAGE = 1000  # PostgREST's default max rows per response on Supabase

    def __init__(self, url: str | None = None, key: str | None = None):
        self.url = (url or os.environ.get("SUPABASE_URL", "")).rstrip("/")
        self.key = key or os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
        if not self.url or not self.key:
            raise RuntimeError("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (see .env.example).")

    def request(self, method: str, path: str, params: dict | None = None, body=None, prefer: str | None = None,
                headers: dict | None = None):
        qs = ("?" + urllib.parse.urlencode(params)) if params else ""
        req = urllib.request.Request(f"{self.url}/rest/v1/{path}{qs}", method=method)
        req.add_header("apikey", self.key)
        req.add_header("Authorization", f"Bearer {self.key}")
        req.add_header("Content-Type", "application/json")
        if prefer:
            req.add_header("Prefer", prefer)
        for k, v in (headers or {}).items():
            req.add_header(k, v)
        data = json.dumps(body).encode() if body is not None else None
        try:
            with urllib.request.urlopen(req, data=data, timeout=60) as resp:
                text = resp.read().decode()
                return json.loads(text) if text else None
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"Supabase {method} {path} failed: {e.code} {e.read().decode()}") from e

    # ------------------------------------------------------------ helpers
    def select(self, table: str, params: dict | None = None) -> list[dict]:
        """GET every matching row, paging with Range headers (Supabase caps a response at 1,000 rows)."""
        rows: list[dict] = []
        start = 0
        while True:
            page = self.request("GET", table, params=params,
                                headers={"Range-Unit": "items", "Range": f"{start}-{start + self.PAGE - 1}"})
            rows.extend(page or [])
            if not page or len(page) < self.PAGE:
                return rows
            start += self.PAGE

    def select_in(self, table: str, column: str, values, params: dict | None = None, chunk: int = 100) -> list[dict]:
        """select() with `column in (values)`, chunked so URLs stay short."""
        values = list(dict.fromkeys(v for v in values if v is not None))
        rows: list[dict] = []
        for i in range(0, len(values), chunk):
            rows.extend(self.select(table, {**(params or {}), column: in_list(values[i:i + chunk])}))
        return rows

    def insert(self, table: str, rows, returning: str | None = None, chunk: int = 500) -> list[dict]:
        rows = rows if isinstance(rows, list) else [rows]
        out: list[dict] = []
        for i in range(0, len(rows), chunk):
            params = {"select": returning} if returning else None
            res = self.request("POST", table, params=params, body=rows[i:i + chunk],
                               prefer="return=representation" if returning else "return=minimal")
            out.extend(res or [])
        return out

    def upsert(self, table: str, rows, on_conflict: str, ignore_duplicates: bool = False, chunk: int = 500) -> None:
        """Insert or update on the given unique columns. ignore_duplicates keeps existing rows untouched."""
        rows = rows if isinstance(rows, list) else [rows]
        resolution = "ignore-duplicates" if ignore_duplicates else "merge-duplicates"
        for i in range(0, len(rows), chunk):
            self.request("POST", table, params={"on_conflict": on_conflict}, body=rows[i:i + chunk],
                         prefer=f"resolution={resolution},return=minimal")

    def update(self, table: str, filters: dict, body: dict) -> None:
        self.request("PATCH", table, params=filters, body=body, prefer="return=minimal")

    def rpc(self, fn: str, args: dict | None = None):
        return self.request("POST", f"rpc/{fn}", body=args or {})

    def metro_id(self, slug: str) -> str:
        rows = self.request("GET", "metros", {"slug": f"eq.{slug}", "select": "id"})
        if not rows:
            raise RuntimeError(f"No metro with slug {slug!r}; insert it into the metros table first.")
        return rows[0]["id"]

    def metros(self) -> dict[str, str]:
        """{metro_id: slug} for every metro."""
        return {r["id"]: r["slug"] for r in self.select("metros", {"select": "id,slug"})}

    def log_run(self, step: str, metro_slug: str | None, started_at: str, stats: dict | None = None,
                error: str | None = None) -> None:
        """One row in pipeline_runs per pushed run; the daily report reads failures from here."""
        self.insert("pipeline_runs", {
            "step": step, "metro_slug": metro_slug, "started_at": started_at, "finished_at": now_iso(),
            "stats": stats or {}, "error": error,
        })
