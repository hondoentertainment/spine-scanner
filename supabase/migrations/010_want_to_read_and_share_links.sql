-- Want-to-read list (books the owner does not own yet) and opt-in share links.
--
-- Public reads do not use table policies. Anon has no privileges on these
-- tables. A revoked-or-missing slug returns nothing. An active slug is read
-- only through public.get_public_share, which returns title, author, and an
-- https cover. Notes, loans, locations, and account ids are not selected.
--
-- Writes are owner-only. Apply this file in the Supabase SQL editor or with
-- the CLI. Do not assume it has already been applied to production.
-- Safe to re-run.

create table if not exists public.want_to_read (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  isbn text not null default '',
  title text not null,
  author text not null default '',
  cover_img text not null default '',
  page_count integer not null default 0,
  series_name text not null default '',
  source text not null default 'search',
  added_at timestamptz not null default now(),
  constraint want_to_read_title_present check (char_length(btrim(title)) > 0),
  constraint want_to_read_source_known check (source in ('search', 'isbn', 'recommendation')),
  constraint want_to_read_page_count_nonnegative check (page_count >= 0)
);

create index if not exists want_to_read_user_id_idx on public.want_to_read (user_id);

create table if not exists public.share_links (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  slug text not null,
  target_type text not null,
  shelf_id text,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  constraint share_links_slug_format check (slug ~ '^[0-9a-f]{32}$'),
  constraint share_links_target_known check (target_type in ('shelf', 'want_to_read')),
  constraint share_links_target_shape check (
    (target_type = 'shelf' and shelf_id is not null)
    or (target_type = 'want_to_read' and shelf_id is null)
  )
);

create unique index if not exists share_links_slug_key on public.share_links (slug);
create index if not exists share_links_user_id_idx on public.share_links (user_id);

create unique index if not exists share_links_one_active_shelf_idx
  on public.share_links (user_id, shelf_id)
  where revoked_at is null and target_type = 'shelf';

create unique index if not exists share_links_one_active_want_idx
  on public.share_links (user_id)
  where revoked_at is null and target_type = 'want_to_read';

alter table public.want_to_read enable row level security;
alter table public.share_links enable row level security;
alter table public.want_to_read force row level security;
alter table public.share_links force row level security;

revoke all on table public.want_to_read from public, anon;
revoke all on table public.share_links from public, anon;
grant select, insert, update, delete on table public.want_to_read to authenticated;
grant select, insert, update, delete on table public.share_links to authenticated;

do $$
begin
  if to_regclass('public.share_links_id_seq') is not null then
    execute 'revoke all on sequence public.share_links_id_seq from public, anon';
    execute 'grant usage, select on sequence public.share_links_id_seq to authenticated';
  end if;
end $$;

-- Owner policies. auth.uid() is wrapped in a scalar subquery so it is planned once.
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'want_to_read' and policyname = 'want_to_read_owner_select'
  ) then
    create policy want_to_read_owner_select
      on public.want_to_read
      for select
      to authenticated
      using ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'want_to_read' and policyname = 'want_to_read_owner_insert'
  ) then
    create policy want_to_read_owner_insert
      on public.want_to_read
      for insert
      to authenticated
      with check ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'want_to_read' and policyname = 'want_to_read_owner_update'
  ) then
    create policy want_to_read_owner_update
      on public.want_to_read
      for update
      to authenticated
      using ((select auth.uid()) = user_id)
      with check ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'want_to_read' and policyname = 'want_to_read_owner_delete'
  ) then
    create policy want_to_read_owner_delete
      on public.want_to_read
      for delete
      to authenticated
      using ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'share_links' and policyname = 'share_links_owner_select'
  ) then
    create policy share_links_owner_select
      on public.share_links
      for select
      to authenticated
      using ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'share_links' and policyname = 'share_links_owner_insert'
  ) then
    create policy share_links_owner_insert
      on public.share_links
      for insert
      to authenticated
      with check (
        (select auth.uid()) = user_id
        and (
          (target_type = 'want_to_read' and shelf_id is null)
          or (
            target_type = 'shelf'
            and shelf_id is not null
            and exists (
              select 1
              from public.shelves as owned_shelf
              where owned_shelf.id = shelf_id
                and owned_shelf.user_id = (select auth.uid())
            )
          )
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'share_links' and policyname = 'share_links_owner_update'
  ) then
    create policy share_links_owner_update
      on public.share_links
      for update
      to authenticated
      using ((select auth.uid()) = user_id)
      with check ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'share_links' and policyname = 'share_links_owner_delete'
  ) then
    create policy share_links_owner_delete
      on public.share_links
      for delete
      to authenticated
      using ((select auth.uid()) = user_id);
  end if;
end $$;

-- Owners may set revoked_at and nothing else. A revoked link stays revoked,
-- so the old slug cannot be switched back on.
create or replace function public.share_links_guard_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
    or new.user_id is distinct from old.user_id
    or new.slug is distinct from old.slug
    or new.target_type is distinct from old.target_type
    or new.shelf_id is distinct from old.shelf_id
    or new.created_at is distinct from old.created_at
  then
    raise exception 'share links can only be revoked';
  end if;

  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
    raise exception 'revoked share links stay revoked';
  end if;

  return new;
end;
$$;

drop trigger if exists share_links_guard_update on public.share_links;
create trigger share_links_guard_update
  before update on public.share_links
  for each row
  execute function public.share_links_guard_update();

revoke all on function public.share_links_guard_update() from public, anon;
grant execute on function public.share_links_guard_update() to authenticated;

-- Anonymous readers call this with a slug. It is security definer because
-- anon cannot select the underlying rows. There is no auth.uid() check:
-- the unguessable slug is the credential, and the body returns only the
-- public fields for that one active link.
create or replace function public.get_public_share(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  link_user uuid;
  link_target text;
  link_shelf text;
  share_title text;
  share_books jsonb;
begin
  if p_slug is null or p_slug !~ '^[0-9a-f]{32}$' then
    return pg_catalog.jsonb_build_object('found', false);
  end if;

  select share.user_id, share.target_type, share.shelf_id
    into link_user, link_target, link_shelf
  from public.share_links as share
  where share.slug = p_slug
    and share.revoked_at is null;

  if link_user is null then
    return pg_catalog.jsonb_build_object('found', false);
  end if;

  if link_target = 'want_to_read' then
    select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'title', wanted.title,
        'author', wanted.author,
        'coverImg', case
          when wanted.cover_img like 'https://%' then wanted.cover_img
          else ''
        end
      )
      order by wanted.added_at desc, wanted.title
    )
      into share_books
    from public.want_to_read as wanted
    where wanted.user_id = link_user;

    return pg_catalog.jsonb_build_object(
      'found', true,
      'kind', 'want_to_read',
      'title', 'Want to read',
      'books', coalesce(share_books, '[]'::jsonb)
    );
  end if;

  select shelf.name
    into share_title
  from public.shelves as shelf
  where shelf.id = link_shelf
    and shelf.user_id = link_user;

  select pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'title', book.title,
      'author', book.author,
      'coverImg', case
        when book.cover_img like 'https://%' then book.cover_img
        else ''
      end
    )
    order by book.title
  )
    into share_books
  from public.books as book
  where book.user_id = link_user
    and link_shelf = any(book.shelf_ids);

  return pg_catalog.jsonb_build_object(
    'found', true,
    'kind', 'shelf',
    'title', coalesce(nullif(btrim(share_title), ''), 'Shared shelf'),
    'books', coalesce(share_books, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_public_share(text) from public;
grant execute on function public.get_public_share(text) to anon, authenticated;

comment on function public.get_public_share(text) is
  'Read-only public catalog for one active share slug. Returns title, author, and https cover only.';
