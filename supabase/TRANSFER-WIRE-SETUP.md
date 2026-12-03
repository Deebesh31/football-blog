# Transfer Wire setup

Transfer Wire uses the Daily Stories Edge Function to prepare up to one transfer-news draft a day. OpenAI researches recent confirmed moves and substantive reported developments, requires citations from two publishers, and uses the same archive-photo and Higgsfield cover workflow as Daily Stories.

1. Complete the [Daily Stories setup](DAILY-DRAFTS-SETUP.md), including the story-cover migration, deployment and existing Vault credentials.
2. Apply [`transfer-cron.sql`](transfer-cron.sql) to schedule the Transfer Wire at 04:30 UTC (08:30 in Mauritius). The named schedule replaces the old provider job and preserves its history.
3. Review transfer drafts under **Account → Review submissions**. Approved reports appear in the homepage Transfer Wire and the main story feed. The Wire stays empty until a report is published.

Existing structured-transfer tables can remain as historical data. An existing deployment of the retired `sync-transfers` function can be removed after the schedule is switched.
