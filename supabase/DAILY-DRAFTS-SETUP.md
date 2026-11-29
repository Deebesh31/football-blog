# Daily football story drafts

This job creates at most one football-news article draft per UTC day. It uses the OpenAI Responses API with the built-in `web_search` tool to find and cross-check current football reporting and a matching cover image, then saves the original article and image as a private draft under the configured Goalpost Gazette account. Search citations and the image source are included as clickable references in the draft and published story. If search does not return usable citations or enough information, it skips that day. It never publishes automatically.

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

- `OPENAI_API_KEY` — your OpenAI API key. The daily draft uses the OpenAI API and is billed to that API account.
- `OPENAI_MODEL` — optional; defaults to `gpt-6.2-sol`. Choose a model enabled for your API project that supports the Responses API, web search, image search, and structured outputs.
- `DAILY_DRAFT_TOKEN` — a new random secret used only to authorize the scheduled function call. Generate one locally with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

Do not put these values in frontend code, the repository, or chat. Supabase supplies `SUPABASE_URL` and its server-side secret key to the function. OpenAI web search and model tokens are billed to your API account; check the [OpenAI API pricing](https://platform.openai.com/pricing) before enabling the schedule.

## 3. Schedule the daily run

Enable `pg_cron`, `pg_net`, and Vault under **Database → Extensions** if needed. In **Vault → Secrets**, add these three names:

- `daily_draft_url` — `https://YOUR_PROJECT_REF.supabase.co/functions/v1/daily-news-drafts`
- `daily_draft_apikey` — the project's public anon/publishable API key.
- `daily_draft_token` — the same private token used for `DAILY_DRAFT_TOKEN` above.

Run [`daily-drafts-cron.sql`](daily-drafts-cron.sql) once in **SQL Editor**. The scheduled run is at 04:40 UTC every day (08:40 in Mauritius). Supabase Cron records the call history; Edge Function logs show generation errors or days skipped for thin source material.

## 4. Review and publish

Sign in with the configured owner account, open **Account → My stories**, and choose **Review** on a draft. Read the draft and its source URLs, then choose **Approve & publish** to put it on the front page. Closing the review leaves it as a private draft.

The daily slug is date-based so a retry will not create duplicate drafts for the same day. Web search results can be sparse, so the job deliberately skips a day when it cannot make a sufficiently supported article. Image results include a source link, but that link does not itself grant reuse rights; confirm an image is suitable to publish before approving the draft.
