-- Only authenticated callers can create or redeem a short-lived, single-recipient share.
create schema if not exists private;
create table private.code_transfers (
 id uuid primary key default gen_random_uuid(),
 sender_id uuid not null references auth.users(id) on delete cascade,
 recipient_id uuid references auth.users(id) on delete cascade,
 code_hash text not null unique,
 payload text,
 file_id uuid references public.file_transfers(id) on delete cascade,
 expires_at timestamptz not null default (now() + interval '10 minutes'),
 check ((payload is not null) <> (file_id is not null)),
 check (octet_length(payload) <= 65536)
);
create index on private.code_transfers(expires_at);
create index on private.code_transfers(sender_id);
create table private.code_transfer_limits (
 user_id uuid primary key references auth.users(id) on delete cascade,
 window_at timestamptz not null, attempts integer not null
);
alter table private.code_transfers enable row level security;
alter table private.code_transfer_limits enable row level security;
revoke all on private.code_transfers, private.code_transfer_limits from public, anon, authenticated;

create function private.code_transfer_action(p_action text, p_code text default null, p_text text default null, p_transfer_id uuid default null, p_share_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 u uuid := auth.uid(); n integer; c text; s private.code_transfers; f public.file_transfers;
begin
 if u is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then
  return jsonb_build_object('ok',false,'error','unauthorized');
 end if;
 insert into private.code_transfer_limits values (u,now(),1)
 on conflict (user_id) do update set
 attempts = case when private.code_transfer_limits.window_at < now()-interval '1 minute' then 1 else private.code_transfer_limits.attempts+1 end,
 window_at = case when private.code_transfer_limits.window_at < now()-interval '1 minute' then now() else private.code_transfer_limits.window_at end
 returning attempts into n;
 if n > 20 then return jsonb_build_object('ok',false,'error','rate_limited'); end if;
 delete from private.code_transfers where expires_at <= now();
 if p_action in ('create_text','create_file') then
  if p_action='create_text' and (p_text is null or length(btrim(p_text))=0 or octet_length(p_text)>65536) then
   return jsonb_build_object('ok',false,'error','invalid_text');
  end if;
  if p_action='create_file' then
   if not exists(select 1 from public.pro_entitlements where user_id=u and status='active' and (expires_at is null or expires_at>now())) then
    return jsonb_build_object('ok',false,'error','pro_required');
   end if;
   select * into f from public.file_transfers where id=p_transfer_id and user_id=u and status='ready' and expires_at>now();
   if not found then return jsonb_build_object('ok',false,'error','file_unavailable'); end if;
  end if;
  c := upper(encode(extensions.gen_random_bytes(6),'hex'));
  insert into private.code_transfers(sender_id,code_hash,payload,file_id)
  values(u,encode(extensions.digest(c,'sha256'),'hex'),case when p_action='create_text' then p_text end,case when p_action='create_file' then f.id end) returning * into s;
  return jsonb_build_object('ok',true,'code',c,'shareId',s.id,'expiresAt',s.expires_at);
 elsif p_action='claim' then
  c := upper(replace(btrim(p_code),'-',''));
  if c is null or c !~ '^[0-9A-F]{12}$' then return jsonb_build_object('ok',false,'error','code_not_available'); end if;
  select * into s from private.code_transfers where code_hash=encode(extensions.digest(c,'sha256'),'hex') and expires_at>now() for update;
  if not found or s.sender_id=u or (s.recipient_id is not null and s.recipient_id<>u) then
   return jsonb_build_object('ok',false,'error','code_not_available');
  end if;
  if s.file_id is not null then
   select * into f from public.file_transfers where id=s.file_id and status='ready' and expires_at>now();
   if not found then return jsonb_build_object('ok',false,'error','file_unavailable'); end if;
  end if;
  update private.code_transfers set recipient_id=u where id=s.id;
  return jsonb_build_object('ok',true,'shareId',s.id,'text',s.payload,'file',case when s.file_id is not null then jsonb_build_object('name',f.file_name,'size',f.size_bytes) end);
 elsif p_action='download' then
  select * into s from private.code_transfers where id=p_share_id and recipient_id=u and expires_at>now();
  if not found then return jsonb_build_object('ok',false,'error','code_not_available'); end if;
  select * into f from public.file_transfers where id=s.file_id and status='ready' and expires_at>now();
  if not found then return jsonb_build_object('ok',false,'error','file_unavailable'); end if;
  return jsonb_build_object('ok',true,'objectKey',f.object_key,'fileName',f.file_name);
 elsif p_action='cancel' then
  delete from private.code_transfers where id=p_share_id and sender_id=u and recipient_id is null;
  return jsonb_build_object('ok',true);
 end if;
 return jsonb_build_object('ok',false,'error','invalid_action');
end $$;
revoke all on function private.code_transfer_action(text,text,text,uuid,uuid) from public,anon;
grant usage on schema private to authenticated;
grant execute on function private.code_transfer_action(text,text,text,uuid,uuid) to authenticated;
create function public.code_transfer_action(p_action text, p_code text default null, p_text text default null, p_transfer_id uuid default null, p_share_id uuid default null)
returns jsonb language sql security invoker set search_path='' as $$
 select private.code_transfer_action(p_action,p_code,p_text,p_transfer_id,p_share_id);
$$;
revoke all on function public.code_transfer_action(text,text,text,uuid,uuid) from public,anon;
grant execute on function public.code_transfer_action(text,text,text,uuid,uuid) to authenticated;

create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('clipbridge-code-expiry', '* * * * *',
 $$delete from private.code_transfers where expires_at <= now(); delete from private.code_transfer_limits where window_at < now()-interval '1 day';$$);
