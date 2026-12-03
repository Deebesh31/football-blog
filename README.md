# Goalpost Gazette

Goalpost Gazette is an independent football publication and community. Express serves the frontend and API, Supabase hosts PostgreSQL, and Supabase Auth handles email sign-in for the editor and readers.

## Matchday and newsroom

The Matchday Centre focuses on editorial coverage. Editors add fixture and result sources, publish team news, and link previews, match reports, and analysis. A designated big matchday has three separate roundups covering the slate before kickoff, midway, and after full-time. A reusable Higgsfield still covers the edition. Daily Stories keeps its own publishing slots.

To preview fictional matches locally, set `MATCHDAY_MODE=demo` and open `/matchday`. Matchday uses editor-entered records and has no football data API dependency. For database-backed development and deployment, follow the [implementation and operating guide](MATCHDAY-IMPLEMENTATION.md).

## Supabase setup

1. Create a Supabase project and set a strong database password.
2. Open **SQL Editor** in the Supabase dashboard, paste the contents of [`supabase/schema.sql`](supabase/schema.sql), and run it. It creates the application tables, indexes, and enables RLS while revoking direct Data API access from `anon` and `authenticated`.
3. In the dashboard, open **Connect** and copy the PostgreSQL connection string. Use the Session pooler if your network does not support IPv6. The app normalizes the connection to certificate-verified `sslmode=verify-full`. URL-encode special characters in the password. If Node reports an untrusted/self-signed certificate chain, download the project's CA certificate from its database SSL settings and set `SUPABASE_SSL_CA` to that local file path; do not disable certificate checks.
4. Copy `.env.example` to `.env`. Set `SUPABASE_DB_URL` to that connection string. Keep this file private because the database URL has elevated access.
5. Run `npm install`, then `npm start`, and open `http://localhost:5500`.
6. Follow the [admin sign-in setup](supabase/ADMIN-AUTH-SETUP.md) to invite the editor, enable email confirmation and password recovery, and connect the admin profile to the writing room.


## Import existing MongoDB data (optional)

The importer copies records from the legacy MongoDB `users` and `posts` collections into Supabase. It preserves the Mongo `_id` values as text IDs, password hashes, existing roles, article fields, likes, bookmarks, comments, and follows. It does not modify or delete anything in MongoDB. The import is idempotent: rows already present in Supabase are skipped.

1. Keep the MongoDB URI temporarily in `.env` as `MONGODB_URI`, alongside `SUPABASE_DB_URL`.
2. Run the SQL schema above first.
3. Run `npm install` (the MongoDB driver is a development dependency for this utility) and `npm run migrate:mongo`.
4. Review the import counts and spot-check content in Supabase before switching other environments.
5. Keep a database backup. Remove `MONGODB_URI` from `.env` after migration is verified.

The import does not reset either database and makes no automatic schema changes beyond the supplied SQL file. Re-running will skip existing destination rows rather than overwrite them.

## Transfer Wire (optional)

The homepage can show recent structured transfer records from API-Football in a separate Transfer Wire. These records are not copied into the community article feed. To enable it on an existing Supabase database, follow [`supabase/TRANSFER-WIRE-SETUP.md`](supabase/TRANSFER-WIRE-SETUP.md): apply the additive transfer migration, add the provider key and private sync token as Supabase Edge Function secrets, deploy `sync-transfers`, and schedule the daily Supabase Cron job. No provider key belongs in this repository's `.env` or browser code.

To schedule up to three football news drafts a day for editorial approval, follow the [Daily Stories setup](supabase/DAILY-DRAFTS-SETUP.md).

The API-Football Transfers endpoint is updated several times a week; the provider recommends one call per day. Until the initial sync is configured and succeeds, the homepage displays a truthful waiting state instead of fabricated transfer items.

## App commands

| Command | Purpose |
| --- | --- |
| `npm start` | Start the local Express app on port 5500 (or `PORT`). |
| `npm run check` | Check JavaScript syntax, including the import script. |
| `npm run migrate:mongo` | Run the one-time MongoDB to Supabase import. |
| `npm run draft:matchday` | Prepare one eligible match draft when authorized and enabled. |

Set `NODE_ENV=production` behind a TLS-enabled host to enable secure session cookies. Configure `SUPABASE_DB_URL`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `PORT`, and `NODE_ENV` in the host's server environment. Keep the database URL out of frontend code and public build variables.

## Data model

`public.profiles` holds account and profile data. `public.articles` contains stories. Likes, bookmarks, comments, follows, reports, and notifications are normalized into their own tables with foreign keys and uniqueness constraints. Public content is served through Express endpoints; direct browser database access is not part of this setup.

The editor signs in with a verified email. The `public.gazette_admin` row links the Supabase Auth user to the publishing profile and selects the byline for daily articles. Legacy profiles remain available for existing bylines and content.

## Current scope and limitations

Implemented features include the editorial homepage and themes, a searchable article feed, article metadata, admin email sign-in and recovery, remembered sessions, article drafts and publishing, an opt-in MongoDB importer, an optional Transfer Wire and daily publishing job, and a sitemap and robots routes.

The writing room supports drafts for stories you write yourself. Images use HTTPS URLs. The privacy, terms, and community guidelines pages are drafts for the owner to review.
