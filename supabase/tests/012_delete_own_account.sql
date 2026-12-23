-- Authorization checks for migration 012.
-- Run after the share RLS harness and 012, on a scratch database only.

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    raise exception 'refusing to run account-deletion checks on a Supabase database';
  end if;
end $$;

create table if not exists public.profiles (
  id uuid primary key,
  username text
);

grant select, insert, update, delete on table public.books to authenticated;
grant select, insert, update, delete on table public.profiles to authenticated;
grant select, insert, update, delete on table public.want_to_read to authenticated;
grant select, insert, update, delete on table public.share_links to authenticated;

delete from public.share_links;
delete from public.want_to_read;
delete from public.books;
delete from public.shelves;
delete from public.profiles;
delete from auth.users;

insert into auth.users (id) values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222');

insert into public.profiles (id, username) values
  ('11111111-1111-4111-8111-111111111111', 'owner'),
  ('22222222-2222-4222-8222-222222222222', 'other');

insert into public.shelves (id, user_id, name) values
  ('shelf-owner', '11111111-1111-4111-8111-111111111111', 'Owner shelf'),
  ('shelf-other', '22222222-2222-4222-8222-222222222222', 'Other shelf');

insert into public.books (id, user_id, title, author) values
  ('book-owner', '11111111-1111-4111-8111-111111111111', 'Owner Book', 'Owner Author'),
  ('book-other', '22222222-2222-4222-8222-222222222222', 'Other Book', 'Other Author');

insert into public.want_to_read (id, user_id, title, author, source) values
  ('want-owner', '11111111-1111-4111-8111-111111111111', 'Owner Want', 'Author', 'search'),
  ('want-other', '22222222-2222-4222-8222-222222222222', 'Other Want', 'Author', 'search');

insert into public.share_links (user_id, slug, target_type, shelf_id) values
  ('11111111-1111-4111-8111-111111111111', 'cccccccccccccccccccccccccccccccc', 'shelf', 'shelf-owner'),
  ('22222222-2222-4222-8222-222222222222', 'dddddddddddddddddddddddddddddddd', 'shelf', 'shelf-other');

-- Anonymous callers cannot execute the function.
do $$
begin
  begin
    set local role anon;
    perform public.delete_own_account();
    raise exception 'anon was allowed to delete an account';
  exception
    when insufficient_privilege then
      null;
    when others then
      if sqlerrm = 'anon was allowed to delete an account' then
        raise;
      end if;
      -- Any other failure is also acceptable so long as no row disappeared.
      null;
  end;
  reset role;
end $$;

do $$
begin
  if not exists (
    select 1 from auth.users where id = '11111111-1111-4111-8111-111111111111'
  ) then
    raise exception 'anon deleted a user';
  end if;
  if not exists (
    select 1 from public.books where id = 'book-owner'
  ) then
    raise exception 'anon deleted owner books';
  end if;
end $$;

-- A signed-in role with no user id cannot delete anyone.
do $$
begin
  begin
    set local role authenticated;
    perform set_config('request.jwt.claim.sub', '', true);
    perform public.delete_own_account();
    raise exception 'unauthenticated jwt deleted an account';
  exception
    when others then
      if sqlerrm = 'unauthenticated jwt deleted an account' then
        raise;
      end if;
  end;
  reset role;
end $$;

do $$
begin
  if (select count(*) from auth.users) <> 2 then
    raise exception 'missing jwt changed auth.users';
  end if;
end $$;

-- The signed-in owner can delete only their own account and rows.
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
select public.delete_own_account();
reset role;
select set_config('request.jwt.claim.sub', '', false);

do $$
begin
  if exists (
    select 1 from auth.users where id = '11111111-1111-4111-8111-111111111111'
  ) then
    raise exception 'owner account was not deleted';
  end if;
  if exists (select 1 from public.books where user_id = '11111111-1111-4111-8111-111111111111') then
    raise exception 'owner books were not deleted';
  end if;
  if exists (select 1 from public.shelves where user_id = '11111111-1111-4111-8111-111111111111') then
    raise exception 'owner shelves were not deleted';
  end if;
  if exists (select 1 from public.profiles where id = '11111111-1111-4111-8111-111111111111') then
    raise exception 'owner profile was not deleted';
  end if;
  if exists (select 1 from public.want_to_read where user_id = '11111111-1111-4111-8111-111111111111') then
    raise exception 'owner want-to-read rows were not deleted';
  end if;
  if exists (select 1 from public.share_links where user_id = '11111111-1111-4111-8111-111111111111') then
    raise exception 'owner share links were not deleted';
  end if;

  if not exists (
    select 1 from auth.users where id = '22222222-2222-4222-8222-222222222222'
  ) then
    raise exception 'another user account was deleted';
  end if;
  if not exists (select 1 from public.books where id = 'book-other') then
    raise exception 'another user''s books were deleted';
  end if;
  if not exists (select 1 from public.shelves where id = 'shelf-other') then
    raise exception 'another user''s shelves were deleted';
  end if;
  if not exists (select 1 from public.profiles where id = '22222222-2222-4222-8222-222222222222') then
    raise exception 'another user''s profile was deleted';
  end if;
  if not exists (select 1 from public.want_to_read where id = 'want-other') then
    raise exception 'another user''s want-to-read rows were deleted';
  end if;
  if not exists (
    select 1 from public.share_links where slug = 'dddddddddddddddddddddddddddddddd'
  ) then
    raise exception 'another user''s share links were deleted';
  end if;
end $$;
