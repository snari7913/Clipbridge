-- Minimal Supabase fixtures in the disposable cluster created by the runner.
create role anon;
create role authenticated;
create schema auth;
create schema realtime;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
create function realtime.topic() returns text language sql stable as $$
  select current_setting('realtime.topic', true);
$$;
create table realtime.messages(id integer, extension text);
alter table realtime.messages enable row level security;
grant usage on schema auth, realtime to authenticated, anon;
grant select, insert on realtime.messages to authenticated;
insert into realtime.messages values (1, 'broadcast');
insert into auth.users values
  ('00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000002'),
  ('00000000-0000-4000-8000-000000000003'),
  ('00000000-0000-4000-8000-000000000004');
\ir ../supabase/setup.sql
\ir ../supabase/friend-connections.sql
\ir ../supabase/friend-connections.sql

do $$
declare
  owner_id uuid := '00000000-0000-4000-8000-000000000001';
  guest_id uuid := '00000000-0000-4000-8000-000000000002';
  stranger_id uuid := '00000000-0000-4000-8000-000000000003';
  fourth_id uuid := '00000000-0000-4000-8000-000000000004';
  invite jsonb; replacement jsonb; result jsonb; connection_id uuid;
  transfer_id uuid := gen_random_uuid(); other_file_id uuid := gen_random_uuid();
  n integer;
begin
  assert not has_function_privilege('anon', 'public.create_friend_code(text)', 'EXECUTE');
  assert not has_table_privilege('authenticated', 'public.friend_connections', 'SELECT');
  assert not has_table_privilege('authenticated', 'public.friend_code_attempts', 'SELECT');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  set local role authenticated;
  invite := public.create_friend_code('owner-device');
  assert invite->>'code' ~ '^[0-9A-F]{12}$';
  assert (invite->>'expires_at')::timestamptz between clock_timestamp() + interval '9 minutes 59 seconds' and clock_timestamp() + interval '10 minutes';
  -- Regeneration revokes the earlier code.
  replacement := public.create_friend_code('owner-device');
  perform set_config('request.jwt.claim.sub', guest_id::text, true);
  result := public.claim_friend_code(invite->>'code', 'guest-device');
  assert result->>'error' = 'invalid_code';
  invite := replacement;
  connection_id := (invite->>'id')::uuid;
  assert not public.can_access_friend_topic('friend:' || connection_id);
  -- Own-account connections still work, independently of friend rooms.
  perform set_config('realtime.topic', 'account:' || guest_id, true);
  select count(*) into n from realtime.messages; assert n = 1;
  perform set_config('realtime.topic', 'account:' || owner_id, true);
  select count(*) into n from realtime.messages; assert n = 0;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  result := public.claim_friend_code(invite->>'code', 'another-device');
  assert result->>'error' = 'own_code';
  perform set_config('request.jwt.claim.sub', guest_id::text, true);
  -- Codes accept separators and case differences.
  result := public.claim_friend_code(lower(substr(invite->>'code', 1, 4) || '-' || substr(invite->>'code', 5)), 'guest-device');
  assert result->>'status' = 'connected';
  assert result->>'peer_device_id' = 'owner-device';
  assert public.get_friend_connection('guest-device')->>'id' = invite->>'id';
  assert public.get_friend_connection('wrong-device') = 'null'::jsonb;
  assert public.can_access_friend_topic('friend:' || connection_id);
  perform set_config('request.jwt.claim.sub', stranger_id::text, true);
  result := public.claim_friend_code(invite->>'code', 'stranger-device');
  assert result->>'error' = 'invalid_code';
  perform set_config('request.jwt.claim.sub', guest_id::text, true);
  -- Pairing remains valid after the invitation deadline.
  reset role;
  update public.friend_connections set expires_at = clock_timestamp() - interval '1 second' where id = connection_id;
  set local role authenticated;
  assert public.get_friend_connection('guest-device')->>'status' = 'connected';
  perform set_config('realtime.topic', 'friend:' || connection_id, true);
  select count(*) into n from realtime.messages; assert n = 1;
  insert into realtime.messages values (2, 'presence');
  perform set_config('request.jwt.claim.sub', stranger_id::text, true);
  result := public.claim_friend_code(invite->>'code', 'stranger-device');
  assert result->>'error' = 'invalid_code';
  assert not public.can_access_friend_topic('friend:' || connection_id);
  select count(*) into n from realtime.messages; assert n = 0;
  begin
    insert into realtime.messages values (3, 'broadcast');
    raise exception 'Outsider could broadcast to the friend room';
  exception when insufficient_privilege then null;
  end;
  perform public.disconnect_friend(connection_id, 'stranger-device');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  assert public.can_access_friend_topic('friend:' || connection_id);
  result := public.create_friend_code('owner-device');
  assert result->>'error' = 'already_connected';
  -- Only the explicitly shared ready file is readable by the other account.
  reset role;
  insert into public.file_transfers(id, user_id, object_key, file_name, size_bytes, status)
    values (transfer_id, owner_id, owner_id || '/' || transfer_id, 'shared.txt', 5, 'ready'),
      (other_file_id, owner_id, owner_id || '/' || other_file_id, 'private.txt', 5, 'ready');
  set local role authenticated;
  perform public.share_friend_file(connection_id, 'owner-device', transfer_id);
  perform set_config('request.jwt.claim.sub', guest_id::text, true);
  select count(*) into n from public.file_transfers; assert n = 1;
  assert public.can_download_friend_file(transfer_id);
  select count(*) into n from public.get_friend_files(connection_id, 'guest-device'); assert n = 1;
  select count(*) into n from public.get_friend_files(connection_id, 'wrong-device'); assert n = 0;
  assert not public.can_download_friend_file(other_file_id);
  update public.file_transfers set status = 'failed' where id = transfer_id;
  get diagnostics n = row_count; assert n = 0;
  begin
    perform public.share_friend_file(connection_id, 'guest-device', other_file_id);
    raise exception 'Guest could share the owner''s file';
  exception when raise_exception then
    if sqlerrm <> 'transfer_not_found' then raise; end if;
  end;
  perform public.disconnect_friend(connection_id, 'guest-device');
  assert not public.can_access_friend_topic('friend:' || connection_id);
  assert not public.can_download_friend_file(transfer_id);
  select count(*) into n from public.get_friend_files(connection_id, 'guest-device'); assert n = 0;
  select count(*) into n from public.file_transfers; assert n = 0;
  -- Expired invitations cannot be redeemed.
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  invite := public.create_friend_code('owner-device');
  reset role;
  update public.friend_connections set expires_at = clock_timestamp() - interval '1 second' where id = (invite->>'id')::uuid;
  set local role authenticated;
  assert public.get_friend_connection('owner-device') = 'null'::jsonb;
  perform set_config('request.jwt.claim.sub', fourth_id::text, true);
  result := public.claim_friend_code(invite->>'code', 'fourth-device');
  assert result->>'error' = 'invalid_code';
  for i in 1..9 loop perform public.claim_friend_code('000000000000', 'fourth-device'); end loop;
  result := public.claim_friend_code('000000000000', 'fourth-device');
  assert result->>'error' = 'rate_limited';
  reset role;
end;
$$;
