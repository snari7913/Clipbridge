\ir ../supabase/legal-consent.sql
\ir ../supabase/legal-consent.sql
do $$
begin
  assert not has_table_privilege('authenticated', 'public.legal_consents', 'INSERT');
  assert not has_table_privilege('authenticated', 'public.legal_consents', 'SELECT');
  assert not has_function_privilege('anon', 'public.accept_legal_consent(text)', 'EXECUTE');
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
  set local role authenticated;
  assert not public.has_legal_consent();
  begin
    perform public.accept_legal_consent('old-version');
    raise exception 'wrong version allowed';
  exception when others then
    assert sqlerrm = 'unsupported_legal_version';
  end;
  perform public.accept_legal_consent('2026-10-30');
  perform public.accept_legal_consent('2026-10-30');
  assert public.has_legal_consent();
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', true);
  assert not public.has_legal_consent();
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.accept_legal_consent('2026-10-30');
    raise exception 'anonymous accepted';
  exception when others then
    assert sqlerrm = 'authentication_required';
  end;
  reset role;
  assert (select count(*) = 1 from public.legal_consents);
end;
$$;
