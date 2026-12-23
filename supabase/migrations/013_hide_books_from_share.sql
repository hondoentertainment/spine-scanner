-- Per-book hide for public share links.
--
-- Open PR #192 uses 011. Another Wave 3 change may use 012. This file is 013
-- so those numbers stay free.
--
-- Apply after 010_want_to_read_and_share_links.sql. Safe to re-run.
-- Do not assume production has this file yet. Until it is applied:
--   * get_public_share stays the 010 function, so existing links keep working
--     for libraries that have not hidden a book.
--   * The app must not strip hide_from_share on write when a book is hidden.
--     If the column is missing, hiding fails closed: the public link is
--     revoked rather than left publishing a book the owner marked hidden.
--
-- Public reads still go only through get_public_share. Hidden rows are
-- omitted there. The JSON body stays title, author, and https cover.

alter table public.books
  add column if not exists hide_from_share boolean not null default false;

alter table public.want_to_read
  add column if not exists hide_from_share boolean not null default false;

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
    where wanted.user_id = link_user
      and wanted.hide_from_share is not true;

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
    and link_shelf = any(book.shelf_ids)
    and book.hide_from_share is not true;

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
  'Read-only public catalog for one active share slug. Omits books hidden from share links. Returns title, author, and https cover only.';
