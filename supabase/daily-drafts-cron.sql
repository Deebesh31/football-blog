-- First create these three named secrets in Supabase Vault. See DAILY-DRAFTS-SETUP.md.
-- The private x-draft-token guards the function independently of the public API key.

-- Scheduling by name updates the existing job and preserves its run history.
select cron.schedule(
  'daily-football-draft',
  '40 4,9,14 * * *',
  $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'daily_draft_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'daily_draft_apikey'),
      'x-draft-token', (select decrypted_secret from vault.decrypted_secrets where name = 'daily_draft_token')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 140000
  ) as request_id;
  $job$
);
