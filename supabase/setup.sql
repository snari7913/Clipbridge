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

-- Pro access is administered by the server/payment workflow. Signed-in clients
-- can inspect only their own entitlement and cannot grant access themselves.
create table if not exists public.pro_entitlements (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'revoked')),
  source text not null default 'manual',
  granted_at timestamptz not null default now(),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expires_at is null or expires_at > granted_at)
);

-- R2 stores the encrypted transport object; Postgres stores only short-lived
-- metadata used to authorize signing and notify the user's other devices.
create table if not exists public.file_transfers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  object_key text not null unique,
  file_name text not null check (char_length(file_name) between 1 and 255),
  mime_type text not null default 'application/octet-stream' check (char_length(mime_type) between 1 and 255),
  size_bytes bigint not null check (size_bytes between 1 and 2147483648),
  status text not null default 'uploading' check (status in ('uploading', 'ready', 'failed', 'expired')),
  sender_device_id text,
  target_device_id text,
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  check (expires_at > created_at),
  check (object_key = user_id::text || '/' || id::text)
);

create index if not exists file_transfers_user_created_idx
  on public.file_transfers (user_id, created_at desc);
create index if not exists file_transfers_expires_idx
  on public.file_transfers (expires_at)
  where status in ('uploading', 'ready');

alter table public.pro_entitlements enable row level security;
alter table public.file_transfers enable row level security;

revoke all on table public.pro_entitlements from anon, authenticated;
revoke all on table public.file_transfers from anon, authenticated;
grant select on table public.pro_entitlements to authenticated;
grant select, insert, update on table public.file_transfers to authenticated;

create policy "pro_entitlements_select_own"
on public.pro_entitlements for select to authenticated
using ((select auth.uid()) = user_id);

create policy "file_transfers_select_own"
on public.file_transfers for select to authenticated
using ((select auth.uid()) = user_id);

create policy "file_transfers_insert_own_pro"
on public.file_transfers for insert to authenticated
with check (
  (select auth.uid()) = user_id
  and exists (
    select 1 from public.pro_entitlements entitlement
    where entitlement.user_id = (select auth.uid())
      and entitlement.status = 'active'
      and (entitlement.expires_at is null or entitlement.expires_at > now())
  )
);

create policy "file_transfers_update_own_pro"
on public.file_transfers for update to authenticated
using (
  (select auth.uid()) = user_id
  and exists (
    select 1 from public.pro_entitlements entitlement
    where entitlement.user_id = (select auth.uid())
      and entitlement.status = 'active'
      and (entitlement.expires_at is null or entitlement.expires_at > now())
  )
)
with check (
  (select auth.uid()) = user_id
  and exists (
    select 1 from public.pro_entitlements entitlement
    where entitlement.user_id = (select auth.uid())
      and entitlement.status = 'active'
      and (entitlement.expires_at is null or entitlement.expires_at > now())
  )
);
