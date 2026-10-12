-- Applied to the Clipbridge Supabase project.
-- Realtime manages its own table and RLS; only policies are created here.

create policy "clipbridge_account_read"
on realtime.messages
for select
to authenticated
using (
  realtime.messages.extension in ('broadcast', 'presence')
  and (select realtime.topic()) = 'account:' || (select auth.uid())::text
);

create policy "clipbridge_account_write"
on realtime.messages
for insert
to authenticated
with check (
  realtime.messages.extension in ('broadcast', 'presence')
  and (select realtime.topic()) = 'account:' || (select auth.uid())::text
);

-- UptimeRobot calls the Netlify keepalive endpoint, which invokes this
-- read-only function with the publishable key. It does not access user data.
create or replace function public.clipbridge_keepalive()
returns timestamptz
language sql
stable
security invoker
set search_path = ''
as $$
  select pg_catalog.clock_timestamp();
$$;

revoke all on function public.clipbridge_keepalive() from public;
revoke all on function public.clipbridge_keepalive() from authenticated;
grant execute on function public.clipbridge_keepalive() to anon;
grant execute on function public.clipbridge_keepalive() to authenticated;

comment on function public.clipbridge_keepalive() is
  'Read-only health check used by Clipbridge uptime monitoring.';
