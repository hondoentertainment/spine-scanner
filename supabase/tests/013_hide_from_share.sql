-- Hide-from-share checks for migration 013.
-- Run after rls_bootstrap.sql, migration 010, 010_share_rls.sql is not required,
-- then migration 013. Scratch database only.

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    raise exception 'refusing to run hide-from-share checks on a Supabase database';
  end if;
end $$;

delete from public.share_links;
delete from public.want_to_read;
delete from public.books;
delete from public.shelves;
delete from auth.users;

insert into auth.users (id) values
  ('11111111-1111-4111-8111-111111111111');

insert into public.shelves (id, user_id, name) values
  ('shelf-sf', '11111111-1111-4111-8111-111111111111', 'Sci-Fi');

insert into public.books (id, user_id, title, author, cover_img, notes, shelf_ids, hide_from_share) values
  (
    'book-dune',
    '11111111-1111-4111-8111-111111111111',
    'Dune',
    'Frank Herbert',
    'https://covers.example/dune.jpg',
    'E2E_PRIVATE_NOTE',
    array['shelf-sf'],
    false
  ),
  (
    'book-hidden',
    '11111111-1111-4111-8111-111111111111',
    'Hidden Shelf Title',
    'Private Author',
    'https://covers.example/hidden.jpg',
    'E2E_HIDDEN_NOTE',
    array['shelf-sf'],
    true
  );

insert into public.want_to_read (id, user_id, isbn, title, author, cover_img, source, hide_from_share) values
  (
    'want-messiah',
    '11111111-1111-4111-8111-111111111111',
    '9780441013593',
    'Dune Messiah',
    'Frank Herbert',
    'https://covers.example/messiah.jpg',
    'recommendation',
    false
  ),
  (
    'want-hidden',
    '11111111-1111-4111-8111-111111111111',
    '9780441569595',
    'Hidden Want Title',
    'William Gibson',
    'https://covers.example/neuro.jpg',
    'search',
    true
  );

insert into public.share_links (user_id, slug, target_type, shelf_id) values
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'shelf', 'shelf-sf'),
  ('11111111-1111-4111-8111-111111111111', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'want_to_read', null);

do $$
declare
  payload jsonb;
begin
  execute 'set local role anon';
  payload := public.get_public_share('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  execute 'reset role';

  if payload->>'found' is distinct from 'true' then
    raise exception 'active shelf slug was not readable after hide migration: %', payload;
  end if;
  if payload::text like '%Hidden Shelf Title%'
    or payload::text like '%Private Author%'
    or payload::text like '%E2E_HIDDEN_NOTE%'
    or payload::text like '%E2E_PRIVATE_NOTE%'
  then
    raise exception 'public shelf payload included a hidden book: %', payload;
  end if;
  if payload::text not like '%Dune%' or jsonb_array_length(payload->'books') is distinct from 1 then
    raise exception 'public shelf payload dropped the visible book or kept extras: %', payload;
  end if;

  execute 'set local role anon';
  payload := public.get_public_share('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  execute 'reset role';

  if payload::text like '%Hidden Want Title%' then
    raise exception 'public want-list payload included a hidden book: %', payload;
  end if;
  if payload::text not like '%Dune Messiah%' or jsonb_array_length(payload->'books') is distinct from 1 then
    raise exception 'public want-list payload dropped the visible book or kept extras: %', payload;
  end if;
end $$;
