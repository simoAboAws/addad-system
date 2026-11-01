-- تحديث 009: حذف شركة نهائياً من لوحة مطوّر المنصة (المرحلة 9). آمن لإعادة التشغيل، ونفسه موجود بـ schema.sql

-- الدفتر ثابت: ممنوع تعديل أو حذف
create or replace function public.ledger_immutable() returns trigger
language plpgsql as $$
begin
  -- الحذف النهائي للمشترك (delete_customer للمدير) بيمسح دفتره كمان
  if tg_op = 'DELETE' and current_setting('addad.purge_customer', true) = old.customer_id::text then return old; end if;
  -- الحذف النهائي للشركة (purge_company من دالة admin-users لمطوّر المنصة)
  if tg_op = 'DELETE' and current_setting('addad.purge_company', true) = old.company_id::text then return old; end if;
  raise exception using message = 'قيود الدفتر ثابتة، ويتم التصحيح بقيد عكسي فقط', errcode = 'P0001', hint = 'ledger_immutable';
end $$;

-- حذف شركة نهائياً (مطوّر المنصة): معاينة، نسخة احتياطية كاملة قبل الحذف، والحذف نفسه
create or replace function public.company_purge_preview(p_company uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then perform fail('هذه العملية متاحة لمطوّر المنصة فقط', 'forbidden'); end if;
  return jsonb_build_object(
    'name', (select name from companies where id = p_company),
    'customers', (select count(*) from customers where company_id = p_company),
    'users', (select count(*) from profiles where company_id = p_company),
    'cycles', (select count(*) from cycles where company_id = p_company),
    'readings', (select count(*) from readings where company_id = p_company),
    'payments', (select count(*) from payments where company_id = p_company),
    'messages', (select count(*) from messages where company_id = p_company),
    'debt', (select coalesce(sum(amount), 0) from ledger where company_id = p_company));
end $$;

create or replace function public.company_export(p_company uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb := '{}'::jsonb; t text; part jsonb;
begin
  if not is_platform_admin() then perform fail('هذه العملية متاحة لمطوّر المنصة فقط', 'forbidden'); end if;
  foreach t in array array['customers','cycles','readings','reading_edits','ledger','payments','messages','disconnections',
                           'price_history','price_tiers','company_settings','expenses','cash_closings','main_meter_readings'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x where x.company_id = $1', t)
      into part using p_company;
    res := res || jsonb_build_object(t, part);
  end loop;
  return res;
end $$;

-- بيتنادى من دالة admin-users بمفتاح service role بعد ما تتأكد إنه المستدعي مطوّر المنصة.
-- بيرجع حسابات الدخول (auth) عشان الدالة تحذفها كمان.
create or replace function public.purge_company(p_company uuid, p_confirm_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c companies; users uuid[]; n_customers int;
begin
  select * into c from companies where id = p_company for update;
  if c.id is null then perform fail('الشركة غير موجودة', 'not_found'); end if;
  if trim(coalesce(p_confirm_name, '')) <> trim(c.name) then perform fail('الاسم المكتوب لا يطابق اسم الشركة', 'invalid'); end if;
  select coalesce(array_agg(id), '{}') into users from profiles where company_id = c.id and role <> 'platform_admin';
  select count(*) into n_customers from customers where company_id = c.id;
  perform set_config('addad.purge_company', c.id::text, true);
  delete from companies where id = c.id;
  perform set_config('addad.purge_company', '', true);
  -- سجل التدقيق تبع الشركة (ما إله مفتاح أجنبي)، وبيضل سطر واحد بالحذف
  delete from audit_log where company_id = c.id;
  insert into audit_log(company_id, actor, action, entity, entity_id, before)
  values (null, auth.uid(), 'purge', 'companies', c.id::text,
          jsonb_build_object('name', c.name, 'customers', n_customers, 'users', cardinality(users)));
  return jsonb_build_object('status', 'ok', 'name', c.name, 'user_ids', to_jsonb(users), 'customers', n_customers);
end $$;

revoke execute on function public.company_purge_preview(uuid), public.company_export(uuid), public.purge_company(uuid, text) from public, anon;
grant execute on function public.company_purge_preview(uuid), public.company_export(uuid) to authenticated;
grant execute on function public.purge_company(uuid, text) to service_role;

-- الحذف النهائي للشركة: من دالة admin-users (service role) بس
revoke execute on function public.purge_company(uuid, text) from authenticated;
