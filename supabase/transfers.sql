-- Add the Transfer Wire without changing the existing articles or community data.
create table if not exists public.transfer_wire (
  id text primary key,
  player_id bigint,
  player_name text not null,
  from_team_id bigint,
  from_team_name text not null default '',
  to_team_id bigint,
  to_team_name text not null,
  transfer_date date not null,
  transfer_type text not null default '',
  transfer_fee text not null default '',
  source text not null default 'API-Football' check (source = 'API-Football'),
  updated_at timestamptz not null default now()
);
create index if not exists transfer_wire_date_idx on public.transfer_wire (transfer_date desc, updated_at desc);

create table if not exists public.transfer_wire_sync (
  id text primary key check (id = 'api-football'),
  last_success_at timestamptz not null,
  records_seen integer not null default 0 check (records_seen >= 0)
);

alter table public.transfer_wire enable row level security;
alter table public.transfer_wire_sync enable row level security;
revoke all on table public.transfer_wire, public.transfer_wire_sync from anon, authenticated;
grant select, insert, update, delete on table public.transfer_wire, public.transfer_wire_sync to service_role;
