# Daily Stories newsroom

This job can prepare up to three football news drafts per day. It uses OpenAI web search to find current reporting and requires citations from two domains. Drafts have a credited Wikimedia Commons cover and enter the editorial review queue. A scheduled slot is skipped if the job cannot produce a supported, sufficiently distinct article.

Set up the [invited admin account](ADMIN-AUTH-SETUP.md) and apply [the matchday and newsroom migrations](../MATCHDAY-IMPLEMENTATION.md) first. The database guard requires review for future AI drafts, including requests using the original automation ID format. During a production cutover, pause the legacy job before applying the newsroom migration to avoid billable generations from the old function.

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
- `OPENAI_MODEL` — set this to `gpt-6-luna` for the low-cost, high-volume configuration. If omitted, the function defaults to `gpt-6-luna`. Choose a model enabled for your API project that supports the Responses API, web search, image search, and structured outputs.
- `DAILY_DRAFT_TOKEN` — a new random secret used only to authorize the scheduled function call. Generate one locally with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

Do not put these values in frontend code, the repository, or chat. Supabase supplies `SUPABASE_URL` and its server-side secret key to the function. OpenAI web search and model tokens are billed to your API account; check the [OpenAI API pricing](https://platform.openai.com/pricing) before enabling the schedule.

## 3. Schedule three daily runs

Enable `pg_cron`, `pg_net`, and Vault under **Database → Extensions** if needed. In **Vault → Secrets**, add these three names:

- `daily_draft_url` — `https://YOUR_PROJECT_REF.supabase.co/functions/v1/daily-news-drafts`
- `daily_draft_apikey` — the project's public anon/publishable API key.
- `daily_draft_token` — the same private token used for `DAILY_DRAFT_TOKEN` above.

After deploying the function, run [`daily-drafts-cron.sql`](daily-drafts-cron.sql) in **SQL Editor**. It schedules 04:40, 09:40, and 14:40 UTC (08:40, 13:40, and 18:40 in Mauritius). When spending is authorized, enable **Generate Daily Stories drafts** in the Editorial Control Centre. Each slot can make one generation attempt and at most two web searches. At $0.01 per search, 90 slots using both searches would cost $1.80 in search fees for a 30-day month. Model tokens are billed separately. The Editorial Control Centre records generation attempts and reported token usage.

## 4. Review and publish a draft

Open **Account → Review submissions** to inspect citations, edit a draft, return it for revision, or approve and publish it. Approved articles appear under the editor’s byline in Daily Stories and the homepage feed. Existing published stories retain their URLs. Slot reservations stay recorded even if a process stops after making a billable request, so a retry cannot charge the same slot twice.
