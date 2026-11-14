-- Developer-issued, single-use Pro invitations. No client can write entitlements.
create table if not exists public.beta_tester_invites (
  id uuid primary key default gen_random_uuid(),
  issuer_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default (clock_timestamp() + interval '7 days'),
  redeemed_by uuid references auth.users(id) on delete cascade,
  redeemed_at timestamptz,
  check ((redeemed_by is null) = (redeemed_at is null))
);
create index if not exists beta_tester_invites_issuer_idx on public.beta_tester_invites(issuer_id, created_at);
alter table public.beta_tester_invites enable row level security;
revoke all on public.beta_tester_invites from public, anon, authenticated;

create or replace function public.is_clipbridge_developer()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users where id = auth.uid()
    and lower(email) = 'snari7913@gmail.com' and email_confirmed_at is not null);
$$;

create or replace function public.get_account_access()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('developer', public.is_clipbridge_developer(), 'pro', exists (
    select 1 from public.pro_entitlements where user_id = auth.uid() and status = 'active'
      and (expires_at is null or expires_at > now())
  ));
$$;

create or replace function public.create_tester_invite()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_token text; v_expires timestamptz;
begin
  if not public.is_clipbridge_developer() then raise exception 'forbidden'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 1));
  if (select count(*) from public.beta_tester_invites where issuer_id = auth.uid()
      and created_at > clock_timestamp() - interval '1 hour') >= 30 then
    raise exception 'rate_limited';
  end if;
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.beta_tester_invites(issuer_id, token_hash)
    values (auth.uid(), encode(sha256(convert_to(v_token, 'UTF8')), 'hex'))
    returning expires_at into v_expires;
  return jsonb_build_object('token', v_token, 'expires_at', v_expires);
end;
$$;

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

revoke all on function public.is_clipbridge_developer(), public.get_account_access(),
  public.create_tester_invite(), public.redeem_tester_invite(text) from public, anon;
grant execute on function public.is_clipbridge_developer(), public.get_account_access(),
  public.create_tester_invite(), public.redeem_tester_invite(text) to authenticated;
