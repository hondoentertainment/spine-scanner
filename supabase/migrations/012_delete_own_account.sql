-- Self-service account deletion for a signed-in user.
--
-- The function takes no user id. It deletes only auth.uid(), then that
-- account's cloud rows. Another user's id cannot be supplied, and an
-- anonymous caller is rejected. Apply this file in the Supabase SQL editor
-- or with the CLI. Do not assume it has already been applied to production.
-- Safe to re-run.

create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  deleted integer;
begin
  if uid is null then
    raise exception 'not authenticated'
      using errcode = '28000';
  end if;

  -- Remove owned rows first so a database without ON DELETE CASCADE still
  -- drops the library. Missing newer tables are skipped.
  if to_regclass('public.share_links') is not null then
    delete from public.share_links where user_id = uid;
  end if;

  if to_regclass('public.want_to_read') is not null then
    delete from public.want_to_read where user_id = uid;
  end if;

  if to_regclass('public.books') is not null then
    delete from public.books where user_id = uid;
  end if;

  if to_regclass('public.shelves') is not null then
    delete from public.shelves where user_id = uid;
  end if;

  if to_regclass('public.profiles') is not null then
    delete from public.profiles where id = uid;
  end if;

  delete from auth.users where id = uid;
  get diagnostics deleted = row_count;
  if deleted <> 1 then
    raise exception 'account not found'
      using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;

comment on function public.delete_own_account() is
  'Deletes the signed-in user and that user''s cloud library. Uses auth.uid() only.';
