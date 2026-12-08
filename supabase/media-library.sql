begin;

create table if not exists public.newsroom_media_cycles (
  starts_on date primary key,
  ends_on date not null,
  credit_limit numeric(8,2) not null default 100 check (credit_limit between 0 and 100),
  exclude using gist (daterange(starts_on, ends_on) with &&),
  check (ends_on > starts_on)
);

create table if not exists public.newsroom_media_requests (
  id uuid primary key,
  created_by text references public.profiles(id) on delete set null,
  fixture_id text references public.matchday_fixtures(id),
  title text not null,
  prompt text not null,
  model text,
  estimated_credits numeric(8,2) check (estimated_credits between 0 and 100),
  actual_credits numeric(8,2) check (actual_credits between 0 and 100),
  cycle date references public.newsroom_media_cycles(starts_on),
  status text not null default 'pending' check (status in ('pending','approved','rejected','completed','failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reviewed_by text references public.profiles(id) on delete set null
);

create table if not exists public.newsroom_media_assets (
  id uuid primary key,
  request_id uuid unique references public.newsroom_media_requests(id),
  fixture_id text references public.matchday_fixtures(id),
  url text not null unique check (url like 'https://%' and split_part(split_part(url,'?',1),'#',1) ~* '\.(avif|webp|png|jpe?g)$'),
  title text not null,
  alt text not null,
  attribution text not null,
  license text not null,
  ai_generated boolean not null,
  created_at timestamptz not null default now()
);

create table if not exists public.newsroom_subscription_charges (
  id text primary key,
  charged_on date not null,
  credits numeric(8,2) not null check (credits > 0 and credits <= 100),
  description text not null
);

alter table public.newsroom_media_assets
  add column if not exists source_url text check (source_url like 'https://%'),
  add column if not exists license_url text check (license_url like 'https://%');

create or replace function public.newsroom_approve_media(request uuid, editor text)
returns text language plpgsql set search_path = '' as $$
declare
  plan public.newsroom_media_cycles%rowtype;
  asset_request public.newsroom_media_requests%rowtype;
  committed numeric;
begin
  select * into plan from public.newsroom_media_cycles
  where (now() at time zone 'UTC')::date >= starts_on and (now() at time zone 'UTC')::date < ends_on
  for update;
  if not found then return 'no_cycle'; end if;
  select * into asset_request from public.newsroom_media_requests where id=request for update;
  if not found or asset_request.status <> 'pending' then return 'not_pending'; end if;
  if asset_request.estimated_credits is null then return 'unknown_cost'; end if;
  select coalesce((select sum(case when status='approved' then estimated_credits else actual_credits end)
    from public.newsroom_media_requests where cycle=plan.starts_on),0)
    + coalesce((select sum(credits) from public.newsroom_subscription_charges
      where charged_on>=plan.starts_on and charged_on<plan.ends_on),0)
  into committed;
  if committed + asset_request.estimated_credits > plan.credit_limit then return 'budget_exhausted'; end if;
  update public.newsroom_media_requests set cycle=plan.starts_on, status='approved', reviewed_by=editor, updated_at=now()
  where id=request;
  return 'approved';
end;
$$;

alter table public.newsroom_media_cycles enable row level security;
alter table public.newsroom_media_requests enable row level security;
alter table public.newsroom_media_assets enable row level security;
alter table public.newsroom_subscription_charges enable row level security;
revoke all on table public.newsroom_media_cycles, public.newsroom_media_requests, public.newsroom_media_assets, public.newsroom_subscription_charges
  from public, anon, authenticated;
revoke all on function public.newsroom_approve_media(uuid,text) from public, anon, authenticated;

commit;
