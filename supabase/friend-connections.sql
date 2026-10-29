-- Run after setup.sql. Safe to reapply. Codes are single-use and expire after
-- ten minutes on the server; an accepted connection lasts until disconnected.
create table if not exists public.friend_connections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  owner_device_id text not null check (char_length(owner_device_id) between 1 and 200),
  guest_id uuid references auth.users(id) on delete cascade,
  guest_device_id text check (char_length(guest_device_id) between 1 and 200),
  code_hash text not null unique,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default (clock_timestamp() + interval '10 minutes'),
  joined_at timestamptz,
  closed_at timestamptz,
  check ((guest_id is null) = (guest_device_id is null)),
  check ((guest_id is null) = (joined_at is null)),
  check (guest_id is null or guest_id <> owner_id)
);
create index if not exists friend_connections_owner_idx on public.friend_connections(owner_id, owner_device_id);
create index if not exists friend_connections_guest_idx on public.friend_connections(guest_id, guest_device_id);

create table if not exists public.friend_code_attempts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  attempts integer not null
);
alter table public.friend_connections enable row level security;
alter table public.friend_code_attempts enable row level security;
revoke all on public.friend_connections, public.friend_code_attempts from public, anon, authenticated;

create or replace function public.get_friend_connection(p_device_id text)
returns jsonb language sql security definer set search_path = '' as $$
  select coalesce((
    select jsonb_build_object(
      'id', c.id, 'expires_at', c.expires_at,
      'status', case when c.joined_at is not null then 'connected' else 'waiting' end,
      'peer_device_id', case when c.owner_id = auth.uid() then c.guest_device_id else c.owner_device_id end
    ) from public.friend_connections c
    where c.closed_at is null
      and (c.joined_at is not null or c.expires_at > clock_timestamp())
      and ((c.owner_id = auth.uid() and c.owner_device_id = p_device_id)
        or (c.guest_id = auth.uid() and c.guest_device_id = p_device_id))
    order by c.created_at desc limit 1
  ), 'null'::jsonb);
$$;

create or replace function public.create_friend_code(p_device_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_code text; v_id uuid; v_expires timestamptz;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_device_id is null or char_length(p_device_id) not between 1 and 200 then
    return jsonb_build_object('error', 'invalid_device');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
  if public.get_friend_connection(p_device_id)->>'status' = 'connected' then
    return jsonb_build_object('error', 'already_connected');
  end if;
  if (select count(*) from public.friend_connections where owner_id = auth.uid()
      and created_at > clock_timestamp() - interval '1 minute') >= 5 then
    return jsonb_build_object('error', 'rate_limited');
  end if;
  update public.friend_connections set closed_at = clock_timestamp()
    where owner_id = auth.uid() and owner_device_id = p_device_id and closed_at is null;
  loop
    v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));
    begin
      insert into public.friend_connections(owner_id, owner_device_id, code_hash)
        values (auth.uid(), p_device_id, encode(sha256(convert_to(v_code, 'UTF8')), 'hex'))
        returning id, expires_at into v_id, v_expires;
      exit;
    exception when unique_violation then null;
    end;
  end loop;
  return jsonb_build_object('id', v_id, 'code', v_code, 'expires_at', v_expires, 'status', 'waiting');
end;
$$;

create or replace function public.claim_friend_code(p_code text, p_device_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_code text; v_connection public.friend_connections; v_attempts integer;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_device_id is null or char_length(p_device_id) not between 1 and 200 then
    return jsonb_build_object('error', 'invalid_device');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
  insert into public.friend_code_attempts(user_id, window_start, attempts)
    values (auth.uid(), clock_timestamp(), 1)
    on conflict (user_id) do update set
      attempts = case when friend_code_attempts.window_start < clock_timestamp() - interval '1 minute'
        then 1 else friend_code_attempts.attempts + 1 end,
      window_start = case when friend_code_attempts.window_start < clock_timestamp() - interval '1 minute'
        then clock_timestamp() else friend_code_attempts.window_start end
    returning attempts into v_attempts;
  if v_attempts > 10 then return jsonb_build_object('error', 'rate_limited'); end if;
  v_code := upper(regexp_replace(coalesce(p_code, ''), '[[:space:]-]', '', 'g'));
  if v_code !~ '^[0-9A-F]{12}$' then return jsonb_build_object('error', 'invalid_code'); end if;
  if public.get_friend_connection(p_device_id)->>'status' = 'connected' then
    return jsonb_build_object('error', 'already_connected');
  end if;
  select * into v_connection from public.friend_connections
    where code_hash = encode(sha256(convert_to(v_code, 'UTF8')), 'hex') for update;
  if not found or v_connection.closed_at is not null or v_connection.joined_at is not null
      or v_connection.expires_at <= clock_timestamp() then
    return jsonb_build_object('error', 'invalid_code');
  end if;
  if v_connection.owner_id = auth.uid() then return jsonb_build_object('error', 'own_code'); end if;
  update public.friend_connections set closed_at = clock_timestamp()
    where owner_id = auth.uid() and owner_device_id = p_device_id and closed_at is null;
  update public.friend_connections set guest_id = auth.uid(), guest_device_id = p_device_id,
    joined_at = clock_timestamp() where id = v_connection.id;
  return public.get_friend_connection(p_device_id);
end;
$$;

create or replace function public.disconnect_friend(p_connection_id uuid, p_device_id text)
returns void language sql security definer set search_path = '' as $$
  update public.friend_connections set closed_at = clock_timestamp()
    where id = p_connection_id and closed_at is null
      and ((owner_id = auth.uid() and owner_device_id = p_device_id)
        or (guest_id = auth.uid() and guest_device_id = p_device_id));
$$;

create or replace function public.can_access_friend_topic(p_topic text)
returns boolean language sql security definer set search_path = '' as $$
  select exists (select 1 from public.friend_connections c
    where p_topic = 'friend:' || c.id::text and c.closed_at is null and c.joined_at is not null
      and auth.uid() in (c.owner_id, c.guest_id));
$$;

revoke all on function public.get_friend_connection(text), public.create_friend_code(text),
  public.claim_friend_code(text, text), public.disconnect_friend(uuid, text),
  public.can_access_friend_topic(text) from public, anon;
grant execute on function public.get_friend_connection(text), public.create_friend_code(text),
  public.claim_friend_code(text, text), public.disconnect_friend(uuid, text),
  public.can_access_friend_topic(text) to authenticated;

drop policy if exists clipbridge_friend_read on realtime.messages;
create policy clipbridge_friend_read on realtime.messages for select to authenticated using (
  extension in ('broadcast', 'presence') and public.can_access_friend_topic((select realtime.topic()))
);
drop policy if exists clipbridge_friend_write on realtime.messages;
create policy clipbridge_friend_write on realtime.messages for insert to authenticated with check (
  extension in ('broadcast', 'presence') and public.can_access_friend_topic((select realtime.topic()))
);

-- Share only an explicitly sent file, never the sender's entire file history.
create table if not exists public.friend_file_shares (
  transfer_id uuid not null references public.file_transfers(id) on delete cascade,
  connection_id uuid not null references public.friend_connections(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  primary key (transfer_id, connection_id)
);
alter table public.friend_file_shares enable row level security;
revoke all on public.friend_file_shares from public, anon, authenticated;

create or replace function public.share_friend_file(p_connection_id uuid, p_device_id text, p_transfer_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_recipient uuid;
begin
  select case when owner_id = auth.uid() then guest_id else owner_id end into v_recipient
    from public.friend_connections where id = p_connection_id and closed_at is null and joined_at is not null
      and ((owner_id = auth.uid() and owner_device_id = p_device_id)
        or (guest_id = auth.uid() and guest_device_id = p_device_id)) for update;
  if v_recipient is null then raise exception 'connection_not_found'; end if;
  if not exists (select 1 from public.file_transfers where id = p_transfer_id
      and user_id = auth.uid() and status = 'ready' and expires_at > clock_timestamp()) then
    raise exception 'transfer_not_found';
  end if;
  insert into public.friend_file_shares(transfer_id, connection_id, recipient_id)
    values (p_transfer_id, p_connection_id, v_recipient) on conflict do nothing;
end;
$$;

create or replace function public.can_download_friend_file(p_transfer_id uuid)
returns boolean language sql security definer set search_path = '' as $$
  select exists (select 1 from public.friend_file_shares s
    join public.friend_connections c on c.id = s.connection_id
    where s.transfer_id = p_transfer_id and s.recipient_id = auth.uid() and c.closed_at is null);
$$;
revoke all on function public.share_friend_file(uuid, text, uuid), public.can_download_friend_file(uuid) from public, anon;
grant execute on function public.share_friend_file(uuid, text, uuid), public.can_download_friend_file(uuid) to authenticated;
drop policy if exists file_transfers_select_friend on public.file_transfers;
create policy file_transfers_select_friend on public.file_transfers for select to authenticated
  using (status = 'ready' and expires_at > now() and public.can_download_friend_file(id));

-- Recover a missed notification after the receiving device reconnects, while
-- exposing only files explicitly shared with this device in this connection.
create or replace function public.get_friend_files(p_connection_id uuid, p_device_id text)
returns table (id uuid, file_name text, mime_type text, size_bytes bigint, expires_at timestamptz)
language sql security definer set search_path = '' as $$
  select f.id, f.file_name, f.mime_type, f.size_bytes, f.expires_at
  from public.friend_file_shares s
  join public.friend_connections c on c.id = s.connection_id
  join public.file_transfers f on f.id = s.transfer_id
  where c.id = p_connection_id and c.closed_at is null and c.joined_at is not null
    and s.recipient_id = auth.uid()
    and ((c.owner_id = auth.uid() and c.owner_device_id = p_device_id)
      or (c.guest_id = auth.uid() and c.guest_device_id = p_device_id))
    and f.status = 'ready' and f.expires_at > clock_timestamp()
  order by f.completed_at desc nulls last, f.created_at desc
  limit 1;
$$;
revoke all on function public.get_friend_files(uuid, text) from public, anon;
grant execute on function public.get_friend_files(uuid, text) to authenticated;
