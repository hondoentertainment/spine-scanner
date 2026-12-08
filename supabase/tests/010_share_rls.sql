-- RLS and privilege checks for migration 010.
-- Run after supabase/tests/rls_bootstrap.sql and the migration, on a scratch
-- database only. The bootstrap refuses to run when Supabase is installed.

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    raise exception 'refusing to run share RLS checks on a Supabase database';
  end if;
end $$;

delete from public.share_links;
delete from public.want_to_read;
delete from public.books;
delete from public.shelves;
delete from auth.users;

insert into auth.users (id) values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222');

insert into public.shelves (id, user_id, name) values
  ('shelf-sf', '11111111-1111-4111-8111-111111111111', 'Sci-Fi');

insert into public.books (id, user_id, title, author, cover_img, notes, shelf_ids, loan) values
  (
    'book-dune',
    '11111111-1111-4111-8111-111111111111',
    'Dune',
    'Frank Herbert',
    'https://covers.example/dune.jpg',
    'E2E_PRIVATE_NOTE',
    array['shelf-sf'],
    '{"borrowerName":"E2E_PRIVATE_BORROWER"}'::jsonb
  ),
  (
    'book-other-shelf',
    '11111111-1111-4111-8111-111111111111',
    'Not Shared Title',
    'Hidden Author',
    'javascript:alert(1)',
    'E2E_OTHER_NOTE',
    array['shelf-other'],
    null
  );

insert into public.want_to_read (id, user_id, isbn, title, author, cover_img, source) values
  (
    'want-messiah',
    '11111111-1111-4111-8111-111111111111',
    '9780441013593',
    'Dune Messiah',
    'Frank Herbert',
    'https://covers.example/messiah.jpg',
    'recommendation'
  ),
  (
    'want-other-user',
    '22222222-2222-4222-8222-222222222222',
    '9780441569595',
    'Other Reader Title',
    'William Gibson',
    'https://covers.example/neuro.jpg',
    'search'
  );

insert into public.share_links (user_id, slug, target_type, shelf_id) values
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'shelf', 'shelf-sf'),
  ('11111111-1111-4111-8111-111111111111', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'want_to_read', null);

do $$
declare
  forced boolean;
  definer boolean;
  search_path text;
begin
  select relrowsecurity and relforcerowsecurity into forced
  from pg_class
  where oid = 'public.want_to_read'::regclass;
  if not coalesce(forced, false) then
    raise exception 'want_to_read must enable and force row level security';
  end if;

  select relrowsecurity and relforcerowsecurity into forced
  from pg_class
  where oid = 'public.share_links'::regclass;
  if not coalesce(forced, false) then
    raise exception 'share_links must enable and force row level security';
  end if;

  if exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename in ('want_to_read', 'share_links')
      and roles && array['anon', 'public']::name[]
  ) then
    raise exception 'anon or public has a policy on want_to_read or share_links';
  end if;

  if (
    select count(*)
    from pg_policies
    where schemaname = 'public' and tablename = 'want_to_read'
  ) <> 4 or (
    select count(*)
    from pg_policies
    where schemaname = 'public' and tablename = 'share_links'
  ) <> 4 then
    raise exception 'expected four owner policies on want_to_read and on share_links';
  end if;

  if exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename in ('want_to_read', 'share_links')
      and not (roles = array['authenticated']::name[])
  ) then
    raise exception 'share policies must target authenticated only';
  end if;

  if has_table_privilege('anon', 'public.want_to_read', 'select')
    or has_table_privilege('anon', 'public.want_to_read', 'insert')
    or has_table_privilege('anon', 'public.share_links', 'select')
    or has_table_privilege('anon', 'public.share_links', 'update')
  then
    raise exception 'anon still has table privileges on share data';
  end if;

  if not has_table_privilege('authenticated', 'public.want_to_read', 'insert')
    or not has_table_privilege('authenticated', 'public.share_links', 'update')
  then
    raise exception 'authenticated owner is missing write privileges';
  end if;

  select prosecdef, proconfig::text
    into definer, search_path
  from pg_proc
  where oid = 'public.get_public_share(text)'::regprocedure;

  if not definer then
    raise exception 'get_public_share must be security definer';
  end if;
  if search_path is null or position('search_path=' in search_path) = 0 then
    raise exception 'get_public_share must pin search_path';
  end if;

  if not has_function_privilege('anon', 'public.get_public_share(text)', 'execute')
    or not has_function_privilege('authenticated', 'public.get_public_share(text)', 'execute')
  then
    raise exception 'anon and authenticated must be able to execute get_public_share';
  end if;
end $$;

do $$
declare
  payload jsonb;
  book jsonb;
  book_key text;
begin
  execute 'set local role anon';
  payload := public.get_public_share('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  execute 'reset role';

  if payload->>'found' is distinct from 'true' then
    raise exception 'active shelf slug was not readable: %', payload;
  end if;
  if payload->>'kind' is distinct from 'shelf' or payload->>'title' is distinct from 'Sci-Fi' then
    raise exception 'shelf share metadata mismatch: %', payload;
  end if;
  if payload::text like '%E2E_PRIVATE_NOTE%'
    or payload::text like '%E2E_PRIVATE_BORROWER%'
    or payload::text like '%E2E_OTHER_NOTE%'
    or payload::text like '%Not Shared Title%'
    or payload::text like '%javascript:%'
    or payload::text like '%11111111-1111-4111-8111-111111111111%'
  then
    raise exception 'public shelf payload leaked private data: %', payload;
  end if;
  if (payload->'books')::text not like '%Dune%' or (payload->'books')::text not like '%Frank Herbert%' then
    raise exception 'public shelf payload dropped the shared book: %', payload;
  end if;
  if jsonb_array_length(payload->'books') is distinct from 1 then
    raise exception 'shelf share returned the wrong number of books: %', payload;
  end if;

  for book in select value from jsonb_array_elements(payload->'books')
  loop
    for book_key in select jsonb_object_keys(book)
    loop
      if book_key not in ('title', 'author', 'coverImg') then
        raise exception 'unexpected public book field %', book_key;
      end if;
    end loop;
    if book->>'coverImg' is distinct from 'https://covers.example/dune.jpg' then
      raise exception 'https cover was not kept: %', book;
    end if;
  end loop;

  execute 'set local role anon';
  payload := public.get_public_share('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  execute 'reset role';

  if payload->>'title' is distinct from 'Want to read' then
    raise exception 'want-list share title mismatch: %', payload;
  end if;
  if payload::text like '%Other Reader Title%' or payload::text not like '%Dune Messiah%' then
    raise exception 'want-list share mixed readers: %', payload;
  end if;
  if jsonb_array_length(payload->'books') is distinct from 1 then
    raise exception 'want-list share book count: %', payload;
  end if;

  execute 'set local role anon';
  payload := public.get_public_share('short');
  execute 'reset role';
  if payload->>'found' is distinct from 'false' then
    raise exception 'short slug should not resolve: %', payload;
  end if;
end $$;

do $$
declare
  seen int;
begin
  perform set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
  execute 'set local role authenticated';
  select count(*) into seen from public.want_to_read where title = 'Dune Messiah';
  if seen <> 0 then
    execute 'reset role';
    raise exception 'another reader saw the owner want-to-read row';
  end if;
  select count(*) into seen from public.want_to_read where title = 'Other Reader Title';
  if seen <> 1 then
    execute 'reset role';
    raise exception 'a reader could not see their own want-to-read row (% )', seen;
  end if;
  select count(*) into seen from public.share_links;
  if seen <> 0 then
    execute 'reset role';
    raise exception 'another reader saw % share links', seen;
  end if;

  update public.share_links
    set revoked_at = now()
    where slug = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  get diagnostics seen = row_count;
  execute 'reset role';
  if seen <> 0 then
    raise exception 'another reader revoked a share link';
  end if;

  begin
    perform set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
    execute 'set local role authenticated';
    insert into public.share_links (user_id, slug, target_type, shelf_id)
    values (
      '11111111-1111-4111-8111-111111111111',
      'cccccccccccccccccccccccccccccccc',
      'shelf',
      'shelf-sf'
    );
    execute 'reset role';
    raise exception 'cross-user share insert was allowed';
  exception
    when insufficient_privilege or check_violation then
      execute 'reset role';
  end;
end $$;

do $$
declare
  still_active int;
  payload jsonb;
begin
  select count(*) into still_active
  from public.share_links
  where slug = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    and revoked_at is null;
  if still_active <> 1 then
    raise exception 'owner link was revoked by someone else';
  end if;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  execute 'set local role authenticated';
  update public.share_links
    set revoked_at = now()
    where slug = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  execute 'reset role';

  payload := public.get_public_share('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  if payload->>'found' is distinct from 'false' then
    raise exception 'revoked slug was still public: %', payload;
  end if;

  begin
    perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
    execute 'set local role authenticated';
    update public.share_links
      set slug = 'dddddddddddddddddddddddddddddddd'
      where slug = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    execute 'reset role';
    raise exception 'owner changed the slug';
  exception
    when others then
      execute 'reset role';
      if sqlerrm not like '%share links can only be revoked%' then
        raise;
      end if;
  end;

  begin
    perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
    execute 'set local role authenticated';
    update public.share_links
      set revoked_at = null
      where slug = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    execute 'reset role';
    raise exception 'owner reactivated a revoked link';
  exception
    when others then
      execute 'reset role';
      if sqlerrm not like '%revoked share links stay revoked%' then
        raise;
      end if;
  end;
end $$;

do $$
declare
  denied boolean := false;
begin
  execute 'set local role anon';
  begin
    perform count(*) from public.want_to_read;
  exception
    when insufficient_privilege then
      denied := true;
  end;
  execute 'reset role';
  if not denied then
    raise exception 'anon read of want_to_read was not denied';
  end if;

  denied := false;
  execute 'set local role anon';
  begin
    perform count(*) from public.share_links;
  exception
    when insufficient_privilege then
      denied := true;
  end;
  execute 'reset role';
  if not denied then
    raise exception 'anon read of share_links was not denied';
  end if;
end $$;
