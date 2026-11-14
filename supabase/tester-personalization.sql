-- Names are only disclosed to holders of the unguessable invitation/card ID.
alter table public.beta_tester_invites add column if not exists invitee_name text;
alter table public.beta_tester_invites drop constraint if exists beta_tester_invitee_name_length;
alter table public.beta_tester_invites add constraint beta_tester_invitee_name_length check (invitee_name is null or char_length(invitee_name) between 1 and 40);

create or replace function public.create_named_tester_invite(p_invitee_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(regexp_replace(p_invitee_name, '[[:cntrl:]]', '', 'g')); result jsonb; v_id uuid;
begin
  if not public.is_clipbridge_developer() then raise exception 'forbidden'; end if;
  if v_name is null or char_length(v_name) not between 1 and 40 then raise exception 'invalid_invitee_name'; end if;
  result := public.create_tester_invite();
  update public.beta_tester_invites set invitee_name=v_name
    where token_hash=encode(sha256(convert_to(result->>'token','UTF8')),'hex') returning id into v_id;
  return result || jsonb_build_object('invite_id',v_id,'invitee_name',v_name);
end;
$$;

create or replace function public.get_tester_invite_preview(p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare invitation public.beta_tester_invites; v_token text := lower(btrim(p_token));
begin
  if v_token is null or v_token !~ '^[0-9a-f]{64}$' then raise exception 'invalid_invite'; end if;
  select * into invitation from public.beta_tester_invites where token_hash=encode(sha256(convert_to(v_token,'UTF8')),'hex');
  if not found then raise exception 'invalid_invite'; end if;
  if invitation.redeemed_by is not null then raise exception 'invite_used'; end if;
  if invitation.expires_at<=now() then raise exception 'invite_expired'; end if;
  return jsonb_build_object('invite_id',invitation.id,'invitee_name',invitation.invitee_name,'expires_at',invitation.expires_at);
end;
$$;

create or replace function public.get_tester_invite_card(p_invite_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('invitee_name',invitee_name) from public.beta_tester_invites
    where id=p_invite_id and redeemed_by is null and expires_at>now();
$$;

revoke all on function public.create_named_tester_invite(text) from public, anon;
grant execute on function public.create_named_tester_invite(text) to authenticated;
revoke all on function public.get_tester_invite_preview(text),public.get_tester_invite_card(uuid) from public;
grant execute on function public.get_tester_invite_preview(text),public.get_tester_invite_card(uuid) to anon,authenticated;

create or replace function public.redeem_tester_invite(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare invitation public.beta_tester_invites; v_token text := lower(trim(p_token));
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'user-agent','') ~* '(Android|iPhone|iPad|iPod|Mobile)' then raise exception 'desktop_required'; end if;
  if v_token is null or v_token !~ '^[0-9a-f]{64}$' then raise exception 'invalid_invite'; end if;
  -- Serialize different invitations claimed by the same account.
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 2));
  select * into invitation from public.beta_tester_invites
    where token_hash = encode(sha256(convert_to(v_token, 'UTF8')), 'hex') for update;
  if not found then raise exception 'invalid_invite'; end if;
  if invitation.redeemed_by is not null then
    if invitation.redeemed_by = auth.uid() then
      -- Reopening a used link must neither grant again nor undo revocation.
      if (public.get_account_access()->>'pro')::boolean then raise exception 'already_pro'; end if;
      return public.get_account_access();
    end if;
    raise exception 'invite_used';
  end if;
  if invitation.expires_at <= clock_timestamp() then raise exception 'invite_expired'; end if;
  if (public.get_account_access()->>'pro')::boolean then raise exception 'already_pro'; end if;
  insert into public.pro_entitlements(user_id, status, source, granted_at, expires_at)
    values (auth.uid(), 'active', 'beta-tester', clock_timestamp(), null)
    on conflict (user_id) do update set status = 'active', source = 'beta-tester',
      granted_at = clock_timestamp(), expires_at = null, updated_at = clock_timestamp()
    where pro_entitlements.status <> 'active'
      or (pro_entitlements.expires_at is not null and pro_entitlements.expires_at <= clock_timestamp());
  -- Also preserve an entitlement granted concurrently by another service.
  if not found then raise exception 'already_pro'; end if;
  update public.beta_tester_invites set redeemed_by = auth.uid(), redeemed_at = clock_timestamp()
    where id = invitation.id;
  return public.get_account_access();
end;
$$;


notify pgrst, 'reload schema';
