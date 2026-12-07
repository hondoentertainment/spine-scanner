-- Scratch-database setup for supabase/tests/010_share_rls.sql.
-- Refuses to run when Supabase roles are already installed, so this file
-- cannot be applied to the hosted project.

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    raise exception 'refusing to run the share RLS harness on a Supabase database';
  end if;
end $$;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
end $$;

create schema if not exists auth;

create table if not exists auth.users (
  id uuid primary key
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

create table if not exists public.books (
  id text primary key,
  user_id uuid not null,
  title text not null default '',
  author text not null default '',
  cover_img text not null default '',
  notes text not null default '',
  shelf_ids text[] not null default '{}',
  loan jsonb
);

create table if not exists public.shelves (
  id text primary key,
  user_id uuid not null,
  name text not null default '',
  color text not null default '#6366f1'
);

alter table public.shelves enable row level security;
alter table public.shelves force row level security;

grant usage on schema public to anon, authenticated;
grant select on table public.shelves to authenticated;
revoke all on table public.books from public, anon, authenticated;
revoke all on table public.shelves from anon;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'shelves'
      and policyname = 'shelves_owner_select'
  ) then
    create policy shelves_owner_select
      on public.shelves
      for select
      to authenticated
      using ((select auth.uid()) = user_id);
  end if;
end $$;
