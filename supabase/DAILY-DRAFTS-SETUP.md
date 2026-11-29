# Daily football publishing

This job publishes at most one football news article per UTC day. It uses OpenAI web search to find current reporting and requires valid citations from two different domains. The article includes a Wikimedia Commons photo with credit and license links, or a credited football illustration when no suitable photo is available. The job skips the day if it cannot produce a supported article.

Set up the [invited admin account](ADMIN-AUTH-SETUP.md) first. The job uses that account's blog profile automatically, including after username changes.

## 1. Deploy the Edge Function

From the repository root, sign in to Supabase and link this project if needed:

```powershell
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase functions deploy daily-news-drafts
```

## 2. Add private function secrets

In **Supabase Dashboard → Edge Functions → Secrets**, add:

- `OPENAI_API_KEY` — the OpenAI API key billed for daily article generation.
- `OPENAI_MODEL` — optional; defaults to `gpt-6.2-sol`. Choose a model enabled for your API project that supports the Responses API, web search, image search, and structured outputs.
- `DAILY_DRAFT_TOKEN` — a new random secret used only to authorize the scheduled function call. Generate one locally with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

Do not put these values in frontend code, the repository, or chat. Supabase supplies `SUPABASE_URL` and its server-side secret key to the function. OpenAI web search and model tokens are billed to your API account; check the [OpenAI API pricing](https://platform.openai.com/pricing) before enabling the schedule.

## 3. Schedule the daily run

Enable `pg_cron`, `pg_net`, and Vault under **Database → Extensions** if needed. In **Vault → Secrets**, add these three names:

- `daily_draft_url` — `https://YOUR_PROJECT_REF.supabase.co/functions/v1/daily-news-drafts`
- `daily_draft_apikey` — the project's public anon/publishable API key.
- `daily_draft_token` — the same private token used for `DAILY_DRAFT_TOKEN` above.

Run [`daily-drafts-cron.sql`](daily-drafts-cron.sql) once in **SQL Editor**. The scheduled run is at 04:40 UTC every day (08:40 in Mauritius). Supabase Cron records the call history; Edge Function logs show generation errors or days skipped for thin source material.

## 4. Find the published article

Each successful run posts directly to the front page under the configured admin byline. The editor can also see the article in **Account → My stories**. Retries use the date in the article ID and slug to prevent duplicate posts.
