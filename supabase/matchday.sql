begin;

create table if not exists public.matchday_competitions (
  id text primary key,
  provider text not null,
  provider_id integer not null check (provider_id > 0),
  name text not null,
  enabled boolean not null default false,
  priority integer not null default 0,
  season integer not null check (season between 1800 and 2200),
  fixtures_synced_at timestamptz,
  standings_synced_at timestamptz,
  unique (provider, provider_id)
);

create table if not exists public.matchday_seasons (
  competition_id text not null references public.matchday_competitions(id),
  year integer not null check (year between 1800 and 2200),
  standings jsonb not null default '[]',
  updated_at timestamptz,
  primary key (competition_id, year)
);

create table if not exists public.matchday_teams (
  id text primary key,
  provider text not null,
  provider_id integer not null check (provider_id > 0),
  name text not null,
  unique (provider, provider_id)
);

create table if not exists public.matchday_fixtures (
  id text primary key,
  provider text not null,
  provider_id integer not null check (provider_id > 0),
  competition_id text not null,
  season integer not null,
  home_id text not null references public.matchday_teams(id),
  away_id text not null references public.matchday_teams(id),
  kickoff_at timestamptz not null,
  status text not null check (status in ('scheduled', 'unconfirmed', 'delayed', 'postponed', 'live', 'half_time', 'extra_time', 'penalties', 'suspended', 'abandoned', 'cancelled', 'completed', 'awarded', 'unknown')),
  minute integer,
  stoppage integer,
  home_score integer,
  away_score integer,
  home_penalties integer,
  away_penalties integer,
  round text,
  venue text,
  referee text,
  featured boolean not null default false,
  events jsonb not null default '[]',
  lineups jsonb not null default '[]',
  team_stats jsonb not null default '[]',
  player_stats jsonb not null default '[]',
  updated_at timestamptz not null,
  details_at timestamptz,
  status_changed_at timestamptz not null default now(),
  unique (provider, provider_id),
  foreign key (competition_id, season) references public.matchday_seasons(competition_id, year),
  check (home_id <> away_id)
);
create index if not exists matchday_fixtures_kickoff on public.matchday_fixtures(kickoff_at, id);
create index if not exists matchday_fixtures_competition on public.matchday_fixtures(competition_id, kickoff_at);
create index if not exists matchday_fixtures_home on public.matchday_fixtures(home_id, kickoff_at);
create index if not exists matchday_fixtures_away on public.matchday_fixtures(away_id, kickoff_at);

alter table public.matchday_fixtures
  add column if not exists fixture_source_url text check (fixture_source_url like 'https://%'),
  add column if not exists result_source_url text check (result_source_url like 'https://%');

create sequence if not exists public.matchday_editorial_id as integer start with 1000;
revoke all on sequence public.matchday_editorial_id from public, anon, authenticated;

create unique index if not exists matchday_editorial_team_name on public.matchday_teams(lower(name)) where provider='gazette';
create unique index if not exists matchday_editorial_fixture_unique
  on public.matchday_fixtures(competition_id,home_id,away_id,kickoff_at) where provider='gazette';

create table if not exists public.matchday_status_history (
  id bigint generated always as identity primary key,
  fixture_id text not null references public.matchday_fixtures(id),
  status text not null,
  recorded_at timestamptz not null
);
create index if not exists matchday_status_history_fixture on public.matchday_status_history(fixture_id, recorded_at);

create or replace function public.matchday_record_status()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    new.status_changed_at = new.updated_at;
    insert into public.matchday_status_history (fixture_id, status, recorded_at)
    values (new.id, new.status, new.updated_at);
  end if;
  return new;
end;
$$;
-- The history row refers to the fixture, so enforce its foreign key at commit.
alter table public.matchday_status_history alter constraint matchday_status_history_fixture_id_fkey deferrable initially deferred;
drop trigger if exists matchday_record_status on public.matchday_fixtures;
create trigger matchday_record_status before insert or update of status on public.matchday_fixtures
for each row execute function public.matchday_record_status();

insert into public.matchday_competitions (id,provider,provider_id,name,priority,season,enabled)
select 'gazette-' || seed.id,'gazette',seed.id,seed.name,seed.priority,2026,true
from (values
  (1,'Premier League',20),
  (2,'UEFA Champions League',10),
  (3,'LaLiga',18),
  (4,'Serie A',16),
  (5,'Bundesliga',15),
  (6,'Ligue 1',14)
) as seed(id,name,priority)
where not exists (
  select 1 from public.matchday_competitions c where c.provider='gazette'
    and regexp_replace(lower(c.name),'[^a-z0-9]','','g') = regexp_replace(lower(seed.name),'[^a-z0-9]','','g')
)
on conflict do nothing;

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'matchday_competitions', 'matchday_seasons', 'matchday_teams', 'matchday_fixtures',
    'matchday_status_history'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from anon, authenticated, public', table_name);
  end loop;
end;
$$;
revoke all on function public.matchday_record_status() from public, anon, authenticated;

commit;
