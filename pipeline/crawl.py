"""Pipeline step 4 (Build Plan v0.1): crawl each training business's website.

Fetches the homepage plus up to about 10 linked same-site pages whose URL or link text suggests
services, pricing, board-and-train, FAQs or the team, extracts the readable text with trafilatura,
and stores it in crawled_pages as evidence for step 5.

Polite crawling (privacy, legal and data rule 5): robots.txt is respected, requests identify as a
generic bot, each host gets a 1.5 s gap between requests, and non-HTML responses are skipped.

Usage:
  python crawl.py --metro austin-tx                 # dry run: crawls, writes out/<metro>-crawl.jsonl
  python crawl.py --metro austin-tx --push          # stores pages in crawled_pages, sets raw_places.crawled_at
  python crawl.py --metro austin-tx --push --recrawl   # crawl again places already crawled
  python crawl.py --metro austin-tx --limit 5       # first 5 places only

Needs `requests` and `trafilatura` (pip install -r requirements.txt).
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urldefrag, urljoin, urlparse
from urllib.robotparser import RobotFileParser

OUT_DIR = Path(__file__).parent / "out"
USER_AGENT = "DirectoryBot/0.1 (+https://example.com/bot)"
HOST_DELAY_S = 1.5
TIMEOUT_S = 15
MAX_BYTES = 3_000_000
MAX_LINKED_PAGES = 10
MAX_TEXT_CHARS = 60_000  # per page, stored in crawled_pages.text

# Words in a link's URL or text that suggest a page worth reading; higher weight first.
LINK_KEYWORDS = {
    "pric": 5, "rates": 5, "cost": 5, "fees": 4, "packages": 4,
    "board-and-train": 5, "board-train": 5, "board_and_train": 5, "boardandtrain": 5, "board & train": 5,
    "board and train": 5, "boarding": 3, "stay-and-train": 5, "stay and train": 5,
    "service": 4, "program": 4, "training": 3, "classes": 3, "lessons": 3, "private": 3,
    "puppy": 2, "behavior": 3, "behaviour": 3, "reactiv": 3, "aggress": 3,
    "faq": 4, "questions": 2,
    "about": 3, "team": 3, "trainers": 3, "meet": 2, "staff": 2, "our-story": 2, "credential": 3,
    "in-home": 3, "virtual": 2, "online": 1,
}
# A path segment starting with one of these is skipped.
SKIP_SEGMENTS = ("blog", "news", "login", "cart", "checkout", "account", "privacy", "terms", "wp-", "careers",
                 "jobs", "shop", "store", "product", "tag", "category", "feed", "author")
SKIP_EXT = re.compile(r"\.(pdf|jpe?g|png|gif|webp|svg|mp4|mov|mp3|zip|docx?|xlsx?|pptx?|ics|css|js|xml|json)$", re.I)


# ---------------------------------------------------------------- HTML parsing (stdlib, testable)
class LinkParser(HTMLParser):
    """Collects (href, anchor text) pairs and the <title>."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links: list[tuple[str, str]] = []
        self.title = ""
        self._href: str | None = None
        self._text: list[str] = []
        self._in_title = False

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self._href = dict(attrs).get("href")
            self._text = []
        elif tag == "title":
            self._in_title = True

    def handle_endtag(self, tag):
        if tag == "a" and self._href is not None:
            self.links.append((self._href, " ".join("".join(self._text).split())))
            self._href = None
        elif tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._href is not None:
            self._text.append(data)
        if self._in_title:
            self.title += data


def parse_html(html: str) -> tuple[str, list[tuple[str, str]]]:
    p = LinkParser()
    try:
        p.feed(html)
    except Exception:  # broken markup: keep what was parsed
        pass
    return " ".join(p.title.split()), p.links


def _site(host: str) -> str:
    return (host or "").lower().removeprefix("www.")


def normalise_url(url: str) -> str:
    url, _ = urldefrag(url)
    return url.rstrip("/") or url


def link_score(url: str, anchor: str) -> int:
    hay = (urlparse(url).path + " " + anchor).lower()
    return sum(w for k, w in LINK_KEYWORDS.items() if k in hay)


def select_links(base_url: str, links: list[tuple[str, str]], limit: int = MAX_LINKED_PAGES) -> list[str]:
    """Same-site HTML links that look like services, pricing, board-and-train, FAQ or team pages,
    best first. The homepage itself, files, and blog/shop/login pages are left out."""
    base = urlparse(base_url)
    home = normalise_url(base_url)
    scored: dict[str, tuple[int, int]] = {}
    for order, (href, anchor) in enumerate(links):
        if not href:
            continue
        href = href.strip()
        low = href.lower()
        if any(w in low for w in ("mailto:", "tel:", "javascript:")):
            continue
        url = normalise_url(urljoin(base_url, href))
        p = urlparse(url)
        if p.scheme not in ("http", "https") or _site(p.hostname or "") != _site(base.hostname or ""):
            continue
        if url == home or p.path in ("", "/") or SKIP_EXT.search(p.path):
            continue
        if p.query:  # filters, tracking, calendars: rarely new content
            continue
        if any(seg.startswith(SKIP_SEGMENTS) for seg in p.path.lower().split("/") if seg):
            continue
        s = link_score(url, anchor)
        if s <= 0:
            continue
        if url not in scored or scored[url][0] < s:
            scored[url] = (s, scored.get(url, (0, order))[1])
    ranked = sorted(scored.items(), key=lambda kv: (-kv[1][0], kv[1][1]))
    return [u for u, _ in ranked[:limit]]


def fallback_text(html: str) -> str:
    """Crude text when trafilatura finds nothing (very short pages)."""
    html = re.sub(r"(?is)<(script|style|noscript|svg)[^>]*>.*?</\1>", " ", html)
    text = re.sub(r"(?s)<[^>]+>", " ", html)
    from html import unescape
    return " ".join(unescape(text).split())


def page_text(html: str, url: str) -> str:
    try:
        import trafilatura
        text = trafilatura.extract(html, url=url, include_comments=False, include_tables=True,
                                   favor_recall=True) or ""
    except ImportError:
        text = ""
    if len(text) < 200:
        alt = fallback_text(html)
        text = alt if len(alt) > len(text) else text
    return text[:MAX_TEXT_CHARS]


# ---------------------------------------------------------------- polite fetcher
class Fetcher:
    """requests session with robots.txt checks, a per-host delay, timeouts and an HTML-only rule."""

    def __init__(self, delay: float = HOST_DELAY_S):
        import requests  # lazy, so tests and other steps don't need it

        self.requests = requests
        self.session = requests.Session()
        self.session.headers.update({"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml"})
        self.delay = delay
        self.robots: dict[str, RobotFileParser | None] = {}
        self.last_hit: dict[str, float] = {}

    def _wait(self, host: str) -> None:
        gap = time.monotonic() - self.last_hit.get(host, 0)
        if gap < self.delay:
            time.sleep(self.delay - gap)
        self.last_hit[host] = time.monotonic()

    def allowed(self, url: str) -> bool:
        p = urlparse(url)
        root = f"{p.scheme}://{p.netloc}"
        if root not in self.robots:
            rp = RobotFileParser()
            try:
                self._wait(p.netloc)
                r = self.session.get(root + "/robots.txt", timeout=TIMEOUT_S)
                if r.status_code in (401, 403):
                    rp.disallow_all = True
                elif r.status_code >= 400:
                    rp.allow_all = True
                else:
                    rp.parse(r.text.splitlines())
            except self.requests.RequestException:
                rp.allow_all = True  # no robots.txt reachable: the standard treats that as allowed
            self.robots[root] = rp
        return self.robots[root].can_fetch(USER_AGENT, url)

    def get_html(self, url: str) -> tuple[str, str] | None:
        """(final_url, html) or None when blocked by robots.txt, not HTML, too big or failing."""
        if not self.allowed(url):
            return None
        self._wait(urlparse(url).netloc)
        try:
            r = self.session.get(url, timeout=TIMEOUT_S, stream=True, allow_redirects=True)
            ctype = r.headers.get("Content-Type", "")
            if r.status_code != 200 or "html" not in ctype.lower():
                r.close()
                return None
            body = r.raw.read(MAX_BYTES + 1, decode_content=True)
            r.close()
            if len(body) > MAX_BYTES:
                return None
            enc = (r.encoding if "charset" in ctype.lower() else None) or "utf-8"
            final = r.url
            if final != url and not self.allowed(final):
                return None
            return final, body.decode(enc, errors="replace")
        except self.requests.RequestException:
            return None


def home_url(website: str) -> str:
    website = website.strip()
    return website if "://" in website else "https://" + website


def crawl_site(fetcher: Fetcher, website: str) -> tuple[str, list[dict]]:
    """(homepage title, pages) where pages are {url, text, fetched_at}."""
    now = lambda: datetime.now(timezone.utc).isoformat(timespec="seconds")  # noqa: E731
    pages: list[dict] = []
    got = fetcher.get_html(home_url(website))
    if not got:
        return "", pages
    final, html = got
    title, links = parse_html(html)
    pages.append({"url": final, "text": page_text(html, final), "fetched_at": now()})
    seen = {normalise_url(final)}
    for url in select_links(final, links):
        if url in seen:
            continue
        seen.add(url)
        sub = fetcher.get_html(url)
        if not sub:
            continue
        sub_url, sub_html = sub
        final_n = normalise_url(sub_url)
        if final_n != url and final_n in seen:  # redirected to a page we already have
            continue
        seen.add(final_n)
        text = page_text(sub_html, sub_url)
        if text.strip():
            pages.append({"url": sub_url, "text": text, "fetched_at": now()})
    return title, pages


# ---------------------------------------------------------------- database
def load_places(db, metro_id: str, recrawl: bool, ids: list[str] | None = None) -> list[dict]:
    params = {"select": "id,name,website,trainer_id,crawled_at", "metro_id": f"eq.{metro_id}",
              "duplicate_of": "is.null", "classification": "eq.training", "website": "not.is.null",
              "order": "name"}
    if not recrawl and not ids:
        params["crawled_at"] = "is.null"
    if ids:
        return db.select_in("raw_places", "id", ids, params)
    return db.select("raw_places", params)


def store(db, place: dict, pages: list[dict]) -> None:
    if not pages:
        db.update("raw_places", {"id": f"eq.{place['id']}"}, {"crawled_at": datetime.now(timezone.utc).isoformat()})
        return
    rows = [{"raw_place_id": place["id"], "trainer_id": place.get("trainer_id"), **p} for p in pages]
    db.insert("crawled_pages", rows)
    # crawled_at = start of this crawl, so step 5 reads only this crawl's pages (fetched_at >= crawled_at).
    db.update("raw_places", {"id": f"eq.{place['id']}"}, {"crawled_at": min(p["fetched_at"] for p in pages)})


def crawl_places(db, places: list[dict], push: bool, out_path: Path | None = None) -> dict:
    fetcher = Fetcher()
    stats = {"places": 0, "pages": 0, "no_pages": 0}
    out = open(out_path, "w", encoding="utf-8") if out_path else None
    try:
        for place in places:
            stats["places"] += 1
            title, pages = crawl_site(fetcher, place["website"])
            stats["pages"] += len(pages)
            stats["no_pages"] += 0 if pages else 1
            print(f"{place['name']}: {len(pages)} pages", file=sys.stderr)
            if out:
                out.write(json.dumps({"raw_place_id": place["id"], "name": place["name"], "title": title,
                                      "pages": [{"url": p["url"], "chars": len(p["text"])} for p in pages]}) + "\n")
            if push:
                store(db, place, pages)
    finally:
        if out:
            out.close()
    return stats


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--metro", required=True)
    ap.add_argument("--push", action="store_true", help="store pages in Supabase")
    ap.add_argument("--recrawl", action="store_true", help="include places crawled before")
    ap.add_argument("--limit", type=int)
    args = ap.parse_args(argv)

    from supabase_client import Supabase, now_iso

    started = now_iso()
    db = Supabase()
    metro_id = db.metro_id(args.metro)
    places = load_places(db, metro_id, args.recrawl)
    if args.limit:
        places = places[:args.limit]
    OUT_DIR.mkdir(exist_ok=True)
    out = OUT_DIR / f"{args.metro}-crawl.jsonl"
    try:
        stats = crawl_places(db, places, args.push, out)
    except Exception as e:
        if args.push:
            db.log_run("crawl", args.metro, started, {"places": len(places)}, repr(e))
        raise
    print(json.dumps({"metro": args.metro, **stats, "file": str(out), "pushed": args.push}))
    if args.push:
        db.log_run("crawl", args.metro, started, stats)
    return 0


if __name__ == "__main__":
    sys.exit(main())
