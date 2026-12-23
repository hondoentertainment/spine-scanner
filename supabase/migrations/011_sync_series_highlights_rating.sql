-- Series, highlights, and star rating for cloud sync.
--
-- These fields already live on the device. Older cloud rows stay valid
-- because every column is nullable. A missing rating or series is unset,
-- not zero. Highlights are a text array to match the local string list.
-- Rating is a whole number from 1 to 5.
--
-- Apply this file in the Supabase SQL editor or with the CLI. Do not assume
-- it has already been applied to production.
-- Safe to re-run.

alter table public.books
  add column if not exists series_name text null,
  add column if not exists series_index double precision null,
  add column if not exists highlights text[] null,
  add column if not exists rating smallint null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'books_rating_range'
      and conrelid = 'public.books'::regclass
  ) then
    alter table public.books
      add constraint books_rating_range
      check (rating is null or (rating >= 1 and rating <= 5));
  end if;
end $$;
