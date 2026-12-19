-- Run ONLY once the new app version (and web app) is out and people have updated.
-- App versions before it sign in with login_email, so this stops them signing in by ID.
-- After this nobody can look up an account's email from an admission number, TSC number or Admin ID.
revoke all on function public.login_email(uuid, text, text) from public, anon, authenticated;
