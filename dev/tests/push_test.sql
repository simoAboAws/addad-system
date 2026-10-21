-- اختبار إشعارات الجوال (Web Push) على قاعدة محلية (dev فقط). بيحتاج pg_net المقلّد من supabase_bootstrap.sql
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000b1','pboss@addad.local'),
 ('00000000-0000-0000-0000-0000000000c1','pstaff@addad.local'),
 ('00000000-0000-0000-0000-0000000000d1','pother@addad.local');
insert into companies(id,name) values
 ('20000000-0000-0000-0000-000000000001','شركة إشعارات'),
 ('20000000-0000-0000-0000-000000000002','شركة ثانية');
insert into profiles(id,company_id,username,full_name,role,permissions) values
 ('00000000-0000-0000-0000-0000000000b1','20000000-0000-0000-0000-000000000001','pboss','مدير','company_admin','{}'),
 ('00000000-0000-0000-0000-0000000000c1','20000000-0000-0000-0000-000000000001','pstaff','موظف','staff','{"readings":true}'),
 ('00000000-0000-0000-0000-0000000000d1','20000000-0000-0000-0000-000000000002','pother','غريب','company_admin','{}');
delete from push_settings;
delete from net._mock_queue;

set local role authenticated;
-- الموظف ممنوع يشترك
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}',true);
do $$ begin perform push_subscribe('https://push.mock/x','k','a'); raise exception 'staff subscribed';
exception when others then assert sqlerrm like '%للمدير فقط%', sqlerrm; end $$;
-- المدير بيشترك، والرابط لازم https
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
do $$ begin perform push_subscribe('http://evil/x','k','a'); raise exception 'http allowed';
exception when others then assert sqlerrm like '%غير صالحة%', sqlerrm; end $$;
select push_subscribe('https://push.mock/dev1','p256','auth1','test-ua');
select push_subscribe('https://push.mock/dev1','p256b','auth2','test-ua');  -- نفس الجهاز: تحديث مش تكرار
do $$ begin
  assert (select count(*) from push_subscriptions) = 1, 'own subscription visible once';
  assert (select p256dh from push_subscriptions) = 'p256b', 'subscription updated';
end $$;
-- إعدادات الدالة ممنوعة على المتصفح
do $$ begin perform * from push_settings; raise exception 'push_settings readable';
exception when insufficient_privilege then null; end $$;
do $$ begin insert into push_subscriptions(company_id,user_id,endpoint,p256dh,auth)
  values ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000b1','https://x','a','b');
  raise exception 'direct insert allowed';
exception when insufficient_privilege then null; end $$;
-- مدير شركة ثانية ما بيشوف اشتراكات غيره
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}',true);
do $$ begin assert (select count(*) from push_subscriptions) = 0, 'cross-company leak'; end $$;
select push_unsubscribe('https://push.mock/dev1');  -- مش إله: ما بيمسح
reset role;
do $$ begin assert (select count(*) from push_subscriptions) = 1, 'other user deleted subscription'; end $$;

-- بدون رابط الدالة: ما في طلب
select notify('20000000-0000-0000-0000-000000000001','payment','دفعة 10₪ من محمد','');
do $$ begin assert (select count(*) from net._mock_queue) = 0, 'queued without function_url'; end $$;

insert into push_settings(id, function_url, vapid_public_key, vapid_private_key)
values (1, 'http://localhost:54321/functions/v1/push-notify', 'pub', 'priv');
-- حدث مهم ← طلب واحد
select notify('20000000-0000-0000-0000-000000000001','payment','دفعة 20₪ من محمد','');
do $$ begin
  assert (select count(*) from net._mock_queue) = 1, 'important event not queued';
  assert (select body ->> 'notification_id' from net._mock_queue) =
         (select id::text from notifications where title = 'دفعة 20₪ من محمد'), 'wrong notification id';
end $$;
-- حدث مش مهم (القراءات المجمّعة) ← ما في طلب
select notify('20000000-0000-0000-0000-000000000001','readings_batch','سامي أدخل 5 قراءة','', '{}', 'batch-1');
do $$ begin assert (select count(*) from net._mock_queue) = 1, 'readings_batch pushed'; end $$;
-- شركة بدون أجهزة ← ما في طلب
select notify('20000000-0000-0000-0000-000000000002','payment','دفعة','');
do $$ begin assert (select count(*) from net._mock_queue) = 1, 'company without devices queued'; end $$;
-- إشعار مكرر (dedupe) بيرجع جديد ← بينبعت مرة ثانية و pushed_at بيرجع null
select notify('20000000-0000-0000-0000-000000000001','abnormal','استهلاك غريب: محمد','', '{}', 'abn-1');
update notifications set pushed_at = now() where dedupe_key = 'abn-1';
select notify('20000000-0000-0000-0000-000000000001','abnormal','استهلاك غريب: محمد','', '{}', 'abn-1');
do $$ begin
  assert (select count(*) from net._mock_queue) = 3, 'dedupe refresh not re-pushed';
  assert (select pushed_at is null from notifications where dedupe_key = 'abn-1'), 'pushed_at not reset';
end $$;
-- تعليم كمقروء (تحديث بدون created_at جديد) ← ما في طلب
update notifications set read_at = now();
do $$ begin assert (select count(*) from net._mock_queue) = 3, 'read_at update pushed'; end $$;

select 'PUSH TESTS PASSED' as result;
rollback;
