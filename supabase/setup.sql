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
