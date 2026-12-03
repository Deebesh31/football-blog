-- Reuse the Daily Stories worker and Vault credentials. Updating the named
-- schedule replaces the legacy provider call and preserves cron history.

select cron.schedule(
  'transfer-wire-daily',
  '30 4 * * *',
  $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'daily_draft_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'daily_draft_apikey'),
      'x-draft-token', (select decrypted_secret from vault.decrypted_secrets where name = 'daily_draft_token')
    ),
    body := '{"desk":"transfer"}'::jsonb,
    timeout_milliseconds := 140000
  ) as request_id;
  $job$
);
