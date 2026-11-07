begin;
create table if not exists public.account_device_pairs (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id text not null check(char_length(device_id) between 1 and 200),
  peer_device_id text not null check(char_length(peer_device_id) between 1 and 200),
  pair_id uuid not null,
  confirmed boolean not null default false,
  primary key(user_id,device_id),
  check(device_id<>peer_device_id)
);
alter table public.account_device_pairs enable row level security;
revoke all on public.account_device_pairs from public,anon,authenticated;
create or replace function public.get_account_device_pair(p_device_id text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('peer_device_id',peer_device_id,'pair_id',pair_id,'confirmed',confirmed)
    from public.account_device_pairs where user_id=auth.uid() and device_id=p_device_id;
$$;
create or replace function public.select_account_device(p_device_id text,p_peer_id text,p_confirm boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare existing jsonb; new_pair uuid; affected text[];
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_device_id is null or p_peer_id is null or char_length(trim(p_device_id)) not between 1 and 200
     or char_length(trim(p_peer_id)) not between 1 and 200 or p_device_id=p_peer_id then raise exception 'invalid_device'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,3));
  existing:=public.get_account_device_pair(p_device_id);
  if existing->>'peer_device_id'=p_peer_id then
    if p_confirm then update public.account_device_pairs set confirmed=true where user_id=auth.uid() and pair_id=(existing->>'pair_id')::uuid; end if;
    return public.get_account_device_pair(p_device_id) || jsonb_build_object('affected_device_ids',jsonb_build_array(p_device_id,p_peer_id));
  end if;
  if not p_confirm and exists(select 1 from public.account_device_pairs where user_id=auth.uid() and device_id in(p_device_id,p_peer_id)) then
    return jsonb_build_object('error','selection_required');
  end if;
  select array_agg(device_id) into affected from public.account_device_pairs where user_id=auth.uid() and pair_id in(
    select pair_id from public.account_device_pairs where user_id=auth.uid() and device_id in(p_device_id,p_peer_id));
  delete from public.account_device_pairs where user_id=auth.uid() and pair_id in(
    select pair_id from public.account_device_pairs where user_id=auth.uid() and device_id in(p_device_id,p_peer_id));
  new_pair:=gen_random_uuid();
  insert into public.account_device_pairs(user_id,device_id,peer_device_id,pair_id,confirmed) values
    (auth.uid(),p_device_id,p_peer_id,new_pair,p_confirm), (auth.uid(),p_peer_id,p_device_id,new_pair,p_confirm);
  return public.get_account_device_pair(p_device_id) || jsonb_build_object('affected_device_ids',to_jsonb(coalesce(affected,array[]::text[]) || array[p_device_id,p_peer_id]));
end;
$$;
create or replace function public.clear_account_device_pair(p_device_id text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,3));
  delete from public.account_device_pairs where user_id=auth.uid() and pair_id in(
    select pair_id from public.account_device_pairs where user_id=auth.uid() and device_id=p_device_id);
end;
$$;
revoke all on function public.get_account_device_pair(text),public.select_account_device(text,text,boolean),public.clear_account_device_pair(text) from public,anon;
grant execute on function public.get_account_device_pair(text),public.select_account_device(text,text,boolean),public.clear_account_device_pair(text) to authenticated;
alter table public.file_transfers add column if not exists target_device_id text;
notify pgrst,'reload schema';
commit;
