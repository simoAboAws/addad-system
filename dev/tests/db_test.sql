-- اختبار المحاسب الآلي والصلاحيات على قاعدة محلية (dev فقط)
\set ON_ERROR_STOP 1
begin;
-- مستخدمين
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-00000000000a','dev@addad.local'),
 ('00000000-0000-0000-0000-00000000000b','boss@addad.local'),
 ('00000000-0000-0000-0000-00000000000c','sami@addad.local'),
 ('00000000-0000-0000-0000-00000000000d','other@addad.local');
insert into companies(id,name,max_customers,max_staff) values
 ('10000000-0000-0000-0000-000000000001','أحمد عاشور للكهرباء',3,1),
 ('10000000-0000-0000-0000-000000000002','شركة ثانية',10,1);
insert into profiles(id,company_id,username,full_name,role,permissions) values
 ('00000000-0000-0000-0000-00000000000a',null,'dev','المطوّر','platform_admin','{}'),
 ('00000000-0000-0000-0000-00000000000b','10000000-0000-0000-0000-000000000001','boss','أحمد','company_admin','{}'),
 ('00000000-0000-0000-0000-00000000000c','10000000-0000-0000-0000-000000000001','sami','سامي','staff','{"readings":true}'),
 ('00000000-0000-0000-0000-00000000000d','10000000-0000-0000-0000-000000000002','other','غريب','company_admin','{}');

-- الحسابات الصافية للتقريب
do $$ begin
  assert round_half_down(24.50) = 24, '24.50';
  assert round_half_down(30.49) = 30, '30.49';
  assert round_half_down(30.51) = 31, '30.51';
  assert (select final from calc_bill(20,1,35,0.7)) = 24, 'ex 20';
  assert (select final from calc_bill(25,1,35,0.7)) = 25, 'ex 25';
  assert (select final from calc_bill(30,1,35,0.7)) = 30, 'ex 30';
  assert (select final from calc_bill(30.51,1,35,0.7)) = 31, 'ex 30.51';
  assert (select min_applied from calc_bill(20,1,35,0.7)), 'min applied';
end $$;

-- كمدير الشركة
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',true);
select update_settings('{"price_general":1,"price_special":0.8,"transfer_number":"0599373282"}');
select save_customer('{"name":"محمد","phone":"0599000001","initial_reading":1405.5,"charge_fee":false}');
select save_customer('{"name":"خالد","phone":"0599000002","initial_reading":100,"is_special":true}');
select save_customer('{"name":"ليلى","phone":"0599000003","initial_reading":0,"charge_fee":false,"opening_balance":10}');
do $$ begin
  perform save_customer('{"name":"رابع"}');
  raise exception 'limit not enforced';
exception when others then assert sqlerrm like '%الأقصى%', sqlerrm; end $$;
select open_cycle();
select open_cycle('2026-10-22');  -- دورة 2
-- كالموظف
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}',true);
do $$
declare cy uuid := (select id from cycles where number=2); m uuid := (select id from customers where name='محمد');
  l uuid := (select id from customers where name='ليلى'); k uuid := (select id from customers where name='خالد'); res jsonb;
begin
  res := submit_reading('20000000-0000-0000-0000-000000000001', m, cy, 1430.5);
  assert res->>'status'='ok', res::text;
  assert (res->'reading'->>'final_amount')::numeric = 25, res::text;
  -- تكرار من نفس الجهاز
  assert submit_reading('20000000-0000-0000-0000-000000000001', m, cy, 1430.5)->>'status'='duplicate';
  -- تعارض من جهاز ثاني
  assert submit_reading('20000000-0000-0000-0000-000000000009', m, cy, 1431)->>'status'='conflict';
  -- أقل من السابقة
  begin perform submit_reading(gen_random_uuid(), l, cy, -1); raise exception 'neg';
  exception when others then assert sqlerrm like '%غير صحيحة%', sqlerrm; end;
  res := submit_reading(gen_random_uuid(), l, cy, 20);   -- 20 → 24 (حد أدنى)
  assert (res->'reading'->>'final_amount')::numeric = 24 and (res->'reading'->>'min_applied')::boolean, res::text;
  assert (res->>'balance')::numeric = 34, res::text;     -- 10 دين قديم + 24
  begin perform submit_reading(gen_random_uuid(), k, cy, 50); raise exception 'lower';
  exception when others then assert sqlerrm like '%أقل من السابقة%', sqlerrm; end;
  res := submit_reading(gen_random_uuid(), k, cy, 40, true, 'تبديل عداد');
  assert (res->'reading'->>'final_amount')::numeric = 32, res::text; -- 40*0.8=32
  -- الموظف ما بيقدر يسجل دفعة
  begin perform record_payment(gen_random_uuid(), m, 10, 'cash'); raise exception 'perm';
  exception when others then assert sqlerrm like '%صلاحية%', sqlerrm; end;
  -- تعديل بدون سبب
  begin perform edit_reading((select id from readings where customer_id=m), 1432, ''); raise exception 'reason';
  exception when others then assert sqlerrm like '%إجباري%', sqlerrm; end;
  res := edit_reading((select id from readings where customer_id=m), 1432.5, 'خطأ كتابة');
  assert (res->>'balance')::numeric = 27, res::text;
end $$;
-- الرسالة
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',true);
select name, body, parts from prepare_cycle_messages((select id from cycles where number=2));
do $$ declare b text; begin
  select body into b from prepare_cycle_messages((select id from cycles where number=2)) where name='محمد';
  assert b = E'دورة 2 | فاتورتك 27ش\nالقراءة الحالية 1432.5 (السابقة 1405.5)\nتحويل 0599373282 جوال باي/بال باي', b;
  select body into b from prepare_cycle_messages((select id from cycles where number=2)) where name='ليلى';
  assert b like '%دين سابق 10ش | المطلوب 34ش%', b;
end $$;
select count(*) as queued from prepare_cycle_messages((select id from cycles where number=2), true) where message_id is not null;
-- بعد الإرسال الموظف ما بيعدّل
reset role;
update messages set status='sent', sent_at=now()-interval '49 hours';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}',true);
do $$ begin
  perform edit_reading((select r.id from readings r join customers c on c.id=r.customer_id where c.name='ليلى'), 21, 'x');
  raise exception 'locked not enforced';
exception when others then assert sqlerrm like '%للمدير فقط%', sqlerrm; end $$;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',true);
select record_payment(gen_random_uuid(), (select id from customers where name='ليلى'), 20, 'jawwal_pay', '', '', true)->>'balance' as layla_balance;
select name, balance, pay_status, late_days, compliance from customer_overview order by account_no;
-- صندوق الدورة: نقدي 30 (+ جوال باي 20 ما بينحسب بالكاش)، المعدود 25 → فرق -5
select record_payment(gen_random_uuid(), (select id from customers where name='محمد'), 30, 'cash');
do $$ declare r jsonb; begin
  r := close_cashbox((select id from cycles where number=2), 25, 'ناقص 5');
  assert (r->'closing'->>'expected_cash')::numeric = 30 and (r->'closing'->>'difference')::numeric = -5, r::text;
  r := close_cashbox((select id from cycles where number=2), 30);   -- إعادة المطابقة بتستبدل
  assert (r->'closing'->>'difference')::numeric = 0, r::text;
  assert (select count(*) from cash_closings) = 1, 'one closing per cycle';
end $$;
select check_overdue() as overdue_flagged;
select kind, title, body from notifications order by created_at;
-- عزل الشركات
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000d","role":"authenticated"}',true);
do $$ begin
  assert (select count(*) from customers) = 0, 'isolation customers';
  assert (select count(*) from ledger) = 0, 'isolation ledger';
  assert (select count(*) from companies) = 1, 'isolation companies';
end $$;
-- المفتاح ممنوع
do $$ begin perform * from company_secrets; raise exception 'secret readable';
exception when insufficient_privilege then null; end $$;
-- الدفتر ثابت
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',true);
do $$ begin update ledger set amount=0; raise exception 'ledger updatable';
exception when insufficient_privilege then null; end $$;
reset role;
do $$ begin update ledger set amount=0; raise exception 'ledger updatable by owner';
exception when others then assert sqlerrm like '%ثابتة%', sqlerrm; end $$;
-- انتهاء الاشتراك = قراءة فقط
update companies set expires_at = current_date - 1 where name like 'أحمد%';
set local role authenticated;
do $$ begin perform save_customer('{"name":"x"}'); raise exception 'expired not enforced';
exception when others then assert sqlerrm like '%انتهى اشتراك%', sqlerrm; end $$;
select jsonb_pretty(dashboard_stats()) is not null as dash_ok;
reset role;
select 'ALL TESTS PASSED' as result;
rollback;
