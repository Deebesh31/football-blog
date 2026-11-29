# Transfer Wire setup

The Transfer Wire is a separate feed of structured player-transfer records from API-Football. It does not create or publish articles in `public.articles`.

## 1. Apply the transfer tables

In the Supabase Dashboard, open **SQL Editor**, paste in [`transfers.sql`](transfers.sql), and run it. This migration is additive and leaves existing articles and community data alone.

## 2. Get an API-Football key

Create an API-Football account and copy an API key from its dashboard. The Transfers endpoint is documented as updating several times a week, with one request per day recommended. API-Football lists transfers on its free plan; confirm its current quota and terms in the provider dashboard before launch.

## 3. Deploy the scheduled function

Install/use the Supabase CLI, sign in, and link this folder to your Supabase project:

```powershell
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase functions deploy sync-transfers
```

In **Supabase Dashboard → Edge Functions → Secrets**, add:

- `API_FOOTBALL_KEY` — your API-Football key.
- `TRANSFER_SYNC_TOKEN` — a new random token, generated locally with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

Use the same `TRANSFER_SYNC_TOKEN` value in the Vault setup below. Do not add either value to frontend code, Git, or a chat message.

## 4. Schedule the daily sync

Enable `pg_cron`, `pg_net`, and Vault under **Database → Extensions** if they are not already enabled. In **Vault → Secrets**, create these three named secrets:

- `transfer_sync_url` — `https://YOUR_PROJECT_REF.supabase.co/functions/v1/sync-transfers`
- `transfer_sync_apikey` — your project's public anon/publishable API key.
- `transfer_sync_token` — the same private token set as `TRANSFER_SYNC_TOKEN` in Edge Function Secrets.

Then run [`transfer-cron.sql`](transfer-cron.sql) once in Supabase SQL Editor. The schedule calls the function with the public project key plus the separate private token. The function checks the token itself, so the service-role key never needs to go into the Cron request queue.

The job runs daily at 04:30 UTC. Supabase Cron records its run history in the Dashboard. API-Football currently recommends at most one call per day for transfers, so the importer makes one upstream request per scheduled run.

## 5. See the updates

The homepage shows up to 12 transfer records dated within the last 180 days. After the first successful sync, refresh the homepage. The **Last data sync** label reports when the provider data was last fetched. The API key is only used by the Edge Function and never sent to site visitors.

If a function deploy or cron run fails, check **Edge Functions → Logs** and **Integrations → Cron** in Supabase. Existing articles are not changed by this feature.
