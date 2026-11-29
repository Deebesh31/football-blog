# Set up the Gazette admin account

The blog supports reader accounts and one invited editor. Readers confirm their email before signing in to comment, like, save, and submit stories. The editor uses the same sign-in to manage articles. The browser can reopen a remembered session for up to 30 days after its latest refresh. Signing out ends that browser session.

## 1. Configure Supabase

1. In **SQL Editor**, run [admin-auth.sql](admin-auth.sql) after the main schema.
2. In **Authentication → Sign In / Providers**, enable **Email**, **Confirm email**, and **Allow new users to sign up**.
3. Set **Authentication → URL Configuration → Site URL** to the blog's address, without a trailing slash.
4. Set up [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) for production confirmation and reset emails. The built-in sender only delivers to authorized team addresses.
5. In **Authentication → Email Templates**, use these links. The confirmation button keeps email scanners from consuming the single-use confirmation link. Keep link tracking disabled in your mail provider.

**Confirm sign up**

```html
<a href="{{ .SiteURL }}/account/confirm#token_hash={{ .TokenHash }}&amp;type=signup">Confirm your Gazette email</a>
```

**Invite user**

```html
<a href="{{ .SiteURL }}/admin/access#token_hash={{ .TokenHash }}&amp;type=invite">Confirm your Gazette admin email</a>
```

**Reset password**

```html
<a href="{{ .SiteURL }}/admin/access#token_hash={{ .TokenHash }}&amp;type=recovery">Reset your Gazette password</a>
```

## 2. Invite and link the admin

1. In **Authentication → Users → Add user → Send invitation**, enter the editor's email.
2. Copy that user's **User UID** and paste it in the SQL below. Run it in **SQL Editor** before opening the invitation. Change `Goalpost Gazette` if you want a different byline.

```sql
do $$
declare
  new_admin uuid := '00000000-0000-0000-0000-000000000000';
  editor_name text := 'Goalpost Gazette';
begin
  if not exists (select 1 from auth.users where id = new_admin) then
    raise exception 'Paste the invited Supabase user UID before running this block.';
  end if;
  if exists (select 1 from public.gazette_admin where auth_user_id <> new_admin) then
    raise exception 'A different Gazette admin is already configured.';
  end if;

  insert into public.profiles (id, username, password_hash, display_name, role)
  values (new_admin::text, 'gazette_' || left(replace(new_admin::text, '-', ''), 16), '', editor_name, 'admin')
  on conflict (id) do nothing;

  insert into public.gazette_admin (auth_user_id, profile_id)
  values (new_admin, new_admin::text)
  on conflict (singleton) do nothing;
end $$;
```

## 3. Configure and deploy the blog

Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` on the Express host using the same project as `SUPABASE_DB_URL`. The URL is the project API URL. The key is the publishable key or legacy anon key. Production also needs `NODE_ENV=production` and HTTPS. The app's existing Postgres connection needs access to the admin mapping and to read `auth.users` and `auth.sessions`; the Supabase `postgres` account used in the default setup has that access.

Once the updated blog is deployed, open the invitation email, click **Continue**, and set your password. Select **Sign in**, then open **Account → My stories** to see articles under the admin byline. Readers can use **Create account** on the site. **Forgot your password?** is available to both account types.

For an existing project, run [story-review.sql](story-review.sql) before deploying reader submissions. Readers can edit drafts under **Account → My stories** and select **Submit for review** when ready. The editor can open **Account → Review submissions** to publish a story under the reader’s byline or return it to the reader’s drafts.

If Supabase's default reset template opens the homepage, the blog reads the recovery session from the redirect and opens the password form after you click **Continue**. Open a fresh link after deploying the fix because Supabase reset links are single-use. Using the template above keeps the confirmation step on the blog.

For a missing email, check **Logs → Auth** in the Supabase project and your mail provider's delivery logs. Test signup with a mailbox outside the Supabase project team to verify the production SMTP setup.

Set up [daily football publishing](DAILY-DRAFTS-SETUP.md) after adding the admin mapping. The job uses that profile as the byline for its daily article.
