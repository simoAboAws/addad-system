-- فحص الصلاحيات: أي دالة security definer مفتوحة للمتصفح لازم تكون بالقائمة المسموحة.
-- دالة جديدة؟ إذا المتصفح بيناديها وفيها فحص صلاحيات (is_member / require_perm / ...) ضيفها هون.
-- وإذا داخلية: revoke execute ... from public, anon, authenticated
\set ON_ERROR_STOP 1
do $$
declare
  allowed text[] := array[
    -- فحوص الصلاحيات (بتستخدمها RLS)
    'company_writable','has_perm','is_company_admin','is_member','is_platform_admin','my_company','require_perm',
    -- دوال بيناديها المتصفح وبتتحقق من الصلاحيات بنفسها
    'add_opening_balance','app_bootstrap','check_overdue','clear_client_errors','close_cashbox','company_export',
    'company_purge_preview','dashboard_stats','delete_customer','delete_price_tier','edit_reading',
    'finish_opening_round','import_customers','log_client_errors','mark_notifications_read','open_cycle',
    'platform_companies','platform_set_sms_secret','platform_update_company','prepare_cycle_messages',
    'price_tiers_json','push_subscribe','push_unsubscribe','queue_messages','reading_status','record_payment',
    'reset_company_data','reset_preview','reverse_payment','save_customer','save_price_tier','set_company_logo',
    'set_customer_status','set_customers_panel','set_cycle_date','set_cycle_number','set_initial_reading',
    'sms_status','submit_opening_reading','submit_reading','update_settings','update_staff',
    'min_waive_preview','waive_min_current_cycle','submit_rating','platform_ratings','change_meter'];
  bad text;
begin
  select string_agg(p.oid::regprocedure::text, ', ') into bad
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef
    and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
    and p.proname <> all (allowed);
  assert bad is null, 'دوال security definer مفتوحة للمتصفح وهي مش بالقائمة: ' || bad;
  -- ولا دالة security definer مفتوحة لـ anon
  select string_agg(p.oid::regprocedure::text, ', ') into bad
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute');
  assert bad is null, 'دوال مفتوحة لـ anon: ' || bad;
end $$;
-- الدوال الداخلية بتضل شغالة من جوا (مثال: رسالة القراءة بتحسب الرصيد)
do $$ begin
  assert not has_function_privilege('authenticated', 'public.customer_balance(uuid)', 'execute'), 'customer_balance';
  assert not has_function_privilege('authenticated', 'public.notify(uuid,text,text,text,jsonb,text)', 'execute'), 'notify';
end $$;
select 'grants_test PASSED';
