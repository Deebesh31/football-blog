# Daily Stories newsroom

This job can publish up to three football news stories per day. It uses OpenAI web search and requires citations from two domains. It searches Wikimedia Commons for the subject with its verified context, then considers licensed, unused archive photos of the club or named venue. It checks that the image is available and includes its photographer credit and licence. Stories can run without an image. A scheduled slot is skipped if the reporting is insufficient or duplicates a recent story.

Set up the [invited admin account](ADMIN-AUTH-SETUP.md), apply [the matchday and newsroom migrations](../MATCHDAY-IMPLEMENTATION.md), then apply [`story-covers.sql`](story-covers.sql). The database permits automatic publication for the enabled Daily Stories job's claimed slot with sourced reporting and the configured byline. Transfer Wire, community stories, and Matchday roundups use their existing review flows.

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

After deploying the function, run [`daily-drafts-cron.sql`](daily-drafts-cron.sql) in **SQL Editor**. It schedules 04:40, 09:40, and 14:40 UTC (08:40, 13:40, and 18:40 in Mauritius). When spending is authorized, enable **Publish Daily Stories automatically** in the Editorial Control Centre. Each slot can make one generation attempt and at most two OpenAI web searches. The Editorial Control Centre records generation attempts and reported token usage.

## 4. Corrections and existing drafts

The Editorial Control Centre can reopen a published story for correction. Drafts from the prior review workflow remain available under **Account → Review submissions**. Existing stories retain their URLs. Slot reservations remain recorded if a process stops after making a billable request, so a retry cannot charge the same slot twice.
