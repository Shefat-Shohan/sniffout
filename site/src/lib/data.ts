// Build-time data loading. Reads published trainers from Supabase (anon key, row-level security)
// when SUPABASE_URL is set; otherwise falls back to the generated sample data for development.
import type { Trainer } from "./trainers.ts";
import { METROS, type Metro } from "./config.ts";

const env = import.meta.env;
const SUPABASE_URL: string | undefined = env.SUPABASE_URL || process.env.SUPABASE_URL || env.PUBLIC_SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY: string | undefined = env.SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || env.PUBLIC_SUPABASE_ANON_KEY || process.env.PUBLIC_SUPABASE_ANON_KEY;
const SITE_ENV: string = env.SITE_ENV || process.env.SITE_ENV || "development";

// Explicit columns: the anon role cannot read `address` (see migration), so `*` would fail.
const SELECT = [
  "id,slug,business_name,trainer_names,website,phone,email,instagram,base_area,is_home_business",
  "service_radius_miles,years_in_business,training_main_job,franchise_tag,google_url,liability_insurance,claim_status",
  "lat,lng,public_address,is_featured,bio,photos",
  "metros(slug)",
  "trainer_formats(format,verified_at)",
  "trainer_specialties(problem_code,source,evidence_quote)",
  "methods(declared_approach,tools_used)",
  "credentials(type,issuer,year,tier,status,verified_at)",
  "prices(item,label,amount_cents,sessions,program_weeks,all_in,source,verified_at)",
  "availability(status,next_opening,checked_in_at)",
  "bt_scorecards(items)",
  "reviews(problem_code,format,sessions,outcome,would_rehire,value_rating,text,verification,created_at)",
].join(",");

// PostgREST returns one-to-one embeds as an object (or an array on older versions).
const one = <T>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalise(r: any): Trainer {
  const metro = one(r.metros) as { slug: string } | null;
  const scorecard = one(r.bt_scorecards) as { items: Trainer["scorecard"] } | null;
  return {
    id: r.id,
    slug: r.slug,
    metro_slug: r.metro_slug ?? metro?.slug,
    is_sample: !!r.is_sample,
    business_name: r.business_name,
    trainer_names: r.trainer_names ?? null,
    website: r.website ?? null,
    phone: r.phone ?? null,
    email: r.email ?? null,
    instagram: r.instagram ?? null,
    base_area: r.base_area ?? null,
    address: r.public_address ?? null,
    lat: r.lat ?? null,
    lng: r.lng ?? null,
    is_home_business: !!r.is_home_business,
    service_radius_miles: r.service_radius_miles ?? null,
    years_in_business: r.years_in_business ?? null,
    training_main_job: r.training_main_job ?? null,
    franchise_tag: r.franchise_tag ?? null,
    google_url: r.google_url ?? null,
    liability_insurance: r.liability_insurance ?? null,
    claim_status: r.claim_status ?? "unclaimed",
    formats: r.trainer_formats ?? [],
    specialties: r.trainer_specialties ?? [],
    methods: one(r.methods),
    credentials: r.credentials ?? [],
    prices: r.prices ?? [],
    availability: one(r.availability),
    scorecard: scorecard?.items ?? null,
    reviews: (r.reviews ?? []).filter((x: { status?: string }) => !x.status || x.status === "published"),
    is_featured: !!r.is_featured,
    bio: r.bio ?? null,
    photos: r.photos ?? [],
  };
}

async function fromSupabase(): Promise<Trainer[]> {
  const url = `${SUPABASE_URL!.replace(/\/$/, "")}/rest/v1/trainers?select=${encodeURIComponent(SELECT)}&publish_status=eq.published&order=slug`;
  const res = await fetch(url, { headers: { apikey: SUPABASE_ANON_KEY!, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } });
  if (!res.ok) throw new Error(`Supabase fetch failed: ${res.status} ${await res.text()}`);
  return (await res.json()).map(normalise);
}

async function fromSample(): Promise<Trainer[]> {
  if (SITE_ENV === "production") {
    throw new Error("Refusing to build production from sample data: set SUPABASE_URL and SUPABASE_ANON_KEY.");
  }
  const sample = (await import("../data/sample.json")).default;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const state = (slug: string) => sample.metros.find((m: any) => m.slug === slug)?.state ?? "";
  // Sample businesses get a made-up street, so the address never just repeats the area.
  return sample.trainers.map((t: any) => normalise({ ...t, public_address: t.is_home_business ? null : `100 Sample St, ${t.base_area}, ${state(t.metro_slug)}` }));
}

let cache: Promise<Trainer[]> | null = null;

/** All published trainers, loaded once per build. */
export function getTrainers(): Promise<Trainer[]> {
  cache ??= SUPABASE_URL && SUPABASE_ANON_KEY ? fromSupabase() : fromSample();
  return cache;
}

export async function getMetroTrainers(metroSlug: string): Promise<Trainer[]> {
  return (await getTrainers()).filter((t) => t.metro_slug === metroSlug);
}

export const usingSampleData = !(SUPABASE_URL && SUPABASE_ANON_KEY);

export interface LiveMetro extends Metro {
  launch_status: string;
}

let metroCache: Promise<LiveMetro[]> | null = null;

/** Metros with pages: those the database marks as test or live (sample: the sample metros). */
export function getMetros(): Promise<LiveMetro[]> {
  metroCache ??= (async () => {
    let rows: { slug: string; name: string; state: string; lat: number; lng: number; radius_miles: number; launch_status: string }[];
    if (SUPABASE_URL && SUPABASE_ANON_KEY) {
      const res = await fetch(`${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/metros?select=slug,name,state,radius_miles,launch_status,lat,lng&order=name`, {
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
      });
      if (!res.ok) throw new Error(`Supabase metros fetch failed: ${res.status}`);
      rows = await res.json();
    } else {
      rows = (await import("../data/sample.json")).default.metros;
    }
    return rows.map((m) => {
      const known = METROS.find((x) => x.slug === m.slug);
      return { slug: m.slug, name: m.name, state: m.state, lat: m.lat ?? known?.lat ?? 0, lng: m.lng ?? known?.lng ?? 0, radiusMiles: m.radius_miles ?? known?.radiusMiles ?? 40, launch_status: m.launch_status };
    });
  })();
  return metroCache;
}
