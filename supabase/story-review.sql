-- Apply to existing databases before deploying the reader submission workflow.
alter table public.articles
  drop constraint if exists articles_status_check,
  add constraint articles_status_check
    check (status in ('draft', 'pending_review', 'published', 'archived', 'removed'));
