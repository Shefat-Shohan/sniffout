-- 0002: everything after the lean test metro (Build Plan v0.1):
-- trainer claim flow and portal, ops panel, outcome reviews, check-ins, Pro billing,
-- pipeline steps 3-8, metro x format and cost pages, AI search test.

-- ---------------------------------------------------------------- ops users
create table ops_users (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  name       text not null,
  created_at timestamptz not null default now()
);
alter table ops_users enable row level security;

create or replace function is_ops() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from ops_users where user_id = auth.uid());
$$;

-- ---------------------------------------------------------------- trainers: profile extras and trainer edits
alter table trainers
  add column bio    text,
  add column photos text[] not null default '{}';   -- public URLs in the trainer-photos storage bucket (Pro)

grant select (bio, photos) on trainers to anon;

-- Which trainer columns a trainer may change is enforced by limit_trainer_columns() below.

-- Anything a trainer writes is marked as trainer-sourced and dated today; ops (service role) is unaffected.
create or replace function mark_trainer_source() returns trigger language plpgsql as $$
begin
  if coalesce(auth.role(), '') = 'authenticated' and not is_ops() then
    if tg_table_name = 'availability' then
      new.source := 'trainer';
      new.checked_in_at := now();
    elsif tg_table_name = 'credentials' then
      new.source := 'trainer';
      if new.status = 'verified' then new.status := 'submitted'; end if;
      new.verified_at := null;
      new.verified_by := null;
    elsif tg_table_name = 'methods' then
      new.source := 'trainer';
      new.declared_at := current_date;
    else
      new.source := 'trainer';
      new.verified_at := current_date;
    end if;
  end if;
  return new;
end $$;

create trigger prices_source       before insert or update on prices              for each row execute function mark_trainer_source();
create trigger formats_source      before insert or update on trainer_formats     for each row execute function mark_trainer_source();
create trigger specialties_source  before insert or update on trainer_specialties for each row execute function mark_trainer_source();
create trigger availability_source before insert or update on availability        for each row execute function mark_trainer_source();
create trigger credentials_source  before insert or update on credentials         for each row execute function mark_trainer_source();
create trigger methods_source      before insert or update on methods             for each row execute function mark_trainer_source();

-- Trainers may delete their own unverified credentials.
create policy "own delete" on credentials for delete using (owns_trainer(trainer_id) and status <> 'verified');

-- ---------------------------------------------------------------- claim flow
create type claim_method as enum ('email', 'website_code', 'phone');
create type claim_request_status as enum ('pending', 'approved', 'rejected');

create table claim_requests (
  id          uuid primary key default gen_random_uuid(),
  trainer_id  uuid not null references trainers(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  method      claim_method not null,
  code        text,                 -- website code to place on the trainer's site
  status      claim_request_status not null default 'pending',
  contact     text,                 -- phone number to call back, for the phone method
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  decided_by  text
);
create index claim_requests_status_idx on claim_requests (status, created_at);
alter table claim_requests enable row level security;
create policy "own read" on claim_requests for select using (user_id = auth.uid());

-- ---------------------------------------------------------------- matches: trainers report back
-- Trainers may only report back on their leads. Ops change matches through the ops API (service role).
revoke update on matches from authenticated;
grant update (trainer_replied_at, consult_happened, client_won) on matches to authenticated;
create policy "own update" on matches for update
  using (owns_trainer(trainer_id) and sent_at is not null)
  with check (owns_trainer(trainer_id));

-- Leads sent to a trainer this calendar month (free plan: up to 2).
create or replace function leads_this_month(tid uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from matches
  where trainer_id = tid and sent_at >= date_trunc('month', now());
$$;

-- Median hours from a lead being sent to the trainer's reply (ranking: response speed).
create or replace function median_reply_hours(tid uuid) returns double precision
language sql stable security definer set search_path = public as $$
  select percentile_cont(0.5) within group (order by extract(epoch from (trainer_replied_at - sent_at)) / 3600)
  from matches where trainer_id = tid and sent_at is not null and trainer_replied_at is not null;
$$;

-- ---------------------------------------------------------------- intakes: AI search test and ops
alter table intakes
  add column variant     text not null default 'plain' check (variant in ('plain', 'ai')),
  add column ops_note    text,
  add column replied_at  timestamptz;   -- when ops sent matches (or the "no match" reply)

-- Anonymous counts of intakes started, per day and variant, so the 50/50 test can compare completion.
create table intake_starts (
  day     date not null default current_date,
  variant text not null check (variant in ('plain', 'ai')),
  count   int  not null default 0,
  primary key (day, variant)
);
alter table intake_starts enable row level security;

create or replace function count_intake_start(v text) returns void
language sql security definer set search_path = public as $$
  insert into intake_starts (day, variant, count) values (current_date, v, 1)
  on conflict (day, variant) do update set count = intake_starts.count + 1;
$$;
revoke all on function count_intake_start(text) from public;
grant execute on function count_intake_start(text) to service_role;

-- ---------------------------------------------------------------- reviews: invitations and outcome requests
create type review_invite_kind as enum ('match', 'trainer');

-- One row per review link. 'match' links go to owners we matched (verified reviews);
-- 'trainer' links are the trainer's own invite link for past clients (invited reviews).
create table review_invites (
  id          uuid primary key default gen_random_uuid(),
  token       text not null unique default encode(gen_random_bytes(18), 'hex'),
  kind        review_invite_kind not null,
  trainer_id  uuid not null references trainers(id) on delete cascade,
  intake_id   uuid references intakes(id) on delete set null,
  email       text,
  due_on      date,             -- 30 and 90 days after the consult request
  sent_at     timestamptz,
  used_at     timestamptz,      -- match links are single use; trainer links stay open
  created_at  timestamptz not null default now()
);
create index review_invites_due_idx on review_invites (due_on) where sent_at is null;
alter table review_invites enable row level security;
create policy "own read" on review_invites for select using (kind = 'trainer' and owns_trainer(trainer_id));

-- Trainers read all reviews about themselves, pending ones included.
create policy "own read" on reviews for select using (owns_trainer(trainer_id));

-- ---------------------------------------------------------------- corrections and removals
create type trainer_request_kind as enum ('correction', 'removal');
create table trainer_requests (
  id          uuid primary key default gen_random_uuid(),
  trainer_id  uuid references trainers(id) on delete set null,
  kind        trainer_request_kind not null,
  name        text,
  email       text not null,
  message     text not null,
  status      text not null default 'open' check (status in ('open', 'done', 'rejected')),
  created_at  timestamptz not null default now(),
  done_at     timestamptz       -- handled within 2 business days (privacy rule 6)
);
alter table trainer_requests enable row level security;

-- ---------------------------------------------------------------- billing (Pro plan, Stripe)
create type subscription_status as enum ('none', 'active', 'past_due', 'canceled');
alter table trainer_accounts
  add column stripe_subscription_id text,
  add column subscription_status    subscription_status not null default 'none',
  add column current_period_end     timestamptz,
  add column billing_interval       text check (billing_interval in ('month', 'year'));

-- Pro trainers get a labelled "Featured" placement on browse pages only (never in matching).
create or replace function is_featured(t trainers) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from trainer_accounts a where a.trainer_id = t.id and a.plan = 'pro' and a.subscription_status = 'active');
$$;

create table stripe_events (
  id          text primary key,      -- Stripe event id, so webhooks are processed once
  type        text not null,
  received_at timestamptz not null default now()
);
alter table stripe_events enable row level security;

-- ---------------------------------------------------------------- pipeline steps 3-8
create type place_class as enum ('training', 'exclude', 'unsure');
alter table raw_places
  add column classification place_class,
  add column class_reason   text,
  add column is_franchise   boolean,
  add column franchise_tag  text,
  add column classified_at  timestamptz,
  add column crawled_at     timestamptz,
  add column extracted_at   timestamptz;

-- LLM extractions waiting for ops: each value carries the sentence it came from and a confidence.
create type extraction_status as enum ('pending', 'accepted', 'rejected');
create table extractions (
  id             uuid primary key default gen_random_uuid(),
  raw_place_id   uuid references raw_places(id) on delete cascade,
  trainer_id     uuid references trainers(id) on delete cascade,
  field          text not null,         -- formats | specialties | methods | credentials | prices | scorecard | years_in_business ...
  value          jsonb not null,
  evidence_quote text,
  source_url     text,
  confidence     numeric(3,2),
  model          text,
  status         extraction_status not null default 'pending',
  spot_checked   boolean not null default false,   -- part of the 10% quality sample
  spot_check_ok  boolean,
  created_at     timestamptz not null default now(),
  reviewed_at    timestamptz,
  reviewed_by    text
);
create index extractions_status_idx on extractions (status, trainer_id);
alter table extractions enable row level security;

create table pipeline_runs (
  id          bigint generated always as identity primary key,
  step        text not null,
  metro_slug  text,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  stats       jsonb not null default '{}'::jsonb,
  error       text
);
alter table pipeline_runs enable row level security;

-- Verification queue: draft trainers, most complete first (build plan, step 6).
create or replace view verification_queue with (security_invoker = true) as
select
  t.id, t.slug, t.business_name, m.slug as metro_slug, t.publish_status, t.claim_status,
  (t.phone is not null)::int + (t.website is not null)::int + (t.email is not null)::int
  + (exists (select 1 from trainer_formats f where f.trainer_id = t.id))::int
  + (exists (select 1 from trainer_specialties s where s.trainer_id = t.id))::int
  + (exists (select 1 from prices p where p.trainer_id = t.id))::int
  + (exists (select 1 from availability a where a.trainer_id = t.id))::int as completeness,
  (select count(*) from extractions e where e.trainer_id = t.id and e.status = 'pending') as pending_extractions,
  t.updated_at
from trainers t join metros m on m.id = t.metro_id
where t.publish_status = 'draft';

-- Can this profile go live? Name, area, at least one format and one specialty (build plan, step 7).
create or replace function publishable(tid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from trainers t
    where t.id = tid and t.business_name <> '' and t.base_area is not null
      and exists (select 1 from trainer_formats f where f.trainer_id = t.id)
      and exists (select 1 from trainer_specialties s where s.trainer_id = t.id)
  );
$$;

-- Ops edits with the audit method and person recorded (verification_log).
create or replace function ops_set_publish(tid uuid, status publish_status, who text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (is_ops() or auth.role() = 'service_role') then raise exception 'ops only'; end if;
  if status = 'published' and not publishable(tid) then
    raise exception 'Needs a name, an area, at least one format and one specialty before publishing';
  end if;
  perform set_config('app.verify_method', 'call', true);
  perform set_config('app.who', who, true);
  update trainers set publish_status = status where id = tid;
end $$;

-- ---------------------------------------------------------------- ops access through RLS
-- Ops sign in to the ops panel with Supabase Auth; these policies let them work without the service key.
do $$
declare t text;
begin
  foreach t in array array['trainers','trainer_formats','trainer_specialties','methods','credentials','prices',
    'availability','bt_scorecards','intakes','matches','reviews','trainer_accounts','pilots','verification_log',
    'raw_places','crawled_pages','claim_requests','review_invites','trainer_requests','extractions','pipeline_runs',
    'intake_starts','metros','ops_users']
  loop
    execute format('create policy "ops all" on %I for all using (is_ops()) with check (is_ops())', t);
  end loop;
end $$;
-- Trainers may edit only their contact details, area, radius, years, insurance, bio and photos.
-- A trigger rather than column grants, because ops sign in as `authenticated` too and need every column.
create or replace function limit_trainer_columns() returns trigger language plpgsql as $$
begin
  if coalesce(auth.role(), '') = 'authenticated' and not is_ops() then
    if new.slug is distinct from old.slug or new.metro_id is distinct from old.metro_id
       or new.claim_status is distinct from old.claim_status or new.publish_status is distinct from old.publish_status
       or new.google_place_id is distinct from old.google_place_id or new.franchise_tag is distinct from old.franchise_tag
       or new.field_sources is distinct from old.field_sources or new.business_name is distinct from old.business_name
       or new.training_main_job is distinct from old.training_main_job or new.base_point is distinct from old.base_point
       or new.address is distinct from old.address or new.is_home_business is distinct from old.is_home_business then
      raise exception 'Trainers cannot change this field; email us and ops will update it';
    end if;
  end if;
  return new;
end $$;
create trigger trainers_limit before update on trainers for each row execute function limit_trainer_columns();

-- ---------------------------------------------------------------- storage for Pro photos
insert into storage.buckets (id, name, public) values ('trainer-photos', 'trainer-photos', true)
on conflict (id) do nothing;
create policy "trainer photos upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'trainer-photos' and owns_trainer(((storage.foldername(name))[1])::uuid));
create policy "trainer photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'trainer-photos' and owns_trainer(((storage.foldername(name))[1])::uuid));

-- ---------------------------------------------------------------- computed coordinates for PostgREST
create or replace function lat(m metros)  returns double precision language sql stable as $$ select st_y(m.centre::geometry) $$;
create or replace function lng(m metros)  returns double precision language sql stable as $$ select st_x(m.centre::geometry) $$;
create or replace function lat(i intakes) returns double precision language sql stable as $$ select st_y(i.location::geometry) $$;
create or replace function lng(i intakes) returns double precision language sql stable as $$ select st_x(i.location::geometry) $$;

-- ---------------------------------------------------------------- outcome review requests
-- When a consult happens (reported by the trainer in the portal, or by ops), the owner gets review
-- links 30 and 90 days after their request (spec, MVP scope). Only for trainers actually consulted.
create or replace function schedule_review_invites() returns trigger
language plpgsql security definer set search_path = public as $$
declare i intakes;
begin
  if new.consult_happened is true and (old.consult_happened is distinct from true) then
    select * into i from intakes where id = new.intake_id;
    insert into review_invites (kind, trainer_id, intake_id, email, due_on)
    select 'match', new.trainer_id, i.id, i.owner_email, (i.created_at::date + d)
    from unnest(array[30, 90]) as d
    where not exists (
      select 1 from review_invites r where r.intake_id = i.id and r.trainer_id = new.trainer_id and r.due_on = i.created_at::date + d
    );
  end if;
  return new;
end $$;
create trigger matches_review_invites after update on matches for each row execute function schedule_review_invites();

-- ---------------------------------------------------------------- credential proof uploads (private)
alter table credentials add column proof_path text;   -- object path in the credential-proofs bucket
insert into storage.buckets (id, name, public) values ('credential-proofs', 'credential-proofs', false)
on conflict (id) do nothing;
create policy "credential proofs upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'credential-proofs' and owns_trainer(((storage.foldername(name))[1])::uuid));
create policy "credential proofs read" on storage.objects for select to authenticated
  using (bucket_id = 'credential-proofs' and (is_ops() or owns_trainer(((storage.foldername(name))[1])::uuid)));
