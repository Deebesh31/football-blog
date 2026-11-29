-- Goalpost Gazette schema. Run in Supabase SQL Editor before starting the app.
-- Express connects using a private PostgreSQL connection string. The browser does not access these tables.

create table if not exists public.profiles (
  id text primary key,
  username text not null unique,
  password_hash text not null,
  role text not null default 'member' check (role in ('member', 'moderator', 'admin', 'reader')),
  display_name text not null default '',
  bio text not null default '',
  favourite_club text not null default '',
  avatar_url text not null default '',
  created_at timestamptz not null default now()
);
create unique index if not exists profiles_username_lower_idx on public.profiles (lower(username));

create table if not exists public.articles (
  id text primary key,
  title text not null check (char_length(title) between 1 and 140),
  subtitle text not null default '',
  content text not null,
  excerpt text not null default '',
  image_url text not null default '',
  image_alt text not null default '',
  author text not null,
  author_id text references public.profiles(id) on delete set null,
  timestamp text not null default '',
  category text not null default 'Football',
  tags text[] not null default '{}',
  slug text not null,
  status text not null default 'published' check (status in ('draft', 'pending_review', 'published', 'archived', 'removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz
);
create unique index if not exists articles_slug_unique_idx on public.articles (slug) where slug <> '';
create index if not exists articles_feed_idx on public.articles (status, published_at desc nulls last, created_at desc);
create index if not exists articles_author_idx on public.articles (author_id, updated_at desc);
create index if not exists articles_category_idx on public.articles (category, published_at desc nulls last);
create index if not exists articles_search_idx on public.articles using gin (
  to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(excerpt, '') || ' ' || coalesce(content, ''))
);

-- Provider transfer records are kept separate from member-authored articles.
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

create table if not exists public.article_likes (
  article_id text not null references public.articles(id) on delete cascade,
  user_id text not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (article_id, user_id)
);
create index if not exists article_likes_user_idx on public.article_likes (user_id, created_at desc);

create table if not exists public.bookmarks (
  article_id text not null references public.articles(id) on delete cascade,
  user_id text not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (article_id, user_id)
);
create index if not exists bookmarks_user_idx on public.bookmarks (user_id, created_at desc);

create table if not exists public.comments (
  id text primary key,
  article_id text not null references public.articles(id) on delete cascade,
  author_id text references public.profiles(id) on delete set null,
  author text not null,
  body text not null check (char_length(body) between 2 and 2000),
  status text not null default 'visible' check (status in ('visible', 'hidden')),
  parent_id text references public.comments(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists comments_article_idx on public.comments (article_id, created_at);
create index if not exists comments_author_idx on public.comments (author_id, created_at desc);

create table if not exists public.follows (
  follower_id text not null references public.profiles(id) on delete cascade,
  following_id text not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  check (follower_id <> following_id)
);
create index if not exists follows_target_idx on public.follows (following_id, created_at desc);

create table if not exists public.reports (
  id text primary key,
  reporter_id text references public.profiles(id) on delete set null,
  article_id text references public.articles(id) on delete set null,
  comment_id text references public.comments(id) on delete set null,
  reason text not null check (reason in ('spam', 'harassment', 'hate_speech', 'copyright', 'misleading', 'other')),
  details text not null default '',
  status text not null default 'open' check (status in ('open', 'reviewed', 'resolved', 'dismissed')),
  reviewed_by text references public.profiles(id) on delete set null,
  resolution text not null default '',
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  check (article_id is not null or comment_id is not null)
);
create index if not exists reports_queue_idx on public.reports (status, created_at);

create table if not exists public.notifications (
  id text primary key,
  user_id text not null references public.profiles(id) on delete cascade,
  kind text not null,
  message text not null,
  article_id text references public.articles(id) on delete cascade,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);

-- No browser role is granted direct access. The trusted Express server uses its private DB URL.
do $$
declare table_name text;
begin
  foreach table_name in array array['profiles','articles','transfer_wire','transfer_wire_sync','article_likes','bookmarks','comments','follows','reports','notifications'] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from anon, authenticated', table_name);
  end loop;
end $$;

grant select, insert, update, delete on table public.transfer_wire, public.transfer_wire_sync to service_role;
