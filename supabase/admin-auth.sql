-- Run after schema.sql. The single row links the publishing profile to Supabase Auth.
begin;

create table if not exists public.gazette_admin (
  singleton boolean primary key default true check (singleton),
  auth_user_id uuid not null unique references auth.users(id) on delete cascade,
  profile_id text not null unique references public.profiles(id) on delete cascade
);

alter table public.gazette_admin enable row level security;
revoke all on table public.gazette_admin from public, anon, authenticated;

create or replace function public.daily_story_admin()
returns table (id text, byline text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, coalesce(nullif(p.display_name, ''), p.username)
  from public.gazette_admin as admin
  join auth.users as account on account.id = admin.auth_user_id
  join public.profiles as p on p.id = admin.profile_id
  where p.role = 'admin' and account.email_confirmed_at is not null;
$$;

revoke all on function public.daily_story_admin() from public, anon, authenticated;
grant execute on function public.daily_story_admin() to service_role;
grant select (id, slug), insert on public.articles to service_role;

commit;
