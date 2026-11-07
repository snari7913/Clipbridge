\ir ../supabase/device-selection.sql
\ir ../supabase/device-selection.sql
do $$
declare result jsonb; original_pair text;
begin
  assert not has_table_privilege('authenticated','public.account_device_pairs','SELECT');
  assert not has_table_privilege('authenticated','public.account_device_pairs','INSERT');
  assert not has_function_privilege('anon','public.select_account_device(text,text,boolean)','EXECUTE');
  perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
  set local role authenticated;
  assert public.get_account_device_pair('pc-a') is null;
  result:=public.select_account_device('pc-a','phone-a',false);
  assert result->>'peer_device_id'='phone-a' and not (result->>'confirmed')::boolean;
  assert public.get_account_device_pair('phone-a')->>'peer_device_id'='pc-a';
  original_pair:=result->>'pair_id';
  result:=public.select_account_device('pc-b','phone-a',false);
  assert result->>'error'='selection_required';
  assert public.get_account_device_pair('pc-b') is null;
  -- Explicit choice changes both ends; the old partner is disconnected.
  result:=public.select_account_device('pc-b','phone-a',true);
  assert (result->>'confirmed')::boolean;
  assert result->'affected_device_ids' @> '["pc-a","pc-b","phone-a"]'::jsonb;
  assert public.get_account_device_pair('pc-a') is null;
  assert public.get_account_device_pair('phone-a')->>'peer_device_id'='pc-b';
  assert result->>'pair_id'<>original_pair;
  -- PC to PC remains available, and disjoint pairs can coexist.
  perform public.select_account_device('pc-a','pc-c',true);
  assert public.get_account_device_pair('pc-c')->>'peer_device_id'='pc-a';
  assert public.get_account_device_pair('pc-b')->>'peer_device_id'='phone-a';
  perform public.clear_account_device_pair('pc-b');
  assert public.get_account_device_pair('phone-a') is null;
  assert public.get_account_device_pair('pc-b') is null;
  begin
    perform public.select_account_device('pc-a','pc-a',true);
    raise exception 'self pairing accepted';
  exception when others then assert sqlerrm='invalid_device'; end;
  -- Other accounts cannot inspect or overwrite this user's selection.
  perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
  assert public.get_account_device_pair('pc-a') is null;
  perform public.select_account_device('pc-a','phone-other',true);
  perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
  assert public.get_account_device_pair('pc-a')->>'peer_device_id'='pc-c';
  reset role;
  assert not exists(select 1 from public.account_device_pairs a left join public.account_device_pairs b
    on b.user_id=a.user_id and b.device_id=a.peer_device_id and b.peer_device_id=a.device_id and b.pair_id=a.pair_id where b.device_id is null);
end;
$$;
