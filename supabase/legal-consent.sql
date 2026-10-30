begin;
create table if not exists public.legal_consents (
  user_id uuid not null references auth.users(id) on delete cascade,
  version text not null,
  accepted_at timestamptz not null default now(),
  primary key (user_id, version)
);
alter table public.legal_consents enable row level security;
revoke all on public.legal_consents from public, anon, authenticated;
create or replace function public.has_legal_consent() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.legal_consents where user_id = auth.uid() and version = '2026-10-30');
$$;
create or replace function public.accept_legal_consent(p_version text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if p_version is distinct from '2026-10-30' then raise exception 'unsupported_legal_version'; end if;
  insert into public.legal_consents(user_id, version) values(auth.uid(), p_version) on conflict do nothing;
end;
$$;
revoke all on function public.has_legal_consent(), public.accept_legal_consent(text) from public, anon;
grant execute on function public.has_legal_consent(), public.accept_legal_consent(text) to authenticated;
notify pgrst, 'reload schema';
commit;
