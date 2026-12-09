-- Dog Trainer Directory: initial schema (Build Plan v0.1, "Database tables").
-- Every factual field stores its source and a verified date, so any page can say
-- what was checked and when. Run in the Supabase SQL editor, or with the Supabase CLI.

create extension if not exists postgis;

-- ---------------------------------------------------------------- enums
create type launch_status       as enum ('planned', 'test', 'live', 'paused');
create type claim_status        as enum ('unclaimed', 'pending', 'claimed');
create type publish_status      as enum ('draft', 'published', 'hidden', 'removed');
create type training_format     as enum ('in_home', 'facility', 'virtual', 'group', 'board_and_train');
create type field_source        as enum ('google', 'website', 'extracted', 'trainer', 'ops', 'registry');
create type credential_status   as enum ('verified', 'submitted', 'unverified');
create type credential_tier     as enum ('A', 'B', 'C', 'related');
create type availability_status as enum ('accepting', 'waitlist', 'full');
create type scorecard_status    as enum ('self_reported', 'verified');
create type review_verification as enum ('verified', 'invited', 'unverified');
create type review_status       as enum ('pending', 'published', 'rejected');
create type review_outcome      as enum ('much_better', 'somewhat_better', 'no_change', 'worse');
create type trainer_plan        as enum ('free', 'pro');
create type verify_method       as enum ('call', 'email', 'registry', 'website', 'document', 'trainer', 'pipeline');
create type price_item          as enum ('session', 'package', 'group_course', 'board_and_train', 'consult', 'travel');
create type intake_status       as enum ('new', 'matching', 'sent', 'no_match', 'closed');

-- ---------------------------------------------------------------- reference data
-- The 14 intake problems (spec, intake question 1) plus extra specialties.
create table problems (
  code        text primary key,
  label       text not null,
  is_behaviour boolean not null default false,  -- reactivity, fear, aggression etc.
  sort_order  int not null default 0
);

insert into problems (code, label, is_behaviour, sort_order) values
  ('puppy_basics',      'Puppy basics and potty training',     false, 1),
  ('leash_pulling',     'Leash pulling',                        false, 2),
  ('barking',           'Barking',                              false, 3),
  ('manners',           'Jumping and house manners',            false, 4),
  ('recall',            'Recall',                               false, 5),
  ('leash_reactivity',  'Reacting to dogs or people on leash',  true,  6),
  ('fear_anxiety',      'Fear or anxiety',                      true,  7),
  ('separation',        'Being left alone',                     true,  8),
  ('resource_guarding', 'Guarding food or toys',                true,  9),
  ('puppy_biting',      'Puppy biting and mouthing',            false, 10),
  ('aggression_people', 'Aggression toward people',             true,  11),
  ('aggression_dogs',   'Aggression toward dogs',               true,  12),
  ('advanced_sport',    'Advanced, sport or tricks',            false, 13),
  ('service_therapy',   'Service or therapy dog prep',          false, 14),
  ('scent_work',        'Scent work',                           false, 15);

-- US Census ZIP centroids; distance is worked out in the database.
create table zip_centroids (
  zip      text primary key,
  location geography(point, 4326) not null
);

-- ---------------------------------------------------------------- metros
create table metros (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null unique,            -- e.g. austin-tx
  name          text not null,
  state         text not null,
  centre        geography(point, 4326) not null,
  radius_miles  int not null default 40,
  launch_status launch_status not null default 'planned',
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------- trainers
create table trainers (
  id                  uuid primary key default gen_random_uuid(),
  metro_id            uuid not null references metros(id),
  business_name       text not null,
  trainer_names       text,
  slug                text not null unique,
  website             text,
  phone               text,
  email               text,
  instagram           text,
  base_point          geography(point, 4326),
  base_area           text,                         -- shown publicly, e.g. "South Austin"
  address             text,                         -- hidden when is_home_business
  is_home_business    boolean not null default true,
  service_radius_miles int,
  years_in_business   int,
  training_main_job   boolean,
  franchise_tag       text,                         -- franchise or big-box brand, null if independent
  google_place_id     text unique,
  google_url          text,                         -- link out instead of showing Google ratings
  liability_insurance boolean,                      -- self-declared
  claim_status        claim_status not null default 'unclaimed',
  publish_status      publish_status not null default 'draft',
  -- Source and verified date per scalar field: {"phone": {"source": "ops", "verified_at": "2027-01-05"}}
  field_sources       jsonb not null default '{}'::jsonb,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index trainers_metro_idx on trainers (metro_id, publish_status);
create index trainers_base_point_idx on trainers using gist (base_point);

create table trainer_formats (
  trainer_id  uuid not null references trainers(id) on delete cascade,
  format      training_format not null,
  source      field_source not null,
  verified_at date,
  primary key (trainer_id, format)
);

create table trainer_specialties (
  trainer_id     uuid not null references trainers(id) on delete cascade,
  problem_code   text not null references problems(code),
  source         field_source not null,
  evidence_quote text,
  confidence     numeric(3,2),
  verified_at    date,
  primary key (trainer_id, problem_code)
);
create index trainer_specialties_problem_idx on trainer_specialties (problem_code);

-- Stored now; how it is shown waits on the method policy decision.
create table methods (
  trainer_id        uuid primary key references trainers(id) on delete cascade,
  declared_approach text,
  tools_used        text[] not null default '{}',  -- flat_collar, harness, head_halter, slip_lead, prong, e_collar
  declared_at       date,
  source            field_source not null default 'trainer'
);

create table credentials (
  id            uuid primary key default gen_random_uuid(),
  trainer_id    uuid not null references trainers(id) on delete cascade,
  type          text not null,        -- e.g. CPDT-KA
  issuer        text,                 -- e.g. CCPDT
  credential_id text,
  year          int,
  tier          credential_tier not null,
  status        credential_status not null default 'unverified',
  source        field_source not null,
  verified_at   date,
  verified_by   text
);
create index credentials_trainer_idx on credentials (trainer_id);

create table prices (
  id            uuid primary key default gen_random_uuid(),
  trainer_id    uuid not null references trainers(id) on delete cascade,
  item          price_item not null,
  label         text,
  amount_cents  int not null check (amount_cents >= 0),
  sessions      int,
  program_weeks int,                  -- board-and-train length
  all_in        boolean not null default false,
  source        field_source not null,
  verified_at   date
);
create index prices_trainer_idx on prices (trainer_id);

-- Hidden on the site once check_in_at is older than 45 days.
create table availability (
  trainer_id   uuid primary key references trainers(id) on delete cascade,
  status       availability_status not null,
  next_opening date,
  checked_in_at timestamptz not null default now(),
  source       field_source not null default 'trainer'
);

-- Board-and-train only. items: {"<item_code>": {"value": "...", "status": "self_reported"|"verified"}}
-- Item codes: sleeping, overnight_staff, dogs_per_trainer, owner_visits, daily_updates,
-- tools_used, emergency_vet, liability_insurance, refund_contract, transfer_sessions.
create table bt_scorecards (
  trainer_id uuid primary key references trainers(id) on delete cascade,
  items      jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- owners and matching
create table intakes (
  id             uuid primary key default gen_random_uuid(),
  metro_id       uuid references metros(id),
  answers        jsonb not null,                 -- the 10 intake answers
  problems       text[] not null default '{}',
  zip            text not null,
  location       geography(point, 4326),
  travel_miles   int,
  severity_level smallint not null check (severity_level between 1 and 3),
  vet_note       boolean not null default false,
  owner_name     text,
  owner_email    text not null,
  owner_phone    text,
  consent        boolean not null check (consent),  -- share answers with up to 3 matched trainers
  traffic_source text,
  utm            jsonb,
  status         intake_status not null default 'new',
  created_at     timestamptz not null default now()
);
create index intakes_status_idx on intakes (status, created_at);

create table matches (
  id                 uuid primary key default gen_random_uuid(),
  intake_id          uuid not null references intakes(id) on delete cascade,
  trainer_id         uuid not null references trainers(id),
  rank               smallint not null,
  score              numeric(5,2),
  reason_text        text,
  ops_note           text,                       -- why ops changed this match (tunes the weights)
  sent_at            timestamptz,
  trainer_replied_at timestamptz,
  consult_happened   boolean,
  client_won         boolean,
  created_at         timestamptz not null default now(),
  unique (intake_id, trainer_id)
);
create index matches_trainer_idx on matches (trainer_id, sent_at);

create table reviews (
  id            uuid primary key default gen_random_uuid(),
  trainer_id    uuid not null references trainers(id) on delete cascade,
  intake_id     uuid references intakes(id),
  problem_code  text references problems(code),
  format        training_format,
  sessions      int,
  outcome       review_outcome not null,
  would_rehire  boolean not null,
  value_rating  smallint check (value_rating between 1 and 5),
  text          text,
  verification  review_verification not null default 'unverified',
  status        review_status not null default 'pending',
  created_at    timestamptz not null default now()
);
create index reviews_trainer_idx on reviews (trainer_id, status);

create table trainer_accounts (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null unique references auth.users(id) on delete cascade,
  trainer_id         uuid not null references trainers(id) on delete cascade,
  plan               trainer_plan not null default 'free',
  stripe_customer_id text,
  created_at         timestamptz not null default now()
);

-- Pilot sign-ups ($99 for 3 months, or pay per client won) before Stripe is live.
create table pilots (
  id           uuid primary key default gen_random_uuid(),
  trainer_id   uuid not null references trainers(id),
  offer        text not null check (offer in ('flat_99', 'pay_per_client')),
  started_at   date,
  paid_at      date,
  amount_cents int,
  notes        text
);

-- ---------------------------------------------------------------- audit and pipeline
create table verification_log (
  id         bigint generated always as identity primary key,
  table_name text not null,
  record_id  text not null,
  field      text not null,
  old_value  jsonb,
  new_value  jsonb,
  method     verify_method,
  who        text,
  at         timestamptz not null default now()
);
create index verification_log_record_idx on verification_log (table_name, record_id);

create table raw_places (
  id              uuid primary key default gen_random_uuid(),
  metro_id        uuid not null references metros(id),
  google_place_id text,
  name            text not null,
  category        text,
  categories      text,
  phone           text,            -- normalised to E.164 digits
  website         text,
  domain          text,            -- normalised, for dedupe
  address         text,
  zip             text,
  lat             double precision,
  lng             double precision,
  google_rating   numeric(2,1),
  google_reviews  int,
  google_url      text,
  query           text,            -- the Outscraper query that found it
  raw             jsonb,
  duplicate_of    uuid references raw_places(id),
  trainer_id      uuid references trainers(id),
  pulled_at       timestamptz not null default now(),
  -- Full constraint (not a partial index) so the pipeline can upsert on it; NULL place IDs stay distinct.
  constraint raw_places_place_id_uq unique (metro_id, google_place_id)
);

create table crawled_pages (
  id           uuid primary key default gen_random_uuid(),
  raw_place_id uuid references raw_places(id) on delete cascade,
  trainer_id   uuid references trainers(id) on delete cascade,
  url          text not null,
  text         text,
  fetched_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------- audit trigger
-- Logs every changed field. Set the method and person for a session with:
--   select set_config('app.verify_method', 'call', true), set_config('app.who', 'ops:name', true);
create or replace function log_changes() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  k text;
  old_j jsonb := case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end;
  new_j jsonb := case when tg_op = 'DELETE' then '{}'::jsonb else to_jsonb(new) end;
  rec_id text := coalesce(new_j->>'id', new_j->>'trainer_id', old_j->>'id', old_j->>'trainer_id');
  m verify_method := nullif(current_setting('app.verify_method', true), '')::verify_method;
  w text := coalesce(nullif(current_setting('app.who', true), ''), auth.uid()::text, current_user);
begin
  for k in select jsonb_object_keys(old_j || new_j) loop
    continue when k in ('updated_at', 'created_at');
    if (old_j->k) is distinct from (new_j->k) then
      insert into verification_log (table_name, record_id, field, old_value, new_value, method, who)
      values (tg_table_name, rec_id, k, old_j->k, new_j->k, m, w);
    end if;
  end loop;
  return coalesce(new, old);
end $$;

create trigger trainers_log after insert or update or delete on trainers for each row execute function log_changes();
create trigger prices_log after insert or update or delete on prices for each row execute function log_changes();
create trigger availability_log after insert or update or delete on availability for each row execute function log_changes();
create trigger credentials_log after insert or update or delete on credentials for each row execute function log_changes();
create trigger formats_log after insert or update or delete on trainer_formats for each row execute function log_changes();
create trigger specialties_log after insert or update or delete on trainer_specialties for each row execute function log_changes();
create trigger scorecards_log after insert or update or delete on bt_scorecards for each row execute function log_changes();

create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger trainers_touch before update on trainers for each row execute function touch_updated_at();

-- Intakes get a location from their ZIP centroid (load US Census ZIP centroids into zip_centroids).
create or replace function intake_location() returns trigger language plpgsql as $$
begin
  if new.location is null then
    select z.location into new.location from zip_centroids z where z.zip = new.zip;
  end if;
  return new;
end $$;
create trigger intakes_location before insert on intakes for each row execute function intake_location();

-- ---------------------------------------------------------------- helpers
-- Published trainers within a distance of a point (miles).
create or replace function trainers_within(lat double precision, lng double precision, miles double precision)
returns table (trainer_id uuid, distance_miles double precision)
language sql stable as $$
  select t.id, st_distance(t.base_point, st_makepoint(lng, lat)::geography) / 1609.344
  from trainers t
  where t.publish_status = 'published'
    and t.base_point is not null
    and st_dwithin(t.base_point, st_makepoint(lng, lat)::geography, miles * 1609.344)
  order by 2;
$$;

-- Does the signed-in user own this trainer profile?
create or replace function owns_trainer(tid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from trainer_accounts a where a.trainer_id = tid and a.user_id = auth.uid());
$$;

create or replace function is_published(tid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from trainers t where t.id = tid and t.publish_status = 'published');
$$;

-- ---------------------------------------------------------------- row-level security
-- The service role (Pages Functions, pipeline, ops in Studio) bypasses RLS.
alter table problems            enable row level security;
alter table zip_centroids       enable row level security;
alter table metros              enable row level security;
alter table trainers            enable row level security;
alter table trainer_formats     enable row level security;
alter table trainer_specialties enable row level security;
alter table methods             enable row level security;
alter table credentials         enable row level security;
alter table prices              enable row level security;
alter table availability        enable row level security;
alter table bt_scorecards       enable row level security;
alter table intakes             enable row level security;
alter table matches             enable row level security;
alter table reviews             enable row level security;
alter table trainer_accounts    enable row level security;
alter table pilots              enable row level security;
alter table verification_log    enable row level security;
alter table raw_places          enable row level security;
alter table crawled_pages       enable row level security;

-- Public read: reference data, metros, published profiles and their facts, published reviews.
create policy "public read" on problems      for select using (true);
create policy "public read" on zip_centroids for select using (true);
create policy "public read" on metros        for select using (launch_status in ('test', 'live'));
create policy "public read" on trainers      for select using (publish_status = 'published');
create policy "public read" on trainer_formats     for select using (is_published(trainer_id));
create policy "public read" on trainer_specialties for select using (is_published(trainer_id));
create policy "public read" on methods             for select using (is_published(trainer_id));
create policy "public read" on credentials         for select using (is_published(trainer_id));
create policy "public read" on prices              for select using (is_published(trainer_id));
create policy "public read" on availability        for select using (is_published(trainer_id));
create policy "public read" on bt_scorecards       for select using (is_published(trainer_id));
create policy "public read" on reviews             for select using (status = 'published' and is_published(trainer_id));

-- Trainers read and edit only their own profile (claim flow and portal come after the early read).
create policy "own read"   on trainers for select using (owns_trainer(id));
create policy "own update" on trainers for update using (owns_trainer(id)) with check (owns_trainer(id));
create policy "own all" on trainer_formats     for all using (owns_trainer(trainer_id)) with check (owns_trainer(trainer_id));
create policy "own all" on trainer_specialties for all using (owns_trainer(trainer_id)) with check (owns_trainer(trainer_id));
create policy "own all" on methods             for all using (owns_trainer(trainer_id)) with check (owns_trainer(trainer_id));
create policy "own all" on prices              for all using (owns_trainer(trainer_id)) with check (owns_trainer(trainer_id));
create policy "own all" on availability        for all using (owns_trainer(trainer_id)) with check (owns_trainer(trainer_id));
create policy "own all" on bt_scorecards       for all using (owns_trainer(trainer_id)) with check (owns_trainer(trainer_id));
-- Credentials: trainers may submit; only ops (service role) sets status to verified.
create policy "own read"   on credentials for select using (owns_trainer(trainer_id));
create policy "own submit" on credentials for insert with check (owns_trainer(trainer_id) and status <> 'verified');
create policy "own read"   on trainer_accounts for select using (user_id = auth.uid());

-- Owners' contact details are visible only to their matched trainers (and ops via the service role).
create policy "matched trainer read" on matches for select using (owns_trainer(trainer_id) and sent_at is not null);
create policy "matched trainer read" on intakes for select using (
  exists (select 1 from matches m where m.intake_id = intakes.id and m.sent_at is not null and owns_trainer(m.trainer_id))
);

-- Exact addresses of home businesses stay private: the public (anon) role can read every
-- trainers column except `address`, and gets it through public_address() only for facilities.
revoke select on trainers from anon;
grant select (id, metro_id, business_name, trainer_names, slug, website, phone, email, instagram,
  base_point, base_area, is_home_business, service_radius_miles, years_in_business, training_main_job,
  franchise_tag, google_place_id, google_url, liability_insurance, claim_status, publish_status,
  field_sources, created_at, updated_at) on trainers to anon;

-- PostgREST computed fields, so the site build can select lat, lng and public_address.
create or replace function lat(t trainers) returns double precision
language sql stable as $$ select st_y(t.base_point::geometry) $$;
create or replace function lng(t trainers) returns double precision
language sql stable as $$ select st_x(t.base_point::geometry) $$;
create or replace function public_address(t trainers) returns text
language sql stable security definer set search_path = public as $$
  select case when t.is_home_business then null else (select address from trainers where id = t.id) end
$$;

-- No anon policies on intakes, matches, pilots, verification_log, raw_places or crawled_pages:
-- they are written only through the service role.
