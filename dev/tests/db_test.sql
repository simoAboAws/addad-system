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
  -- الحد الأدنى: ≤ 0.7 كيلو → 25 ₪ ثابت، غير هيك الاستهلاك × السعر (سعر 35)
  assert (select final from calc_bill(0.2,35,0.7,25)) = 25, 'min 0.2';
  assert (select final from calc_bill(0.7,35,0.7,25)) = 25, 'min exactly 0.7';
  assert (select min_applied from calc_bill(0.7,35,0.7,25)), 'min applied at 0.7';
  assert (select final from calc_bill(0.72,35,0.7,25)) = 25, '0.72*35=25.2 → 25';
  assert (select not min_applied from calc_bill(0.72,35,0.7,25)), 'no min above 0.7';
  assert (select final from calc_bill(1,35,0.7,25)) = 35, '1 kWh';
  -- التقريب: 7.50 → 7 و 7.51 → 8
  assert (select final from calc_bill(7.5,1,0.7,25)) = 7, '7.50 → 7';
  assert (select final from calc_bill(7.51,1,0.7,25)) = 8, '7.51 → 8';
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
select save_customer(jsonb_build_object('id',(select id from customers where name='محمد'),'name','محمد','national_id','123456782'));
do $$ begin
  perform save_customer(jsonb_build_object('id',(select id from customers where name='خالد'),'name','خالد','national_id','123456782'));
  raise exception 'duplicate id allowed';
exception when others then assert sqlerrm like '%مسجّل لمشترك آخر%', sqlerrm; end $$;
do $$ begin
  perform save_customer(jsonb_build_object('id',(select id from customers where name='خالد'),'name','خالد','national_id','12ab'));
  raise exception 'bad id allowed';
exception when others then assert sqlerrm like '%9 أرقام%', sqlerrm; end $$;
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
  res := submit_reading(gen_random_uuid(), l, cy, 0.5);   -- 0.5 كيلو ≤ 0.7 → الحد الأدنى 25
  assert (res->'reading'->>'final_amount')::numeric = 25 and (res->'reading'->>'min_applied')::boolean, res::text;
  assert (res->>'balance')::numeric = 35, res::text;     -- 10 دين قديم + 25
  begin perform submit_reading(gen_random_uuid(), k, cy, 50); raise exception 'lower';
  exception when others then assert sqlerrm like '%أقل من السابقة%', sqlerrm; end;
  res := submit_reading(gen_random_uuid(), k, cy, 40, true, 'تبديل عداد');
  assert (res->'reading'->>'final_amount')::numeric = 32, res::text; -- 40*0.8=32
  -- الموظف ما بيقدر يسجل دفعة
  begin perform record_payment(gen_random_uuid(), m, 10, 'cash'); raise exception 'perm';
  exception when others then assert sqlerrm like '%صلاحية%', sqlerrm; end;
  -- تعديل بدون سبب
  begin perform edit_reading((select id from readings where customer_id=m), 1432, ''); raise exception 'reason';
  exception when others then assert sqlerrm like '%مطلوب%', sqlerrm; end;
  res := edit_reading((select id from readings where customer_id=m), 1432.5, 'خطأ كتابة');
  assert (res->>'balance')::numeric = 27, res::text;
end $$;
-- الرسالة
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',true);
select name, body, parts from prepare_cycle_messages((select id from cycles where number=2));
do $$ declare b text; begin
  select body into b from prepare_cycle_messages((select id from cycles where number=2)) where name='محمد';
  assert b = E'فاتورتك 27ش\nالقراءة الحالية 1432.5 (السابقة 1405.5)\nتحويل 0599373282 جوال باي/بال باي', b;
  select body into b from prepare_cycle_messages((select id from cycles where number=2)) where name='ليلى';
  assert b like '%دين سابق 10ش | المطلوب 35ش%', b;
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
exception when others then assert sqlerrm like '%صلاحية%' or sqlerrm like '%للمدير فقط%', sqlerrm; end $$;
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
-- المرحلة 8: فئات أسعار، رقم الدورة الحالية، حذف نهائي (شركة «other»، فاضية لسا من الدورات)
do $$ declare t jsonb; tid uuid; c uuid; r jsonb; cy uuid; begin
  -- رقم الدورة: ما في دورات ← الأساس 5، فأول دورة 6
  r := set_cycle_number(5);
  assert (r ->> 'next')::int = 6, r::text;
  r := open_cycle('2026-11-05');
  assert (r -> 'cycle' ->> 'number')::int = 6, 'first cycle = base + 1';
  -- تغيير رقم الدورة الحالية (ما في دورات قبلها)
  r := set_cycle_number(9);
  assert (r -> 'cycle' ->> 'number')::int = 9, r::text;
  r := open_cycle('2026-11-12');
  assert (r -> 'cycle' ->> 'number')::int = 10, 'next after renumber';
  begin perform set_cycle_number(9); raise exception 'lower allowed';
  exception when others then assert sqlerrm like '%أكبر من رقم الدورة السابقة%', sqlerrm; end;
  -- فئة سعر: مشترك عليها بيتحاسب بسعرها
  t := save_price_tier('{"name": "مساجد", "price": 0.5}');
  tid := (t -> 'price_tiers' -> 0 ->> 'id')::uuid;
  begin perform save_price_tier('{"name": "مساجد", "price": 1}'); raise exception 'dup tier';
  exception when others then assert sqlerrm like '%بالاسم نفسه%', sqlerrm; end;
  c := (save_customer(jsonb_build_object('name', 'مسجد الحي', 'initial_reading', 100, 'charge_fee', false, 'price_tier_id', tid)) -> 'customer' ->> 'id')::uuid;
  assert (select price_tier_id from customers where id = c) = tid, 'tier saved';
  cy := (select id from cycles where number = 10 and company_id = my_company());
  r := submit_reading(gen_random_uuid(), c, cy, 200);   -- 100 كيلو × 0.5 = 50
  assert (r -> 'reading' ->> 'price')::numeric = 0.5 and (r -> 'reading' ->> 'final_amount')::numeric = 50, r::text;
  -- حذف الفئة: المشترك برجع للسعر العام
  perform delete_price_tier(tid);
  assert (select price_tier_id from customers where id = c) is null, 'tier cleared';
  -- حذف نهائي: الاسم لازم يطابق، وبينحذف مع دفتره وقراءاته، والسجل بيحتفظ بالرصيد
  begin perform delete_customer(c, 'اسم غلط'); raise exception 'wrong name accepted';
  exception when others then assert sqlerrm like '%لا يطابق%', sqlerrm; end;
  r := delete_customer(c, 'مسجد الحي');
  assert (r ->> 'balance')::numeric = 50, r::text;
  assert not exists (select 1 from customers where id = c) and not exists (select 1 from ledger where customer_id = c)
     and not exists (select 1 from readings where customer_id = c), 'purged';
  assert (select (before ->> 'balance')::numeric from audit_log where entity = 'customers' and entity_id = c::text and action = 'delete') = 50, 'audit balance';
  -- الدفتر لسا محمي بالحالات العادية
  begin update ledger set amount = 0 where company_id = my_company(); exception when others then null; end;
end $$;
-- مشترك جديد من جهاز بدون نت (المرحلة 3): نفس المعرّف مرتين = مشترك واحد ورسوم مرة وحدة، ورقم الحساب من السيرفر
do $$ declare r1 jsonb; r2 jsonb; nid uuid := 'c0000000-0000-0000-0000-000000000001'; begin
  r1 := save_customer(jsonb_build_object('new_id', nid, 'name', 'جديد بدون نت', 'national_id', '987654321', 'initial_reading', 1415.5, 'opening_balance', 5));
  r2 := save_customer(jsonb_build_object('new_id', nid, 'name', 'جديد بدون نت', 'national_id', '987654321', 'initial_reading', 1415.5, 'opening_balance', 5));
  assert r1 -> 'customer' ->> 'id' = nid::text, 'client id kept';
  assert r2 ->> 'status' = 'duplicate', r2::text;
  assert (r1 -> 'customer' ->> 'account_no')::int = 1, 'server account no';
  assert (select count(*) from customers where id = nid) = 1, 'no duplicate customer';
  assert (select count(*) from ledger where customer_id = nid and kind = 'new_sub_fee') = 1, 'fee once';
  assert (select initial_reading from customers where id = nid) = 1415.5, 'reading kept as is';
  assert (select coalesce(sum(amount), 0) from ledger where customer_id = nid) = 55, 'fee 50 + opening 5';
end $$;
-- استيراد من Excel (المرحلة 7): كل صف لحاله، رقم الحساب الموجود بيتخطّى، مفصول، رصيد افتتاحي، بدون رسوم
do $$ declare r jsonb; rows jsonb; begin
  r := import_customers('[
    {"account_no": 7, "name": "مستورد أول", "phone": "0593110189", "initial_reading": 287.803, "opening_balance": 25},
    {"account_no": 9, "name": "مستورد مفصول", "status": "disconnected", "initial_reading": 10, "opening_balance": 0},
    {"name": "مستورد بدون رقم", "national_id": "12345"},
    {"name": "مستورد بدون رقم ثاني", "initial_reading": 18}
  ]');
  rows := r -> 'rows';
  assert rows -> 0 ->> 'status' = 'ok' and rows -> 1 ->> 'status' = 'ok', rows::text;
  assert rows -> 2 ->> 'status' = 'error' and rows -> 2 ->> 'error' like '%9 أرقام%', rows::text;
  assert (rows -> 3 ->> 'account_no')::int = 10, 'next account after max';
  assert (select initial_reading from customers where account_no = 7) = 287.803, '3 decimals kept';
  assert (select coalesce(sum(amount), 0) from ledger where customer_id = (select id from customers where account_no = 7)) = 25, 'opening, no fee';
  assert (select status from customers where account_no = 9) = 'disconnected', 'disconnected';
  assert (select count(*) from disconnections d join customers c on c.id = d.customer_id where c.account_no = 9) = 1, 'disc log';
  -- نفس الملف مرة ثانية: ما في تكرار
  r := import_customers('[{"account_no": 7, "name": "مستورد أول"}]');
  assert r -> 'rows' -> 0 ->> 'status' = 'exists', r::text;
  assert (select count(*) from customers where account_no = 7) = 1, 'no dup';
  assert fmt_num(287.803) = '287.803', fmt_num(287.803);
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
-- المرحلة 12: الطبلونات، حالة القراءة، إعادة ضبط البيانات
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}',true);
do $$ declare rd readings; st jsonb; begin
  select * into rd from readings where company_id = '10000000-0000-0000-0000-000000000001' limit 1;
  st := reading_status(rd.customer_id, rd.cycle_id);
  assert (st ->> 'read')::boolean and (st ->> 'value')::numeric = rd.value and st ->> 'by' is not null, st::text;
  -- الموظف بدون صلاحية العملاء ما بيوزّع طبلونات
  begin perform set_customers_panel(array[rd.customer_id], '1'); raise exception 'panel without perm';
  exception when others then assert sqlerrm like '%صلاحية%', sqlerrm; end;
end $$;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000d","role":"authenticated"}',true);
do $$ declare rd readings; n int; begin
  -- شركة ثانية: ما بتشوف ولا بتعدّل
  select * into rd from readings where company_id = '10000000-0000-0000-0000-000000000001' limit 1;
  assert rd.id is null, 'rls';
end $$;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',true);
do $$ declare ids uuid[]; r jsonb; pv jsonb; last_val numeric; cust uuid; maxno int; begin
  select array_agg(id) into ids from (select id from customers order by account_no limit 2) x;
  r := set_customers_panel(ids, ' 3 ');
  assert (r ->> 'updated')::int = 2, r::text;
  assert (select count(*) from customer_overview where panel = '3') = 2, 'panel in view';
  r := save_customer((select to_jsonb(c) from customers c where id = ids[1]) || '{"panel": "4"}');
  assert (select panel from customers where id = ids[1]) = '4', 'save_customer panel';
  assert exists (select 1 from customer_overview where current_read_by is not null), 'current_read_by';
  begin
    pv := reset_preview();
    assert (pv ->> 'readings')::int > 0, pv::text;
    select max(number) into maxno from cycles;
    select r2.customer_id, r2.value into cust, last_val from readings r2 join cycles cy on cy.id = r2.cycle_id
      order by cy.number desc, r2.created_at desc limit 1;
    begin perform reset_company_data('اسم غلط'); raise exception 'wrong name';
    exception when others then assert sqlerrm like '%لا يطابق%', sqlerrm; end;
    r := reset_company_data('أحمد عاشور للكهرباء');
    assert (r ->> 'next_cycle')::int = maxno + 1, r::text;
    assert not exists (select 1 from readings) and not exists (select 1 from ledger) and not exists (select 1 from payments)
       and not exists (select 1 from cycles) and not exists (select 1 from messages), 'transactions gone';
    assert (select initial_reading from customers where id = cust) = last_val, 'initial = last reading';
    assert (select count(*) from customers) > 0 and (select panel from customers where id = ids[1]) = '4', 'customers kept';
    assert not exists (select 1 from customer_overview where balance <> 0), 'balances zero';
    assert (select cycle_base from company_settings) = maxno, 'cycle numbering continues';
    raise exception 'undo_reset';
  exception when others then assert sqlerrm = 'undo_reset', sqlerrm; end;
  assert exists (select 1 from readings), 'reset undone';
end $$;
reset role;
-- المرحلة 13: الجولة الافتتاحية، قراءة البداية، الدين السابق
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',true);
do $$ declare a uuid; b uuid; r jsonb; n_notif int; begin
  select id into a from customers order by account_no limit 1;
  select id into b from customers order by account_no offset 1 limit 1;
  -- قبل الضبط: ما في جولة، وقراءة البداية ممنوعة لمشترك إله قراءات
  begin perform submit_opening_reading(a, 5); raise exception 'opening without round';
  exception when others then assert sqlerrm like '%جولة افتتاحية%', sqlerrm; end;
  begin
    r := reset_company_data('أحمد عاشور للكهرباء', true);
    assert (r ->> 'opening_round')::boolean and (select opening_round from company_settings), r::text;
    begin perform open_cycle(); raise exception 'cycle during opening';
    exception when others then assert sqlerrm like '%الجولة الافتتاحية%', sqlerrm; end;
    -- الموظف بيسجّل قراءة حقيقية
    perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}',true);
    assert not (reading_status(a, null) ->> 'read')::boolean, 'opening unread';
    r := submit_opening_reading(a, 777.125);
    assert r ->> 'status' = 'ok', r::text;
    assert (select initial_reading from customers where id = a) = 777.125, 'initial set';
    assert (select prev_value from customer_overview where id = a) = 777.125, 'prev = opening';
    assert (reading_status(a, null) ->> 'by') = 'سامي', reading_status(a, null)::text;
    -- نفس الرقم = تكرار، رقم مختلف = تعارض للمدير وما بينحفظ
    assert submit_opening_reading(a, 777.125) ->> 'status' = 'duplicate', 'dup';
    perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',true);
    select count(*) into n_notif from notifications where kind = 'conflict';
    assert submit_opening_reading(a, 800) ->> 'status' = 'conflict', 'conflict';
    assert (select initial_reading from customers where id = a) = 777.125, 'first wins';
    assert (select count(*) from notifications where kind = 'conflict') = n_notif + 1, 'conflict notified';
    -- المدير بيعدّل قراءة البداية
    r := set_initial_reading(a, 790, 'تصحيح بعد المراجعة');
    assert (select initial_reading from customers where id = a) = 790, 'admin set';
    assert exists (select 1 from audit_log where action = 'initial_reading' and after ->> 'reason' = 'تصحيح بعد المراجعة'), 'audit reason';
    -- الدين السابق + تصحيحه
    r := add_opening_balance(b, 120, '');
    assert (r ->> 'balance')::numeric = 120 and r -> 'entry' ->> 'note' = 'دين سابق', r::text;
    r := add_opening_balance(b, -20, 'تصحيح');
    assert (select balance from customer_overview where id = b) = 100, 'balance after correction';
    begin perform add_opening_balance(b, 0); raise exception 'zero';
    exception when others then assert sqlerrm like '%المبلغ%', sqlerrm; end;
    r := finish_opening_round();
    assert (r ->> 'read')::int = 1 and not (select opening_round from company_settings), r::text;
    r := open_cycle();
    assert r ->> 'status' = 'ok', r::text;
    -- بعد أول قراءة بالدورة: قراءة البداية مقفولة
    perform submit_reading(gen_random_uuid(), a, (r -> 'cycle' ->> 'id')::uuid, 800);
    assert (select final_amount from readings where customer_id = a) > 0, 'billed from opening';
    begin perform set_initial_reading(a, 1); raise exception 'locked';
    exception when others then assert sqlerrm like '%بعد تسجيل قراءات%', sqlerrm; end;
    raise exception 'undo_opening';
  exception when others then assert sqlerrm = 'undo_opening', sqlerrm; end;
end $$;
-- الموظف ما بيقدر يدخّل دين
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}',true);
do $$ begin perform add_opening_balance((select id from customers limit 1), 50); raise exception 'staff debt';
exception when others then assert sqlerrm like '%صلاحية%' or sqlerrm like '%للمدير فقط%', sqlerrm; end $$;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',true);
reset role;
-- المرحلة 14: إيقاف الحد الأدنى وإلغاؤه عن قراءات الدورة الحالية
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',true);
do $$ declare x uuid; y uuid; z uuid; cyc uuid; rx readings; ry readings; rz readings; pv jsonb; r jsonb; bal0 numeric;
  px numeric; py numeric; pz numeric; begin
  begin
    select id into x from customers where status = 'active' order by account_no limit 1;
    select id into y from customers where status = 'active' order by account_no offset 1 limit 1;
    select id into z from customers where status = 'active' order by account_no offset 2 limit 1;
    assert z is not null, 'need 3 customers';
    cyc := (open_cycle() -> 'cycle' ->> 'id')::uuid;
    select prev_value into px from customer_overview where id = x;
    select prev_value into py from customer_overview where id = y;
    select prev_value into pz from customer_overview where id = z;
    perform submit_reading(gen_random_uuid(), x, cyc, px + 0.3);
    select * into rx from readings where customer_id = x and cycle_id = cyc;
    assert rx.min_applied and rx.final_amount = round_half_down(rx.min_amount), rx::text;
    select balance into bal0 from customer_overview where id = x;
    -- الموظف ما بيقدر
    perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}',true);
    begin perform waive_min_current_cycle(); raise exception 'staff waive';
    exception when others then assert sqlerrm like '%للمدير%' or sqlerrm like '%صلاحية%', sqlerrm; end;
    perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',true);
    -- إيقاف الحد الأدنى + معاينة + إلغاء
    perform update_settings('{"min_enabled": false}');
    pv := min_waive_preview();
    assert (pv ->> 'count')::int = 1 and (pv ->> 'total')::numeric = rx.final_amount - round_half_down(rx.actual_amount), pv::text;
    r := waive_min_current_cycle();
    assert (r ->> 'count')::int = 1, r::text;
    select * into rx from readings where customer_id = x and cycle_id = cyc;
    assert not rx.min_applied and rx.min_waived and rx.final_amount = round_half_down(rx.actual_amount), rx::text;
    assert (select balance from customer_overview where id = x) = bal0 - (pv ->> 'total')::numeric, 'balance adjusted';
    assert exists (select 1 from ledger where customer_id = x and kind = 'adjustment' and note like '%إلغاء الحد الأدنى%'), 'adjustment entry';
    assert (min_waive_preview() ->> 'count')::int = 0, 'nothing left';
    -- قراءة جديدة والحد الأدنى موقوف
    perform submit_reading(gen_random_uuid(), y, cyc, py + 0.2);
    select * into ry from readings where customer_id = y and cycle_id = cyc;
    assert not ry.min_applied and ry.min_waived and ry.final_amount = round_half_down(ry.actual_amount), ry::text;
    -- تعديل قراءة ملغى عنها الحد الأدنى: بتضل بدونه حتى بعد إعادة التفعيل
    perform update_settings('{"min_enabled": true}');
    perform edit_reading(rx.id, px + 0.4, 'تصحيح');
    select * into rx from readings where customer_id = x and cycle_id = cyc;
    assert not rx.min_applied and rx.final_amount = round_half_down(rx.actual_amount), rx::text;
    -- بعد إعادة التفعيل: القراءات الجديدة بالحد الأدنى
    perform submit_reading(gen_random_uuid(), z, cyc, pz + 0.1);
    select * into rz from readings where customer_id = z and cycle_id = cyc;
    assert rz.min_applied and not rz.min_waived, rz::text;
    raise exception 'undo_min';
  exception when others then assert sqlerrm = 'undo_min', sqlerrm; end;
end $$;
-- المرحلة 20: تغيير العداد (#21)
do $$ declare x uuid; y uuid; z uuid; cyc uuid; cyc2 uuid; px numeric; py numeric; pz numeric; r jsonb; rr readings;
  bx numeric; by_ numeric; bz numeric; nz int; amt numeric; begin
  begin
    select id into x from customers where status = 'active' order by account_no limit 1;
    select id into y from customers where status = 'active' order by account_no offset 1 limit 1;
    select id into z from customers where status = 'active' order by account_no offset 2 limit 1;
    cyc := (open_cycle() -> 'cycle' ->> 'id')::uuid;
    select prev_value, balance into px, bx from customer_overview where id = x;
    select prev_value into py from customer_overview where id = y;
    select prev_value, balance into pz, bz from customer_overview where id = z;
    -- الموظف ما بيقدر
    perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}',true);
    begin perform change_meter(x, 0); raise exception 'staff change';
    exception when others then assert sqlerrm like '%للمدير%' or sqlerrm like '%صلاحية%', sqlerrm; end;
    perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',true);
    -- القراءة الأخيرة للعداد القديم أقل من السابقة = خطأ
    begin perform change_meter(x, 0, px - 1); raise exception 'lower old final';
    exception when others then assert sqlerrm like '%أقل من القراءة السابقة%', sqlerrm; end;
    -- (أ) ما انقرأ بالدورة: آخر رقم على العداد القديم بيصير قراءة الدورة (فاتورة عادية)، والرصيد القديم باقي
    r := change_meter(x, 0, px + 5, 'M-NEW', 'تلف العداد');
    select * into rr from readings where customer_id = x and cycle_id = cyc;
    assert rr.value = px + 5 and rr.previous_value = px and r -> 'change' ->> 'final_mode' = 'reading', r::text;
    assert (r ->> 'balance')::numeric = bx + rr.final_amount, 'old balance kept + invoice';
    assert (select meter_no from customers where id = x) = 'M-NEW', 'meter no';
    assert (select prev_value from customer_overview where id = x) = px, 'current cycle still old prev';
    -- (ب) انقرأ بالدورة: فرق الاستهلاك بقيد تسوية بدون حد أدنى
    perform submit_reading(gen_random_uuid(), y, cyc, py + 1);
    select * into rr from readings where customer_id = y and cycle_id = cyc;
    select balance into by_ from customer_overview where id = y;
    r := change_meter(y, 3, py + 4, null, '');
    amt := (select final from calc_bill(3, rr.price, -1, 0));
    assert r -> 'change' ->> 'final_mode' = 'adjustment' and (r -> 'change' ->> 'final_amount')::numeric = amt, r::text;
    assert (select balance from customer_overview where id = y) = by_ + amt, 'adjustment added';
    assert exists (select 1 from ledger where customer_id = y and kind = 'adjustment' and note like '%العداد القديم%'), 'adj note';
    -- (ج) بدون قراءة أخيرة: القراءة الجاية بنفس الدورة من العداد الجديد، والرصيد ما بيتغيّر
    select count(*) into nz from ledger where customer_id = z;
    r := change_meter(z, 0);
    assert (select count(*) from ledger where customer_id = z) = nz and (r ->> 'balance')::numeric = bz, 'no ledger change';
    assert (select prev_value from customer_overview where id = z) = 0 and (select prev_new_meter from customer_overview where id = z), 'new meter prev';
    perform submit_reading(gen_random_uuid(), z, cyc, 2);
    select * into rr from readings where customer_id = z and cycle_id = cyc;
    assert rr.previous_value = 0 and rr.consumption = 2, rr::text;
    assert exists (select 1 from audit_log where action = 'meter_change' and entity_id = z::text), 'audit';
    -- الدورة الجاية: x و y من قراءة العداد الجديد
    cyc2 := (open_cycle() -> 'cycle' ->> 'id')::uuid;
    assert (select prev_value from customer_overview where id = x) = 0 and (select prev_new_meter from customer_overview where id = x), 'x next cycle';
    assert (select prev_value from customer_overview where id = y) = 3, 'y next cycle';
    assert (select prev_value from customer_overview where id = z) = 2 and not (select prev_new_meter from customer_overview where id = z), 'z next cycle';
    perform submit_reading(gen_random_uuid(), x, cyc2, 7);
    select * into rr from readings where customer_id = x and cycle_id = cyc2;
    assert rr.previous_value = 0 and rr.consumption = 7, rr::text;
    -- القراءات القديمة باقية كمرجع
    assert (select count(*) from readings where customer_id = x) >= 2 and (select count(*) from meter_changes where customer_id = x) = 1, 'history kept';
    raise exception 'undo_meter';
  exception when others then assert sqlerrm = 'undo_meter', sqlerrm; end;
end $$;
reset role;
-- انتهاء الاشتراك = قراءة فقط
update companies set expires_at = current_date - 1 where name like 'أحمد%';
set local role authenticated;
do $$ begin perform save_customer('{"name":"x"}'); raise exception 'expired not enforced';
exception when others then assert sqlerrm like '%انتهى اشتراك%', sqlerrm; end $$;
select jsonb_pretty(dashboard_stats()) is not null as dash_ok;
reset role;
-- المرحلة 9: حذف شركة نهائياً (من service role بس)
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000d","role":"authenticated"}',true);
do $$ begin perform purge_company('10000000-0000-0000-0000-000000000002', 'شركة ثانية'); raise exception 'purge allowed for authenticated';
exception when insufficient_privilege then null; end $$;
do $$ begin perform company_purge_preview('10000000-0000-0000-0000-000000000002'); raise exception 'preview allowed for non-platform';
exception when others then assert sqlerrm like '%لمطوّر المنصة%', sqlerrm; end $$;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}',true);
do $$ declare pv jsonb; ex jsonb; begin
  pv := company_purge_preview('10000000-0000-0000-0000-000000000002');
  assert (pv ->> 'customers')::int > 0, pv::text;
  ex := company_export('10000000-0000-0000-0000-000000000002');
  assert jsonb_array_length(ex -> 'customers') = (pv ->> 'customers')::int and ex ? 'ledger', 'export';
end $$;
reset role;
do $$ declare r jsonb; begin
  begin perform purge_company('10000000-0000-0000-0000-000000000002', 'اسم غلط'); raise exception 'wrong name';
  exception when others then assert sqlerrm like '%لا يطابق%', sqlerrm; end;
  r := purge_company('10000000-0000-0000-0000-000000000002', 'شركة ثانية');
  assert jsonb_array_length(r -> 'user_ids') = 1, r::text;
  assert not exists (select 1 from companies where id = '10000000-0000-0000-0000-000000000002')
     and not exists (select 1 from ledger where company_id = '10000000-0000-0000-0000-000000000002')
     and not exists (select 1 from profiles where company_id = '10000000-0000-0000-0000-000000000002'), 'purged';
  assert (select count(*) from audit_log where entity_id = '10000000-0000-0000-0000-000000000002' and action = 'purge') = 1, 'one audit row';
  -- الشركة الثانية سليمة، والدفتر لسا محمي
  assert exists (select 1 from ledger where company_id = '10000000-0000-0000-0000-000000000001'), 'other company intact';
  begin delete from ledger where company_id = '10000000-0000-0000-0000-000000000001'; raise exception 'ledger deletable';
  exception when others then assert sqlerrm like '%ثابتة%', sqlerrm; end;
end $$;
select 'ALL TESTS PASSED' as result;
rollback;
