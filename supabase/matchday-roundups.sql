begin;

insert into public.newsroom_subscription_charges (id,charged_on,credits,description) values
  ('higgsfield-a2b42022-7279-48bc-8d4b-1e69e248d178','2026-12-03',0.75,'Bundled Matchday editorial still')
on conflict do nothing;

create table if not exists public.matchday_editions (
  coverage_date date primary key,
  created_by text references public.profiles(id) on delete set null,
  media_request_id uuid unique references public.newsroom_media_requests(id),
  cover_asset_id uuid references public.newsroom_media_assets(id),
  created_at timestamptz not null default now()
);

create table if not exists public.matchday_midway_notes (
  fixture_id text primary key references public.matchday_fixtures(id),
  home_score integer not null check (home_score between 0 and 100),
  away_score integer not null check (away_score between 0 and 100),
  observed_at timestamptz not null,
  source_url text not null check (source_url like 'https://%'),
  note text not null default '' check (length(note) <= 500),
  editor_id text references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.matchday_fixtures
  add column if not exists result_note text check (length(result_note) <= 500);

alter table public.articles
  add column if not exists matchday_date date references public.matchday_editions(coverage_date),
  add column if not exists matchday_stage text check (matchday_stage in ('before','midway','after'));

alter table public.articles drop constraint if exists articles_matchday_roundup_pair;
alter table public.articles add constraint articles_matchday_roundup_pair
  check ((matchday_date is null and matchday_stage is null) or
    (matchday_date is not null and matchday_stage is not null and editorial_kind is not distinct from 'roundup'));

create unique index if not exists matchday_roundup_stage on public.articles(matchday_date,matchday_stage);

create or replace function public.matchday_check_roundup_review()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.matchday_stage is null then return new; end if;
  if new.status = 'published' and (tg_op = 'INSERT' or
    (old.status <> 'published' and (old.status <> 'pending_review' or new.reviewed_by is null))) then
    raise exception 'Matchday roundups require editorial review.' using errcode = '23514';
  end if;
  return new;
end;
$$;
drop trigger if exists matchday_roundup_review on public.articles;
create trigger matchday_roundup_review before insert or update on public.articles
for each row execute function public.matchday_check_roundup_review();

alter table public.matchday_editions enable row level security;
alter table public.matchday_midway_notes enable row level security;
revoke all on table public.matchday_editions, public.matchday_midway_notes from public, anon, authenticated;
revoke all on function public.matchday_check_roundup_review() from public, anon, authenticated;

commit;
