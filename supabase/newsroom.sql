begin;

alter table public.articles
  add column if not exists source_kind text not null default 'community'
    check (source_kind in ('community', 'staff', 'ai')),
  add column if not exists editorial_kind text
    check (editorial_kind in ('daily_story', 'preview', 'match_report', 'analysis', 'predicted_lineup', 'roundup')),
  add column if not exists fixture_id text references public.matchday_fixtures(id),
  add column if not exists evidence jsonb not null default '[]',
  add column if not exists reviewed_by text references public.profiles(id);

update public.articles set source_kind = 'ai', editorial_kind = 'daily_story'
where source_kind <> 'ai' and id ~ '^daily-football-draft-[0-9]{4}-[0-9]{2}-[0-9]{2}(-[0-9]{2})?$'
  and slug = id and tags @> array['Daily news']::text[];
update public.articles a set source_kind = 'staff'
where source_kind = 'community'
  and exists (select 1 from public.gazette_admin ga where ga.profile_id = a.author_id);

create index if not exists newsroom_published on public.articles(editorial_kind, published_at desc) where status = 'published';
create index if not exists newsroom_fixture_published on public.articles(fixture_id, published_at desc)
  where status = 'published' and fixture_id is not null;
create unique index if not exists newsroom_fixture_draft on public.articles(fixture_id, editorial_kind)
  where fixture_id is not null and source_kind = 'ai';

create table if not exists public.newsroom_team_news (
  id uuid primary key,
  fixture_id text not null references public.matchday_fixtures(id),
  team_id text not null references public.matchday_teams(id),
  editor_id text references public.profiles(id) on delete set null,
  headline text not null check (length(headline) between 5 and 160),
  detail text not null check (length(detail) between 5 and 1000),
  confidence text not null check (confidence in ('confirmed','reported','unverified')),
  source_url text not null check (source_url like 'https://%'),
  reported_at timestamptz not null,
  added_at timestamptz not null default now(),
  withdrawn_at timestamptz
);
create index if not exists newsroom_team_news_fixture on public.newsroom_team_news(fixture_id, reported_at desc)
  where withdrawn_at is null;
alter table public.newsroom_team_news enable row level security;
revoke all on public.newsroom_team_news from public, anon, authenticated;

create table if not exists public.newsroom_automation (
  singleton boolean primary key default true check (singleton),
  daily_enabled boolean not null default false,
  fixture_enabled boolean not null default false,
  fixture_daily_limit integer not null default 0 check (fixture_daily_limit between 0 and 8)
);
insert into public.newsroom_automation (singleton) values (true) on conflict do nothing;

create table if not exists public.newsroom_generation_attempts (
  id uuid primary key,
  item_key text not null,
  kind text not null check (kind in ('daily_story','preview','match_report','analysis')),
  state text not null default 'running' check (state in ('running','complete','failed','skipped')),
  started_at timestamptz not null default statement_timestamp(),
  completed_at timestamptz,
  input_tokens integer,
  output_tokens integer,
  failure text,
  unique (item_key,kind)
);
create index if not exists newsroom_generation_time on public.newsroom_generation_attempts(kind,started_at desc);

create or replace function public.newsroom_claim_daily(slot_key text, attempt_id uuid)
returns boolean language plpgsql set search_path = '' security definer as $$
declare accepted uuid;
begin
  if slot_key !~ '^daily-football-draft-[0-9]{4}-[0-9]{2}-[0-9]{2}-(04|09|14)$'
    or not exists (select 1 from public.newsroom_automation where daily_enabled) then return false; end if;
  insert into public.newsroom_generation_attempts (id,item_key,kind)
  values (attempt_id,slot_key,'daily_story') on conflict (item_key,kind) do nothing returning id into accepted;
  return accepted is not null;
end;
$$;

create or replace function public.newsroom_finish_daily(attempt_id uuid, outcome text, billed_input integer, billed_output integer)
returns void language sql set search_path = '' security definer as $$
  update public.newsroom_generation_attempts
  set state=outcome, completed_at=statement_timestamp(), input_tokens=billed_input, output_tokens=billed_output
  where id=attempt_id and kind='daily_story' and state='running' and outcome in ('complete','failed','skipped');
$$;

alter table public.newsroom_automation enable row level security;
alter table public.newsroom_generation_attempts enable row level security;
revoke all on table public.newsroom_automation, public.newsroom_generation_attempts from public, anon, authenticated;
revoke all on function public.newsroom_claim_daily(text,uuid), public.newsroom_finish_daily(uuid,text,integer,integer)
  from public, anon, authenticated;
grant execute on function public.newsroom_claim_daily(text,uuid), public.newsroom_finish_daily(uuid,text,integer,integer) to service_role;

create table if not exists public.newsroom_article_versions (
  id bigint generated always as identity primary key,
  article_id text not null,
  editor_id text,
  recorded_at timestamptz not null default statement_timestamp(),
  status text not null,
  revision jsonb not null
);
create index if not exists newsroom_article_versions_lookup on public.newsroom_article_versions(article_id, recorded_at desc);

create or replace function public.newsroom_article_review()
returns trigger language plpgsql security definer set search_path = '' as $$
declare scheduled_publication boolean := false;
begin
  if tg_op = 'INSERT' and new.id ~ '^daily-football-draft-[0-9]{4}-[0-9]{2}-[0-9]{2}(-[0-9]{2})?$'
    and new.slug = new.id and new.tags @> array['Daily news']::text[] then
    new.source_kind = 'ai';
    new.editorial_kind = 'daily_story';
    if new.id ~ '^daily-football-draft-[0-9]{4}-[0-9]{2}-[0-9]{2}-(04|09|14)$'
      and new.published_at is not null and jsonb_typeof(new.evidence) = 'array'
      and exists (select 1 from public.newsroom_automation where daily_enabled)
      and exists (select 1 from public.gazette_admin where profile_id=new.author_id)
      and exists (select 1 from public.newsroom_generation_attempts
        where item_key=new.id and kind='daily_story' and state='running') then
      select count(distinct lower(substring(source->>'url' from '^https://(?:www\.)?([^/:?#]+)'))) >= 2
      into scheduled_publication
      from jsonb_array_elements(new.evidence) as cited(source);
    end if;
  end if;
  if tg_op = 'INSERT' and new.source_kind = 'community' and exists
    (select 1 from public.gazette_admin where profile_id = new.author_id) then
    new.source_kind = 'staff';
  end if;
  if new.source_kind <> 'ai' and to_jsonb(new)->>'matchday_stage' is null then return new; end if;
  if new.source_kind = 'ai' and new.status = 'published'
    and not scheduled_publication and (tg_op = 'INSERT' or (old.status <> 'published' and
      (old.status <> 'pending_review' or new.reviewed_by is null))) then
    raise exception 'Submit this story to the editorial queue before publishing.' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and old.status is not distinct from new.status
    and old.title is not distinct from new.title and old.content is not distinct from new.content
    and old.subtitle is not distinct from new.subtitle and old.excerpt is not distinct from new.excerpt
    and old.image_url is not distinct from new.image_url and old.image_alt is not distinct from new.image_alt
    and old.category is not distinct from new.category then return new; end if;
  insert into public.newsroom_article_versions (article_id, editor_id, status, revision)
  values (new.id, coalesce(new.reviewed_by, case when tg_op = 'UPDATE' then new.author_id end),
    new.status, jsonb_build_object('title', new.title, 'subtitle', new.subtitle, 'content', new.content,
      'category', new.category, 'excerpt', new.excerpt, 'image_url', new.image_url, 'image_alt', new.image_alt,
      'evidence', new.evidence, 'published_at', new.published_at));
  return new;
end;
$$;
drop trigger if exists newsroom_review_guard on public.articles;
create trigger newsroom_review_guard before insert or update on public.articles
for each row execute function public.newsroom_article_review();

alter table public.newsroom_article_versions enable row level security;
revoke all on public.newsroom_article_versions from public, anon, authenticated;
revoke all on function public.newsroom_article_review() from public, anon, authenticated;
grant insert on public.newsroom_article_versions to service_role;
grant usage on sequence public.newsroom_article_versions_id_seq to service_role;
grant select (id, slug, title, created_at, evidence) on public.articles to service_role;

commit;
