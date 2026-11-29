# Goalpost Gazette

Goalpost Gazette is an independent football publishing and community app. The frontend is served by Express; the API uses PostgreSQL hosted by Supabase. Passwords are bcrypt hashes and the existing HTTP-only session cookie flow remains in the Express app.

## Supabase setup

1. Create a Supabase project and set a strong database password.
2. Open **SQL Editor** in the Supabase dashboard, paste the contents of [`supabase/schema.sql`](supabase/schema.sql), and run it. It creates the application tables, indexes, and enables RLS while revoking direct Data API access from `anon` and `authenticated`.
3. In the dashboard, open **Connect** and copy the PostgreSQL connection string. Use the Session pooler if your network does not support IPv6. The app normalizes the connection to certificate-verified `sslmode=verify-full`. URL-encode special characters in the password. If Node reports an untrusted/self-signed certificate chain, download the project's CA certificate from its database SSL settings and set `SUPABASE_SSL_CA` to that local file path; do not disable certificate checks.
4. Copy `.env.example` to `.env`. Set `SUPABASE_DB_URL` to that connection string and set `JWT_SECRET` to a random value of at least 32 characters. Keep this file private. The database URL has elevated database access; it belongs only in the server environment. The browser does not need a Supabase URL, publishable key, or service-role key.
5. Run `npm install`, then `npm start`, and open `http://localhost:5500`.

Generate a session secret with:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Changing `JWT_SECRET` invalidates existing sessions. Do not use the database password as the JWT secret.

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

The API-Football Transfers endpoint is updated several times a week; the provider recommends one call per day. Until the initial sync is configured and succeeds, the homepage displays a truthful waiting state instead of fabricated transfer items.

## App commands

| Command | Purpose |
| --- | --- |
| `npm start` | Start the local Express app on port 5500 (or `PORT`). |
| `npm run check` | Check JavaScript syntax, including the import script. |
| `npm run migrate:mongo` | Run the one-time MongoDB to Supabase import. |

Set `NODE_ENV=production` behind a TLS-enabled host to enable secure session cookies. Configure `SUPABASE_DB_URL`, `JWT_SECRET`, `PORT`, and `NODE_ENV` in the host's server-side environment. Do not deploy the Supabase database URL to frontend code or public build variables. No production deployment was performed.

## Data model

`public.profiles` holds account and profile data. `public.articles` contains stories. Likes, bookmarks, comments, follows, reports, and notifications are normalized into their own tables with foreign keys and uniqueness constraints. Public content is served through Express endpoints; direct browser database access is not part of this setup.

The app continues to use its existing username/password login. Supabase Auth is not wired in; this avoids forcing an email migration for existing username-only accounts. Email verification and password recovery are still not implemented.

## Current scope and limitations

Implemented: responsive editorial homepage and themes; searchable, paginated article feed; server-rendered article metadata; Express account sessions; article drafts and publishing; profile editing; likes, bookmarks, comments, and follows; Supabase/PostgreSQL persistence; an opt-in MongoDB importer; optional API-Football Transfer Wire with a scheduled Supabase Edge Function; sitemap and robots routes.

Not implemented: email verification and password recovery, persistent media uploads, rich-text editor and autosave, public profile page, full writer analytics dashboard, comment replies/edits, report/moderation/admin interface, and notification center. The privacy, terms, and community-guidelines pages are drafts requiring owner review. Images use HTTPS URLs; only publish media you have rights to use.
