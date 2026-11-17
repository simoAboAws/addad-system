-- تحديث 010: الطبلونات، منع تكرار القراءة بين الموظفين، إعادة ضبط بيانات الشركة،
-- ورسالة المشترك بدون رقم الدورة (المرحلة 12). آمن لإعادة التشغيل، ونفسه موجود بـ schema.sql

-- الطبلون: كل طبلون (رقم أو اسم) فيه مجموعة مشتركين، وجولة القراءة بتتصفّى حسبه
alter table public.customers add column if not exists panel text not null default '';
-- رسالة الزبون بدون رقم الدورة (17/11): بتعتمد على القراءة السابقة والحالية بس
alter table public.company_settings alter column sms_template set default
  E'فاتورتك {الفاتورة}ش\nالقراءة الحالية {القراءة_الحالية} (السابقة {القراءة_السابقة})\nدين سابق {الدين_السابق}ش | المطلوب {المجموع}ش\nتحويل {رقم_التحويل} جوال باي/بال باي';
update public.company_settings set sms_template = substr(sms_template, char_length('دورة {رقم_الدورة} | ') + 1)
where left(sms_template, char_length('دورة {رقم_الدورة} | ')) = 'دورة {رقم_الدورة} | ';

-- سجل التدقيق والدفتر: استثناء إعادة ضبط بيانات الشركة
create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  -- الشعار صورة كبيرة، ما منكرره بالسجل
  b jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) - 'logo' end;
  a jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) - 'logo' end;
  cid uuid;
begin
  if tg_table_name = 'companies' then cid := coalesce(new.id, old.id);
  else cid := coalesce((a ->> 'company_id')::uuid, (b ->> 'company_id')::uuid); end if;
  if tg_op = 'UPDATE' and b = a then return new; end if;
  -- إعادة ضبط بيانات الشركة: سطر واحد بالسجل بدل آلاف الأسطر
  if current_setting('addad.reset_company', true) = cid::text then return coalesce(new, old); end if;
  insert into audit_log(company_id, actor, action, entity, entity_id, before, after)
  values (cid, auth.uid(), lower(tg_op), tg_table_name,
          coalesce(a ->> 'id', b ->> 'id', a ->> 'company_id'), b, a);
  return coalesce(new, old);
end $$;
create or replace function public.ledger_immutable() returns trigger
language plpgsql as $$
begin
  -- الحذف النهائي للمشترك (delete_customer للمدير) بيمسح دفتره كمان
  if tg_op = 'DELETE' and current_setting('addad.purge_customer', true) = old.customer_id::text then return old; end if;
  -- الحذف النهائي للشركة (purge_company من دالة admin-users لمطوّر المنصة)
  if tg_op = 'DELETE' and current_setting('addad.purge_company', true) = old.company_id::text then return old; end if;
  -- إعادة ضبط بيانات الشركة (reset_company_data للمدير)
  if tg_op = 'DELETE' and current_setting('addad.reset_company', true) = old.company_id::text then return old; end if;
  raise exception using message = 'قيود الدفتر ثابتة، ويتم التصحيح بقيد عكسي فقط', errcode = 'P0001', hint = 'ledger_immutable';
end $$;

-- العرض الموحّد: الطبلون ومين قرا القراءة الحالية
drop view if exists public.customer_overview;
create view public.customer_overview with (security_invoker = true) as
with cur as (
  select distinct on (company_id) company_id, id as cycle_id, number, status
  from cycles order by company_id, number desc
)
select
  c.*,
  coalesce(b.balance, 0)                               as balance,
  lr.value                                             as last_value,
  lr.created_at                                        as last_read_at,
  lr.cycle_number                                      as last_cycle_number,
  cur.cycle_id                                         as current_cycle_id,
  (cr.id is not null)                                  as read_this_cycle,
  cr.id                                                as current_reading_id,
  cr.value                                             as current_value,
  cr.final_amount                                      as current_invoice,
  coalesce(pv.value, c.initial_reading)                as prev_value,
  pv.created_at                                        as prev_read_at,
  exists (select 1 from messages mm where mm.customer_id = c.id and mm.cycle_id = cur.cycle_id
          and mm.kind = 'reading' and mm.status in ('sending','sent','delivered')) as current_locked,
  m.sent_at                                            as invoice_sent_at,
  coalesce(pp.paid_since, 0)                           as paid_since_invoice,
  case
    when coalesce(b.balance, 0) <= 0 then 'paid'
    when m.sent_at is not null and m.sent_at < now() - make_interval(hours => s.grace_hours) then 'late'
    when coalesce(pp.paid_since, 0) > 0 then 'partial'
    else 'due'
  end                                                  as pay_status,
  case when m.sent_at is not null and coalesce(b.balance,0) > 0
       then greatest(0, extract(day from now() - m.sent_at - make_interval(hours => s.grace_hours))::int) end
                                                       as late_days,
  (c.created_at > now() - interval '30 days')          as is_new,
  av.avg_consumption,
  cp.score                                             as compliance,
  -- مين قرأ عداد المشترك بالدورة الحالية ومتى (عشان ما يقراه موظف ثاني مرة ثانية)
  (select coalesce(nullif(pf.full_name, ''), pf.username) from profiles pf where pf.id = cr.entered_by) as current_read_by,
  cr.created_at                                        as current_read_at
from customers c
join company_settings s on s.company_id = c.company_id
left join cur on cur.company_id = c.company_id
left join lateral (select sum(amount) as balance from ledger l where l.customer_id = c.id) b on true
left join lateral (
  select r.value, r.created_at, cy.number as cycle_number from readings r join cycles cy on cy.id = r.cycle_id
  where r.customer_id = c.id order by cy.number desc limit 1) lr on true
left join lateral (select id, value, final_amount, entered_by, created_at from readings r where r.customer_id = c.id and r.cycle_id = cur.cycle_id) cr on true
left join lateral (
  select r.value, r.created_at from readings r join cycles cy on cy.id = r.cycle_id
  where r.customer_id = c.id and cy.number < cur.number order by cy.number desc limit 1) pv on true
left join lateral (
  select sent_at from messages ms where ms.customer_id = c.id and ms.kind = 'reading' and ms.sent_at is not null
  order by ms.sent_at desc limit 1) m on true
left join lateral (
  select sum(p.amount) as paid_since from payments p
  where p.customer_id = c.id and not p.reversed
    and p.created_at >= coalesce((select max(created_at) from ledger l where l.customer_id = c.id and l.kind = 'invoice'), c.created_at)) pp on true
left join lateral (
  select avg(consumption) as avg_consumption from (
    select consumption from readings r where r.customer_id = c.id order by created_at desc limit 4) x) av on true
left join lateral (
  select case when count(*) = 0 then null
              when avg(ok::int) >= 0.8 then 'good'
              when avg(ok::int) >= 0.5 then 'medium' else 'bad' end as score
  from (
    select exists (select 1 from payments p where p.customer_id = c.id and not p.reversed
                   and p.created_at between ms.sent_at - interval '7 days' and ms.sent_at + make_interval(hours => s.grace_hours)) as ok
    from messages ms where ms.customer_id = c.id and ms.kind = 'reading' and ms.sent_at is not null
      and ms.sent_at < now() - make_interval(hours => s.grace_hours)
    order by ms.sent_at desc limit 6) h) cp on true;
grant select on public.customer_overview to authenticated;

create or replace function public.save_customer(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; c customers; s company_settings; acc int; opening numeric; new_id uuid;
begin
  cid := require_perm('customers');
  if coalesce(trim(p ->> 'name'), '') = '' then perform fail('اسم المشترك مطلوب', 'invalid'); end if;
  if coalesce(trim(p ->> 'national_id'), '') <> '' then
    if trim(p ->> 'national_id') !~ '^[0-9]{9}$' then perform fail('يجب أن يتكون رقم الهوية من 9 أرقام', 'invalid'); end if;
    if exists (select 1 from customers where company_id = cid and national_id = trim(p ->> 'national_id')
               and id is distinct from coalesce(nullif(p ->> 'id', ''), nullif(p ->> 'new_id', ''))::uuid) then
      perform fail('رقم الهوية مسجّل لمشترك آخر', 'duplicate');
    end if;
  end if;

  if p ->> 'id' is null then
    new_id := nullif(p ->> 'new_id', '')::uuid;
    if new_id is not null then
      select * into c from customers where id = new_id;
      if c.id is not null then
        if c.company_id <> cid then perform fail('معرّف المشترك مستخدم مسبقاً', 'duplicate'); end if;
        return jsonb_build_object('status', 'duplicate', 'customer', to_jsonb(c));
      end if;
    end if;
    -- جهازين بيزامنوا مع بعض: رقم الحساب ما بيتكرر
    perform pg_advisory_xact_lock(hashtext('account_no:' || cid::text));
    acc := coalesce((p ->> 'account_no')::int, (select coalesce(max(account_no), 0) + 1 from customers where company_id = cid));
    if exists (select 1 from customers where company_id = cid and account_no = acc) then
      perform fail('رقم الحساب مستخدم لمشترك آخر', 'duplicate');
    end if;
    insert into customers(id, company_id, account_no, name, national_id, phone, meter_no, address, is_special, price_tier_id, route_order,
                          initial_reading, notes, panel, created_by)
    values (coalesce(new_id, gen_random_uuid()), cid, acc, trim(p ->> 'name'), coalesce(trim(p ->> 'national_id'), ''), coalesce(trim(p ->> 'phone'), ''), coalesce(trim(p ->> 'meter_no'), ''),
            coalesce(trim(p ->> 'address'), ''), coalesce((p ->> 'is_special')::boolean, false),
            (select t.id from price_tiers t where t.id = nullif(p ->> 'price_tier_id', '')::uuid and t.company_id = cid),
            coalesce((p ->> 'route_order')::int, acc), coalesce((p ->> 'initial_reading')::numeric, 0),
            coalesce(p ->> 'notes', ''), coalesce(trim(p ->> 'panel'), ''), auth.uid())
    returning * into c;
    select * into s from company_settings where company_id = cid;
    if coalesce((p ->> 'charge_fee')::boolean, true) and s.new_sub_fee > 0 then
      insert into ledger(company_id, customer_id, kind, amount, note, created_by)
      values (cid, c.id, 'new_sub_fee', s.new_sub_fee, 'رسوم اشتراك جديد', auth.uid());
    end if;
    opening := coalesce((p ->> 'opening_balance')::numeric, 0);
    if opening <> 0 then
      insert into ledger(company_id, customer_id, kind, amount, note, created_by)
      values (cid, c.id, 'opening_balance', opening, 'رصيد افتتاحي', auth.uid());
    end if;
  else
    select * into c from customers where id = (p ->> 'id')::uuid and company_id = cid;
    if c.id is null then perform fail('المشترك غير موجود', 'not_found'); end if;
    if (p ->> 'is_special') is not null and (p ->> 'is_special')::boolean <> c.is_special and not is_company_admin(cid) then
      perform fail('تغيير تصنيف «استثنائي» متاح للمدير فقط', 'forbidden');
    end if;
    if p ? 'price_tier_id' and nullif(p ->> 'price_tier_id', '')::uuid is distinct from c.price_tier_id and not is_company_admin(cid) then
      perform fail('تغيير فئة السعر متاح للمدير فقط', 'forbidden');
    end if;
    update customers set
      name = trim(p ->> 'name'),
      national_id = coalesce(trim(p ->> 'national_id'), national_id),
      phone = coalesce(trim(p ->> 'phone'), phone),
      meter_no = coalesce(trim(p ->> 'meter_no'), meter_no),
      address = coalesce(trim(p ->> 'address'), address),
      is_special = coalesce((p ->> 'is_special')::boolean, is_special),
      price_tier_id = case when p ? 'price_tier_id'
                           then (select t.id from price_tiers t where t.id = nullif(p ->> 'price_tier_id', '')::uuid and t.company_id = cid)
                           else price_tier_id end,
      route_order = coalesce((p ->> 'route_order')::int, route_order),
      notes = coalesce(p ->> 'notes', notes),
      panel = coalesce(trim(p ->> 'panel'), panel)
    where id = c.id returning * into c;
  end if;
  return jsonb_build_object('status', 'ok', 'customer', to_jsonb(c));
end $$;
create or replace function public.import_customers(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; r jsonb; i int := 0; c customers; acc int; nid text; opening numeric; st text; res jsonb := '[]'::jsonb;
begin
  cid := require_perm('admin');
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then perform fail('بيانات الاستيراد غير صالحة', 'invalid'); end if;
  perform pg_advisory_xact_lock(hashtext('account_no:' || cid::text));
  for r in select value from jsonb_array_elements(p_rows) loop
    i := i + 1;
    begin
      if coalesce(trim(r ->> 'name'), '') = '' then perform fail('اسم المشترك مطلوب', 'invalid'); end if;
      acc := nullif(r ->> 'account_no', '')::int;
      if acc is not null and exists (select 1 from customers where company_id = cid and account_no = acc) then
        res := res || jsonb_build_object('i', i, 'status', 'exists', 'account_no', acc);
        continue;
      end if;
      nid := coalesce(trim(r ->> 'national_id'), '');
      if nid <> '' and nid !~ '^[0-9]{9}$' then perform fail('يجب أن يتكون رقم الهوية من 9 أرقام', 'invalid'); end if;
      if nid <> '' and exists (select 1 from customers where company_id = cid and national_id = nid) then
        perform fail('رقم الهوية مسجّل لمشترك آخر', 'duplicate');
      end if;
      acc := coalesce(acc, (select coalesce(max(account_no), 0) + 1 from customers where company_id = cid));
      st := case when r ->> 'status' = 'disconnected' then 'disconnected' else 'active' end;
      insert into customers(company_id, account_no, name, national_id, phone, meter_no, address, status, route_order, initial_reading, notes, panel, created_by)
      values (cid, acc, trim(r ->> 'name'), nid, coalesce(trim(r ->> 'phone'), ''), coalesce(trim(r ->> 'meter_no'), ''),
              coalesce(trim(r ->> 'address'), ''), st, acc, coalesce((r ->> 'initial_reading')::numeric, 0), coalesce(r ->> 'notes', ''),
              coalesce(trim(r ->> 'panel'), ''), auth.uid())
      returning * into c;
      opening := coalesce((r ->> 'opening_balance')::numeric, 0);
      if opening <> 0 then
        insert into ledger(company_id, customer_id, kind, amount, note, created_by)
        values (cid, c.id, 'opening_balance', opening, 'رصيد افتتاحي (استيراد)', auth.uid());
      end if;
      if st = 'disconnected' then
        insert into disconnections(company_id, customer_id, action, note, created_by) values (cid, c.id, 'disconnect', 'مفصول عند الاستيراد', auth.uid());
      end if;
      res := res || jsonb_build_object('i', i, 'status', 'ok', 'id', c.id, 'account_no', c.account_no);
    exception when others then
      res := res || jsonb_build_object('i', i, 'status', 'error', 'error', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('status', 'ok', 'rows', res);
end $$;
create or replace function public.reading_status(p_customer uuid, p_cycle uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare cid uuid := my_company(); r readings;
begin
  if cid is null or not (has_perm('readings') or is_company_admin(cid)) then perform fail('ليس لديك صلاحية لهذه العملية', 'forbidden'); end if;
  select * into r from readings where customer_id = p_customer and cycle_id = p_cycle and company_id = cid;
  if r.id is null then return jsonb_build_object('read', false); end if;
  return jsonb_build_object('read', true, 'value', r.value, 'at', r.created_at, 'mine', r.entered_by = auth.uid(),
    'by', (select coalesce(nullif(full_name, ''), username) from profiles where id = r.entered_by));
end $$;
revoke execute on function public.reading_status(uuid, uuid) from public, anon;
grant execute on function public.reading_status(uuid, uuid) to authenticated;
create or replace function public.set_customers_panel(p_ids uuid[], p_panel text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; n int;
begin
  cid := require_perm('customers');
  update customers set panel = coalesce(trim(p_panel), '') where company_id = cid and id = any(p_ids);
  get diagnostics n = row_count;
  return jsonb_build_object('status', 'ok', 'updated', n);
end $$;
revoke execute on function public.set_customers_panel(uuid[], text) from public, anon;
grant execute on function public.set_customers_panel(uuid[], text) to authenticated;
create or replace function public.reset_preview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare cid uuid;
begin
  cid := require_perm('admin');
  return jsonb_build_object(
    'customers', (select count(*) from customers where company_id = cid),
    'cycles', (select count(*) from cycles where company_id = cid),
    'readings', (select count(*) from readings where company_id = cid),
    'payments', (select count(*) from payments where company_id = cid),
    'messages', (select count(*) from messages where company_id = cid),
    'debt', (select coalesce(sum(amount), 0) from ledger where company_id = cid));
end $$;

create or replace function public.reset_company_data(p_confirm_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; co companies; last_no int; n_readings int; n_customers int;
begin
  cid := require_perm('admin');
  select * into co from companies where id = cid for update;
  if trim(coalesce(p_confirm_name, '')) <> trim(co.name) then perform fail('الاسم المكتوب لا يطابق اسم الشركة', 'invalid'); end if;
  select greatest(coalesce(max(number), 0), (select cycle_base from company_settings where company_id = cid)) into last_no
  from cycles where company_id = cid;
  select count(*) into n_readings from readings where company_id = cid;
  perform set_config('addad.reset_company', cid::text, true);
  -- آخر قراءة لكل مشترك بتصير قراءته الأولى
  update customers c set initial_reading = lr.value
  from (select distinct on (r.customer_id) r.customer_id, r.value
        from readings r join cycles cy on cy.id = r.cycle_id
        where r.company_id = cid order by r.customer_id, cy.number desc, r.created_at desc) lr
  where c.id = lr.customer_id and c.company_id = cid;
  get diagnostics n_customers = row_count;
  delete from notifications where company_id = cid;
  delete from messages where company_id = cid;
  delete from disconnections where company_id = cid;
  delete from ledger where company_id = cid;
  delete from payments where company_id = cid;
  delete from reading_edits where company_id = cid;
  delete from readings where company_id = cid;
  delete from cash_closings where company_id = cid;
  delete from main_meter_readings where company_id = cid;
  delete from expenses where company_id = cid;
  delete from cycles where company_id = cid;
  update company_settings set cycle_base = coalesce(last_no, 0) where company_id = cid;
  perform set_config('addad.reset_company', '', true);
  insert into audit_log(company_id, actor, action, entity, entity_id, after)
  values (cid, auth.uid(), 'reset', 'companies', cid::text,
          jsonb_build_object('readings', n_readings, 'customers_updated', n_customers, 'last_cycle', last_no));
  return jsonb_build_object('status', 'ok', 'readings', n_readings, 'next_cycle', coalesce(last_no, 0) + 1);
end $$;
revoke execute on function public.reset_preview(), public.reset_company_data(text) from public, anon;
grant execute on function public.reset_preview(), public.reset_company_data(text) to authenticated;

-- تأكيد صلاحيات الدوال الداخلية
revoke execute on function public.audit_row(), public.ledger_immutable() from authenticated;

