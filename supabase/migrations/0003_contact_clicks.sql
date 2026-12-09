-- Profile contact clicks: an anonymous daily count per trainer of owners who tapped the phone number,
-- website or Google link on a profile. Those owners contact the trainer directly, so without this count
-- a client won through the site would never show up in the pilot numbers. No cookies, no personal data.
create table contact_clicks (
  day        date not null default current_date,
  trainer_id uuid not null references trainers(id) on delete cascade,
  kind       text not null check (kind in ('phone', 'website', 'google')),
  count      int  not null default 0,
  primary key (day, trainer_id, kind)
);
alter table contact_clicks enable row level security;
create policy "ops all" on contact_clicks for all using (is_ops()) with check (is_ops());

-- Counts only published trainers, so made-up slugs add nothing.
create or replace function count_contact_click(s text, k text) returns void
language sql security definer set search_path = public as $$
  insert into contact_clicks (day, trainer_id, kind, count)
  select current_date, t.id, k, 1 from trainers t
  where t.slug = s and t.publish_status = 'published' and k in ('phone', 'website', 'google')
  on conflict (day, trainer_id, kind) do update set count = contact_clicks.count + 1;
$$;
revoke all on function count_contact_click(text, text) from public;
grant execute on function count_contact_click(text, text) to service_role;
