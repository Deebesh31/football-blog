# Set up the Gazette admin account

The blog uses one invited editor account. The editor confirms their email, sets a password, then signs in with that email. The browser can reopen a remembered session for up to 30 days after its latest refresh. Signing out ends that browser session. Existing articles and bylines stay in the database.

## 1. Configure Supabase

1. In **SQL Editor**, run [admin-auth.sql](admin-auth.sql) after the main schema.
2. In **Authentication → Sign In / Providers**, enable **Email** and **Confirm email**. Disable **Allow new users to sign up** so account creation requires a Dashboard invite.
3. Set **Authentication → URL Configuration → Site URL** to the blog's address, without a trailing slash.
4. Set up [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) for production confirmation and reset emails. The built-in sender only delivers to authorized team addresses.
5. In **Authentication → Email Templates**, set the invitation and reset links to the following. Retain the rest of the email copy as desired.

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

Once the updated blog is deployed, open the invitation email, click **Continue**, and set your password. Select **Admin sign in**, then open **Account → My stories** to review daily drafts. **Forgot your password?** sends a reset link to the admin email.

If Supabase's default reset template opens the homepage, the blog reads the recovery session from the redirect and opens the password form after you click **Continue**. Open a fresh link after deploying the fix because Supabase reset links are single-use. Using the template above keeps the confirmation step on the blog.

For a missing email, look in the Render service logs for `Supabase password recovery failed` or `Supabase accepted the admin password recovery request` after one attempt. If Supabase accepted the request, check **Logs → Auth** in the Supabase project and your mail provider's delivery logs.

If the daily draft function is already deployed, redeploy it after adding the admin mapping. It now reads the mapped profile directly. New daily drafts appear under that profile.
