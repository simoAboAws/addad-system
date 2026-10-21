-- اختبار app_bootstrap: نفس صلاحيات RLS (كل شركة بتشوف زبائنها بس)
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000e1','bboss@addad.local'),
 ('00000000-0000-0000-0000-0000000000e2','bstaff@addad.local'),
 ('00000000-0000-0000-0000-0000000000e3','bother@addad.local');
insert into companies(id,name) values ('30000000-0000-0000-0000-000000000001','أ'), ('30000000-0000-0000-0000-000000000002','ب');
insert into profiles(id,company_id,username,full_name,role,permissions) values
 ('00000000-0000-0000-0000-0000000000e1','30000000-0000-0000-0000-000000000001','bboss','مدير','company_admin','{}'),
 ('00000000-0000-0000-0000-0000000000e2','30000000-0000-0000-0000-000000000001','bstaff','موظف','staff','{"readings":true}'),
 ('00000000-0000-0000-0000-0000000000e3','30000000-0000-0000-0000-000000000002','bother','غريب','company_admin','{}');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}',true);
select save_customer('{"name":"زبون أ1","charge_fee":false}');
select save_customer('{"name":"زبون أ2","charge_fee":false}');
do $$ declare b jsonb := app_bootstrap(); begin
  assert b -> 'profile' ->> 'username' = 'bboss', 'profile';
  assert b -> 'company' ->> 'name' = 'أ', 'company';
  assert b -> 'settings' is not null, 'settings';
  assert jsonb_array_length(b -> 'customers') = 2, 'customers';
  assert b ? 'smsStatus' and b ? 'unread', 'admin extras';
end $$;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated"}',true);
do $$ declare b jsonb := app_bootstrap(); begin
  assert jsonb_array_length(b -> 'customers') = 2, 'staff customers';
  assert not (b ? 'smsStatus'), 'staff got admin extras';
end $$;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000e3","role":"authenticated"}',true);
do $$ declare b jsonb := app_bootstrap(); begin
  assert jsonb_array_length(b -> 'customers') = 0, 'cross-company leak';
end $$;
reset role;
set local role anon;
do $$ begin perform app_bootstrap(); raise exception 'anon allowed';
exception when insufficient_privilege then null; end $$;
reset role;
select 'BOOTSTRAP TESTS PASSED' as result;
rollback;
