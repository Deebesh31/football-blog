begin;

alter table public.articles add column if not exists cover_details jsonb;
alter table public.articles drop constraint if exists articles_editorial_kind_check;
alter table public.articles add constraint articles_editorial_kind_check
  check (editorial_kind in ('daily_story','transfer_story','preview','match_report','analysis','predicted_lineup','roundup'));
alter table public.newsroom_generation_attempts drop constraint if exists newsroom_generation_attempts_kind_check;
alter table public.newsroom_generation_attempts add constraint newsroom_generation_attempts_kind_check
  check (kind in ('daily_story','transfer_story','preview','match_report','analysis'));

create table if not exists public.newsroom_story_covers (
  article_id text primary key references public.articles(id) on delete cascade,
  id uuid not null default gen_random_uuid() unique,
  brief text not null,
  state text not null default 'pending' check (state in ('pending','reserved','submitted','completed','failed')),
  job_id uuid unique,
  image bytea,
  mime text check (mime in ('image/jpeg','image/png','image/webp')),
  requested_at timestamptz not null default now()
);
alter table public.newsroom_story_covers enable row level security;
revoke all on public.newsroom_story_covers from public, anon, authenticated;

create index if not exists newsroom_archive_cover_key on public.articles ((cover_details->>'key'))
  where cover_details->>'key' is not null;

create or replace function public.newsroom_dedupe_story_cover()
returns trigger language plpgsql security definer set search_path = '' as $$
declare cover_key text := new.cover_details->>'key';
begin
  if cover_key is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('gazette-cover:' || cover_key,0));
  if exists (select 1 from public.articles where cover_details->>'key'=cover_key and id<>new.id) then
    new.image_url := '';
    new.image_alt := '';
    new.cover_details := jsonb_build_object('brief',new.cover_details->>'brief');
  end if;
  return new;
end;
$$;
drop trigger if exists newsroom_dedupe_story_cover on public.articles;
create trigger newsroom_dedupe_story_cover before insert or update of cover_details on public.articles
for each row execute function public.newsroom_dedupe_story_cover();
revoke all on function public.newsroom_dedupe_story_cover() from public, anon, authenticated;

create or replace function public.newsroom_enqueue_story_cover()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.source_kind = 'ai' and new.editorial_kind in ('daily_story','transfer_story')
    and new.status = 'pending_review' and coalesce(new.image_url,'') = ''
    and new.cover_details->>'brief' is not null then
    insert into public.newsroom_story_covers(article_id,brief)
    values (new.id,left(new.cover_details->>'brief',650)) on conflict (article_id) do nothing;
  end if;
  return new;
end;
$$;
drop trigger if exists newsroom_enqueue_story_cover on public.articles;
create trigger newsroom_enqueue_story_cover after insert on public.articles
for each row execute function public.newsroom_enqueue_story_cover();
revoke all on function public.newsroom_enqueue_story_cover() from public, anon, authenticated;

create or replace function public.newsroom_claim_transfer(slot_key text, attempt_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare accepted uuid;
begin
  if slot_key !~ '^transfer-wire-[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
  insert into public.newsroom_generation_attempts (id,item_key,kind)
  values (attempt_id,slot_key,'transfer_story') on conflict (item_key,kind) do nothing returning id into accepted;
  return accepted is not null;
end;
$$;

create or replace function public.newsroom_finish_daily(attempt_id uuid, outcome text, billed_input integer, billed_output integer)
returns void language sql set search_path = '' security definer as $$
  update public.newsroom_generation_attempts
  set state=outcome, completed_at=statement_timestamp(), input_tokens=billed_input, output_tokens=billed_output
  where id=attempt_id and kind in ('daily_story','transfer_story') and state='running' and outcome in ('complete','failed','skipped');
$$;
revoke all on function public.newsroom_claim_transfer(text,uuid) from public, anon, authenticated;
grant execute on function public.newsroom_claim_transfer(text,uuid) to service_role;
grant select (image_url,cover_details) on public.articles to service_role;

notify pgrst, 'reload schema';
commit;
