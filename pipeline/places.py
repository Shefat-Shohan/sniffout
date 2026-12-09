"""Pipeline steps 1-2 (Build Plan v0.1): import Outscraper Google Maps rows and dedupe them.

Before the 12 Feb gate only these two steps run; ops fills in the rest by hand.
Standard library only, so it runs on a stock GitHub Actions runner.
"""

from __future__ import annotations

import csv
import re
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import Iterable
from urllib.parse import urlparse

# Step 1 searches, run per metro across its ZIP codes (build plan).
QUERIES = ["dog trainer", "dog training", "dog behaviorist", "board and train", "puppy classes"]

# Outscraper column names vary a little between exports; first match wins.
COLUMN_ALIASES = {
    "name": ["name", "title"],
    "google_place_id": ["place_id", "google_place_id"],
    "category": ["category", "type", "main_category"],
    "categories": ["subtypes", "categories"],
    "phone": ["phone", "phone_1", "phone_number"],
    "website": ["site", "website", "domain_url"],
    "address": ["full_address", "address"],
    "zip": ["postal_code", "zip", "postcode"],
    "lat": ["latitude", "lat"],
    "lng": ["longitude", "lng", "lon"],
    "google_rating": ["rating"],
    "google_reviews": ["reviews", "reviews_count"],
    "google_url": ["location_link", "google_url", "place_url"],
    "query": ["query"],
    "business_status": ["business_status"],
}

# Hosts that are not the business's own site, so they must not drive domain dedupe.
SHARED_HOSTS = {
    "facebook.com", "instagram.com", "linktr.ee", "google.com", "business.site", "yelp.com",
    "rover.com", "wixsite.com", "square.site", "godaddysites.com", "sites.google.com",
}


@dataclass
class Place:
    name: str
    google_place_id: str | None = None
    category: str | None = None
    categories: str | None = None
    phone: str | None = None
    website: str | None = None
    domain: str | None = None
    address: str | None = None
    zip: str | None = None
    lat: float | None = None
    lng: float | None = None
    google_rating: float | None = None
    google_reviews: int | None = None
    google_url: str | None = None
    query: str | None = None
    raw: dict = field(default_factory=dict)
    duplicate_of: int | None = None  # index of the canonical row in the same batch

    def to_row(self) -> dict:
        d = asdict(self)
        d.pop("duplicate_of")
        return d


def normalise_phone(value: str | None) -> str | None:
    """US numbers to E.164 (+1XXXXXXXXXX); anything else is kept as digits with a +."""
    if not value:
        return None
    digits = re.sub(r"\D", "", value)
    if len(digits) == 10:
        digits = "1" + digits
    if len(digits) == 11 and digits.startswith("1"):
        return "+" + digits
    return ("+" + digits) if digits else None


def normalise_domain(url: str | None) -> str | None:
    """Registrable-ish host for dedupe: lower case, no www, no shared hosts (Facebook pages etc.)."""
    if not url:
        return None
    url = url.strip()
    if "://" not in url:
        url = "http://" + url
    host = (urlparse(url).hostname or "").lower()
    host = host.removeprefix("www.")
    if not host or "." not in host:
        return None
    for shared in SHARED_HOSTS:
        if host == shared or host.endswith("." + shared):
            return None
    return host


def _first(row: dict, keys: list[str]) -> str | None:
    for k in keys:
        v = row.get(k)
        if v is not None and str(v).strip() != "":
            return str(v).strip()
    return None


def _float(v: str | None) -> float | None:
    try:
        return float(v) if v not in (None, "") else None
    except ValueError:
        return None


def _int(v: str | None) -> int | None:
    f = _float(v)
    return int(f) if f is not None else None


def parse_row(row: dict) -> Place | None:
    """Map one Outscraper row to a Place. Returns None for rows without a name or closed for good."""
    row = {(k or "").strip().lower(): v for k, v in row.items()}
    get = {key: _first(row, aliases) for key, aliases in COLUMN_ALIASES.items()}
    if not get["name"]:
        return None
    if (get["business_status"] or "").upper() == "CLOSED_PERMANENTLY":
        return None
    zip_code = get["zip"]
    if zip_code:
        zip_code = zip_code.split("-")[0].split(".")[0].zfill(5)
    return Place(
        name=get["name"],
        google_place_id=get["google_place_id"],
        category=get["category"],
        categories=get["categories"],
        phone=normalise_phone(get["phone"]),
        website=get["website"],
        domain=normalise_domain(get["website"]),
        address=get["address"],
        zip=zip_code,
        lat=_float(get["lat"]),
        lng=_float(get["lng"]),
        google_rating=_float(get["google_rating"]),
        google_reviews=_int(get["google_reviews"]),
        google_url=get["google_url"],
        query=get["query"],
        raw={k: v for k, v in row.items() if v not in (None, "")},
    )


def read_csv(paths: Iterable[Path]) -> list[Place]:
    places: list[Place] = []
    for path in paths:
        # utf-8-sig strips the BOM that Excel-saved exports carry.
        with open(path, newline="", encoding="utf-8-sig") as fh:
            for row in csv.DictReader(fh):
                p = parse_row(row)
                if p:
                    places.append(p)
    return places


def dedupe(places: list[Place]) -> list[Place]:
    """Step 2: link rows that share a Google place ID, phone number or website domain.

    Rows are grouped with union-find, so A~B by phone and B~C by domain puts A, B, C together.
    The canonical row in each group is the one with the most Google reviews (then the most
    filled-in fields); the others get duplicate_of set to its index. Returns the same list.
    """
    parent = list(range(len(places)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(i: int, j: int) -> None:
        ri, rj = find(i), find(j)
        if ri != rj:
            parent[rj] = ri

    for key in ("google_place_id", "phone", "domain"):
        seen: dict[str, int] = {}
        for i, p in enumerate(places):
            v = getattr(p, key)
            if not v:
                continue
            if v in seen:
                union(seen[v], i)
            else:
                seen[v] = i

    groups: dict[int, list[int]] = {}
    for i in range(len(places)):
        groups.setdefault(find(i), []).append(i)

    def rank(i: int) -> tuple:
        p = places[i]
        filled = sum(1 for v in (p.phone, p.website, p.address, p.zip, p.lat, p.google_place_id) if v)
        return (p.google_reviews or 0, filled, -i)

    for members in groups.values():
        best = max(members, key=rank)
        for i in members:
            places[i].duplicate_of = None if i == best else best
    return places


def summary(places: list[Place]) -> dict:
    dupes = sum(1 for p in places if p.duplicate_of is not None)
    return {"rows": len(places), "unique": len(places) - dupes, "duplicates": dupes}
