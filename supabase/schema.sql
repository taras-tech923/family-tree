-- Family tree schema. Run once in Supabase: Dashboard → SQL Editor → New query → paste → Run.
-- Safe to re-run (it only creates what is missing and replaces policies/functions).
-- BEFORE RUNNING: put your family's emails in the INSERT at the bottom of section 1.

-- 1. Who is family --------------------------------------------------------------
-- Not readable by the app at all (RLS on, no policies). Only is_family() looks inside.
create table if not exists public.family_emails (
  email text primary key check (email = lower(email))
);
alter table public.family_emails enable row level security;
revoke all on public.family_emails from anon, authenticated;

insert into public.family_emails (email) values
  ('first.person@example.com'),
  ('second.person@example.com')
  -- , ('third.person@example.com')
on conflict do nothing;

create or replace function public.is_family()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.family_emails
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.is_family() from public, anon;
grant execute on function public.is_family() to authenticated;

-- 2. Data -------------------------------------------------------------------------
-- ids are made on the phone (time-based), so no sequence.
create table if not exists public.people (
  id         bigint primary key,
  name       text not null check (length(name) between 1 and 200),
  gender     text not null default '' check (gender in ('', 'm', 'f')),
  gen        integer not null default 0,           -- generation row in the drawing
  years      text not null default '',
  bio        text not null default '',
  photo_path text not null default '',             -- object name in the private "photos" bucket
  updated_at timestamptz not null default now()
);

create table if not exists public.partners (
  a bigint not null references public.people(id) on delete cascade,
  b bigint not null references public.people(id) on delete cascade,
  primary key (a, b),
  check (a < b)
);

create table if not exists public.parent_child (
  parent bigint not null references public.people(id) on delete cascade,
  child  bigint not null references public.people(id) on delete cascade,
  primary key (parent, child),
  check (parent <> child)
);
create index if not exists parent_child_child_idx on public.parent_child (child);
create index if not exists partners_b_idx on public.partners (b);

create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists people_touch on public.people;
create trigger people_touch before update on public.people
  for each row execute function public.touch_updated_at();

-- 3. Row Level Security: only signed-in family members, nobody else -------------
alter table public.people       enable row level security;
alter table public.partners     enable row level security;
alter table public.parent_child enable row level security;

revoke all on public.people, public.partners, public.parent_child from anon;
grant select, insert, update, delete on public.people, public.partners, public.parent_child to authenticated;

drop policy if exists family_all on public.people;
create policy family_all on public.people for all to authenticated
  using ((select public.is_family())) with check ((select public.is_family()));

drop policy if exists family_all on public.partners;
create policy family_all on public.partners for all to authenticated
  using ((select public.is_family())) with check ((select public.is_family()));

drop policy if exists family_all on public.parent_child;
create policy family_all on public.parent_child for all to authenticated
  using ((select public.is_family())) with check ((select public.is_family()));

-- 4. Photos: private bucket, ~480px JPEGs, family only ---------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 1048576, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 1048576, allowed_mime_types = array['image/jpeg'];

drop policy if exists "family photos" on storage.objects;
create policy "family photos" on storage.objects for all to authenticated
  using (bucket_id = 'photos' and (select public.is_family()))
  with check (bucket_id = 'photos' and (select public.is_family()));

-- 5. Keep-alive ping target ------------------------------------------------------
-- The GitHub Action calls this with the publishable key. It touches the database and returns 1; it reads no data.
create or replace function public.keepalive() returns integer
language sql stable set search_path = '' as $$ select 1 $$;
revoke all on function public.keepalive() from public;
grant execute on function public.keepalive() to anon, authenticated;
