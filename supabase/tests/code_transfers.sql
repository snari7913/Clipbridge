-- Transactional integration test. No users, transfers or counters survive.
begin;
do $$
declare a uuid; b uuid; c uuid := gen_random_uuid(); r jsonb; code text; sid uuid; fid uuid := gen_random_uuid();
begin
 select id into a from auth.users order by created_at limit 1;
 select id into b from auth.users where id<>a order by created_at limit 1;
 if b is null then raise exception 'Two existing accounts required'; end if;
 insert into auth.users(id,email) values(c,'clipbridge-test-'||c::text||'@example.invalid');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated')::text,true);
 r:=public.code_transfer_action('create_text',p_text=>'코드 전송 테스트 ✓');
 assert (r->>'ok')::boolean, r::text;
 code:=r->>'code'; sid:=(r->>'shareId')::uuid;
 assert length(code)=12;
 assert (select code_hash<>code from private.code_transfers where id=sid);
 r:=public.code_transfer_action('claim',p_code=>code);
 assert r->>'error'='code_not_available','Sender must not claim own code';
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated')::text,true);
 r:=public.code_transfer_action('claim',p_code=>lower(code));
 assert r->>'text'='코드 전송 테스트 ✓',r::text;
 r:=public.code_transfer_action('claim',p_code=>code);
 assert (r->>'ok')::boolean,'Same-recipient retry must work';
 perform set_config('request.jwt.claims',jsonb_build_object('sub',c,'role','authenticated')::text,true);
 r:=public.code_transfer_action('claim',p_code=>code);
 assert r->>'error'='code_not_available','A third account cannot reuse the code';
 r:=public.code_transfer_action('download',p_share_id=>sid);
 assert r->>'error'='code_not_available','A third account cannot download';
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated')::text,true);
 r:=public.code_transfer_action('cancel',p_share_id=>sid);
 assert exists(select 1 from private.code_transfers where id=sid),'Claimed share cannot be cancelled';
 update private.code_transfers set expires_at=now()-interval '1 second' where id=sid;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated')::text,true);
 r:=public.code_transfer_action('claim',p_code=>code);
 assert r->>'error'='code_not_available','Expired code rejected';
 r:=public.code_transfer_action('create_text',p_text=>repeat('가',30000));
 assert r->>'error'='invalid_text','UTF-8 byte limit enforced';
 -- Reuse the existing file pipeline and verify Pro is required only for sending.
 perform set_config('request.jwt.claims',jsonb_build_object('sub',c,'role','authenticated')::text,true);
 r:=public.code_transfer_action('create_file',p_transfer_id=>fid);
 assert r->>'error'='pro_required','Free account cannot send files';
 insert into public.pro_entitlements(user_id,status) values(a,'active')
 on conflict(user_id) do update set status='active',expires_at=null;
 insert into public.file_transfers(id,user_id,object_key,file_name,mime_type,size_bytes,status,sender_device_id)
 values(fid,a,a::text||'/'||fid::text,'sample.bin','application/octet-stream',2147483648,'ready','test');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated')::text,true);
 r:=public.code_transfer_action('create_file',p_transfer_id=>fid);
 assert (r->>'ok')::boolean,r::text;
 code:=r->>'code'; sid:=(r->>'shareId')::uuid;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',c,'role','authenticated')::text,true);
 r:=public.code_transfer_action('claim',p_code=>code);
 assert r->'file'->>'name'='sample.bin','Free recipient can receive';
 r:=public.code_transfer_action('download',p_share_id=>sid);
 assert r->>'objectKey'=a::text||'/'||fid::text,'Bound recipient can download';
 update private.code_transfer_limits set attempts=20,window_at=now() where user_id=b;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated')::text,true);
 r:=public.code_transfer_action('claim',p_code=>'000000000000');
 assert r->>'error'='rate_limited','Rate limit enforced';
 perform set_config('request.jwt.claims','{}',true);
 r:=public.code_transfer_action('claim',p_code=>code);
 assert r->>'error'='unauthorized','Authentication required';
end $$;
rollback;
