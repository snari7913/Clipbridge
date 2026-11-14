alter table auth.users add column email text;
alter table auth.users add column email_confirmed_at timestamptz;
update auth.users set email = 'snari7913@gmail.com', email_confirmed_at = now()
  where id = '00000000-0000-4000-8000-000000000001';
\ir ../supabase/beta-testers.sql
\ir ../supabase/tester-personalization.sql
\ir ../supabase/beta-testers.sql
\ir ../supabase/tester-personalization.sql

do $$
declare owner_id uuid := '00000000-0000-4000-8000-000000000001';
  tester_id uuid := '00000000-0000-4000-8000-000000000002';
  outsider_id uuid := '00000000-0000-4000-8000-000000000003';
  invitation jsonb; expired jsonb; paid jsonb; result jsonb;
  paid_expires timestamptz := now() + interval '30 days';
begin
  assert not has_table_privilege('authenticated', 'public.beta_tester_invites', 'SELECT');
  assert not has_table_privilege('authenticated', 'public.pro_entitlements', 'INSERT');
  assert not has_function_privilege('anon', 'public.redeem_tester_invite(text)', 'EXECUTE');
  perform set_config('request.jwt.claim.sub', tester_id::text, true);
  set local role authenticated;
  assert not public.is_clipbridge_developer();
  begin
    perform public.create_tester_invite();
    raise exception 'Non-developer issued an invitation';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  assert public.is_clipbridge_developer();
  invitation := public.create_tester_invite();
  assert invitation->>'token' ~ '^[0-9a-f]{64}$';
  perform set_config('request.jwt.claim.sub', tester_id::text, true);
  result := public.redeem_tester_invite(invitation->>'token');
  assert (result->>'pro')::boolean;
  assert not (result->>'developer')::boolean;
  begin
    perform public.redeem_tester_invite(invitation->>'token');
    raise exception 'Existing Pro registered again';
  exception when raise_exception then if sqlerrm <> 'already_pro' then raise; end if; end;
  perform set_config('request.jwt.claim.sub', outsider_id::text, true);
  begin
    perform public.redeem_tester_invite(invitation->>'token');
    raise exception 'A used invitation was redeemed by another account';
  exception when raise_exception then if sqlerrm <> 'invite_used' then raise; end if; end;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  expired := public.create_tester_invite();
  reset role;
  update public.beta_tester_invites set expires_at = now() - interval '1 second'
    where token_hash = encode(sha256(convert_to(expired->>'token', 'UTF8')), 'hex');
  update public.pro_entitlements set status = 'revoked' where user_id = tester_id;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', tester_id::text, true);
  result := public.redeem_tester_invite(invitation->>'token');
  assert not (result->>'pro')::boolean;
  begin
    perform public.redeem_tester_invite(expired->>'token');
    raise exception 'Expired invitation was redeemed';
  exception when raise_exception then if sqlerrm <> 'invite_expired' then raise; end if; end;
  -- An unconfirmed email cannot impersonate the developer.
  reset role;
  insert into public.pro_entitlements(user_id,status,source,expires_at)
    values (outsider_id,'active','paid',paid_expires);
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  paid := public.create_tester_invite();
  perform set_config('request.jwt.claim.sub',outsider_id::text,true);
  begin
    perform public.redeem_tester_invite(paid->>'token');
    raise exception 'A paid account consumed a fresh invite';
  exception when raise_exception then if sqlerrm <> 'already_pro' then raise; end if; end;
  reset role;
  assert exists(select 1 from public.pro_entitlements where user_id=outsider_id and source='paid' and expires_at=paid_expires);
  assert exists(select 1 from public.beta_tester_invites where token_hash=encode(sha256(convert_to(paid->>'token','UTF8')),'hex') and redeemed_by is null);
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',tester_id::text,true);
  result := public.redeem_tester_invite(paid->>'token');
  assert (result->>'pro')::boolean;
  reset role;
  update auth.users set email_confirmed_at = null where id = owner_id;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  assert not public.is_clipbridge_developer();
  reset role;
end;
$$;

do $$
declare invitation jsonb; preview jsonb; card jsonb;
  owner_id uuid := '00000000-0000-4000-8000-000000000001';
  newcomer uuid := gen_random_uuid();
begin
  update auth.users set email_confirmed_at=now() where id=owner_id;
  insert into auth.users(id,email,email_confirmed_at) values(newcomer,'named-test@example.invalid',now());
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  set local role authenticated;
  invitation:=public.create_named_tester_invite('  별명 테스트  ');
  assert invitation->>'invitee_name'='별명 테스트';
  assert invitation->>'invite_id' is not null;
  begin
    perform public.create_named_tester_invite(' ');
    raise exception 'Empty name accepted';
  exception when raise_exception then if sqlerrm<>'invalid_invitee_name' then raise; end if; end;
  set local role anon;
  preview:=public.get_tester_invite_preview(invitation->>'token');
  assert preview->>'invitee_name'='별명 테스트';
  card:=public.get_tester_invite_card((invitation->>'invite_id')::uuid);
  assert card=jsonb_build_object('invitee_name','별명 테스트');
  assert not (card ? 'token');
  perform set_config('request.jwt.claim.sub',newcomer::text,true);
  set local role authenticated;
  begin
    perform public.create_named_tester_invite('Forbidden');
    raise exception 'Non-developer created a named invite';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  perform set_config('request.headers','{"user-agent":"Mozilla/5.0 iPhone Mobile"}',true);
  begin
    perform public.redeem_tester_invite(invitation->>'token');
    raise exception 'Mobile claimed a tester invitation';
  exception when raise_exception then if sqlerrm<>'desktop_required' then raise; end if; end;
  assert not (public.get_account_access()->>'pro')::boolean;
  assert public.get_tester_invite_preview(invitation->>'token') is not null;
  perform set_config('request.headers','{"user-agent":"Mozilla/5.0 Windows NT 10.0"}',true);
  assert (public.redeem_tester_invite(invitation->>'token')->>'pro')::boolean;
  assert public.get_tester_invite_card((invitation->>'invite_id')::uuid) is null;
  begin
    perform public.get_tester_invite_preview(invitation->>'token');
    raise exception 'Used invite preview remained available';
  exception when raise_exception then if sqlerrm<>'invite_used' then raise; end if; end;
  reset role;
end;
$$;
