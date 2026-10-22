-- اختبار سجل أخطاء الأجهزة
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000f1','ebos@addad.local'),('00000000-0000-0000-0000-0000000000f2','edev@addad.local');
insert into companies(id,name) values ('40000000-0000-0000-0000-000000000001','أخطاء');
insert into profiles(id,company_id,username,full_name,role,permissions) values
 ('00000000-0000-0000-0000-0000000000f1','40000000-0000-0000-0000-000000000001','ebos','مدير','company_admin','{}'),
 ('00000000-0000-0000-0000-0000000000f2',null,'edev','مطوّر','platform_admin','{}');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}',true);
do $$ begin
  assert log_client_errors('[{"message":"TypeError: x is undefined","stack":"at a (js/main.js:1)","route":"#/round","hits":3}]') = 1, 'insert';
  assert log_client_errors('[{"message":""}]') = 0, 'empty skipped';
  assert log_client_errors('"bad"') = 0, 'non-array';
  assert (select count(*) from client_errors) = 0, 'company admin can read errors';
end $$;
do $$ begin perform clear_client_errors(); raise exception 'admin cleared';
exception when others then assert sqlerrm like '%لمطوّر المنصة فقط%', sqlerrm; end $$;
-- حد 100 بالساعة
do $$ declare n int := 0; arr jsonb; begin
  arr := (select jsonb_agg(jsonb_build_object('message', 'e' || g)) from generate_series(1, 20) g);
  for i in 1..6 loop n := n + log_client_errors(arr); end loop;
  assert n = 99, 'rate limit ' || n;  -- 1 من قبل + 99 = 100
end $$;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated"}',true);
do $$ begin
  assert (select count(*) from client_errors) = 100, 'platform sees';
  assert (select company_id from client_errors where message like 'TypeError%') = '40000000-0000-0000-0000-000000000001', 'company';
  assert (select hits from client_errors where message like 'TypeError%') = 3, 'hits';
end $$;
select clear_client_errors();
do $$ begin assert (select count(*) from client_errors) = 0, 'cleared'; end $$;
reset role;
set local role anon;
do $$ begin perform log_client_errors('[]'); raise exception 'anon allowed';
exception when insufficient_privilege then null; end $$;
reset role;
select 'ERRORS TESTS PASSED' as result;
rollback;
