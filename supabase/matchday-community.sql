begin;

create table if not exists public.matchday_favourites (
  user_id text not null references public.profiles(id) on delete cascade,
  team_id text not null references public.matchday_teams(id),
  primary key (user_id, team_id)
);
create table if not exists public.matchday_predictions (
  fixture_id text not null references public.matchday_fixtures(id),
  user_id text not null references public.profiles(id) on delete cascade,
  home_score integer not null check (home_score between 0 and 30),
  away_score integer not null check (away_score between 0 and 30),
  updated_at timestamptz not null default now(),
  primary key (fixture_id, user_id)
);
create table if not exists public.matchday_player_votes (
  fixture_id text not null references public.matchday_fixtures(id),
  user_id text not null references public.profiles(id) on delete cascade,
  player_id text not null,
  primary key (fixture_id, user_id)
);
create table if not exists public.matchday_comments (
  id uuid primary key,
  fixture_id text not null references public.matchday_fixtures(id),
  user_id text not null references public.profiles(id) on delete cascade,
  body text not null check (length(body) between 2 and 2000),
  visible boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists matchday_comments_fixture on public.matchday_comments(fixture_id, created_at desc) where visible;
create table if not exists public.matchday_comment_reports (
  comment_id uuid not null references public.matchday_comments(id),
  user_id text not null references public.profiles(id) on delete cascade,
  primary key (comment_id, user_id)
);

do $$
declare table_name text;
begin
  foreach table_name in array array['matchday_favourites', 'matchday_predictions',
    'matchday_player_votes', 'matchday_comments', 'matchday_comment_reports'] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from anon, authenticated, public', table_name);
  end loop;
end;
$$;

commit;
