-- First add three named secrets in Supabase Vault. See TRANSFER-WIRE-SETUP.md.
-- The apikey is the public anon/publishable key; x-sync-token authenticates this
-- specific function call without placing the service-role key in pg_net's queue.

select cron.schedule(
  'transfer-wire-daily',
  '30 4 * * *',
  $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'transfer_sync_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'transfer_sync_apikey'),
      'x-sync-token', (select decrypted_secret from vault.decrypted_secrets where name = 'transfer_sync_token')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  ) as request_id;
  $job$
);
