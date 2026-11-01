-- تحديث 008: فئات أسعار استثنائية متعددة + رقم الدورة الحالية + حذف المشترك نهائياً (المرحلة 8).
-- آمن لإعادة التشغيل، ونفسه موجود بـ schema.sql

-- فئات أسعار استثنائية إضافية (غير «استثنائي» الأساسي اللي سعره بالإعدادات): كل فئة اسم وسعر كيلو
create table if not exists public.price_tiers (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  name        text not null,
  price       numeric(10,3) not null check (price >= 0),
  created_at  timestamptz not null default now()
);
create index if not exists price_tiers_company_idx on public.price_tiers(company_id);
alter table public.customers add column if not exists price_tier_id uuid references public.price_tiers(id) on delete set null;
-- رقم الدورة الأساسي (مثلاً 5 من كشف قديم): أول دورة بالتطبيق بتاخد الرقم + 1
alter table public.company_settings add column if not exists cycle_base int not null default 0;

alter table public.price_tiers enable row level security;
drop policy if exists member_select on public.price_tiers;
create policy member_select on public.price_tiers for select to authenticated using (is_member(company_id));
revoke all on public.price_tiers from anon;
grant select on public.price_tiers to authenticated;
grant all on public.price_tiers to service_role;

-- الحذف النهائي للمشترك بيمسح دفتره (بس من delete_customer)
-- الدفتر ثابت: ممنوع تعديل أو حذف
create or replace function public.ledger_immutable() returns trigger
language plpgsql as $$
begin
  -- الحذف النهائي للمشترك (delete_customer للمدير) بيمسح دفتره كمان
  if tg_op = 'DELETE' and current_setting('addad.purge_customer', true) = old.customer_id::text then return old; end if;
  raise exception using message = 'قيود الدفتر ثابتة، ويتم التصحيح بقيد عكسي فقط', errcode = 'P0001', hint = 'ledger_immutable';
end $$;

-- العرض لازم ينعاد إنشاؤه عشان يشمل عمود فئة السعر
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
  cp.score                                             as compliance
from customers c
join company_settings s on s.company_id = c.company_id
left join cur on cur.company_id = c.company_id
left join lateral (select sum(amount) as balance from ledger l where l.customer_id = c.id) b on true
left join lateral (
  select r.value, r.created_at, cy.number as cycle_number from readings r join cycles cy on cy.id = r.cycle_id
  where r.customer_id = c.id order by cy.number desc limit 1) lr on true
left join lateral (select id, value, final_amount from readings r where r.customer_id = c.id and r.cycle_id = cur.cycle_id) cr on true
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

-- إدخال قراءة (بيشتغل مع صندوق الصادر: client_uuid بيمنع التكرار)
create or replace function public.submit_reading(
  p_client_uuid uuid, p_customer uuid, p_cycle uuid, p_value numeric,
  p_meter_change boolean default false, p_reason text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  cid uuid; cust customers; cy cycles; s company_settings; ph price_history;
  prev numeric; cons numeric; pr numeric; bill record; existing readings;
  avg_cons numeric; is_abn boolean := false; new_id uuid; cnt int; total int; who text;
begin
  cid := require_perm('readings');
  select * into cust from customers where id = p_customer and company_id = cid;
  if cust.id is null then perform fail('المشترك غير موجود', 'not_found'); end if;
  select * into cy from cycles where id = p_cycle and company_id = cid;
  if cy.id is null then perform fail('الدورة غير موجودة', 'not_found'); end if;
  if cy.status = 'closed' or cy.number <> (select max(number) from cycles where company_id = cid) then
    perform fail('هذه الدورة مغلقة', 'cycle_closed');
  end if;
  if p_value is null or p_value < 0 then perform fail('القراءة غير صحيحة', 'invalid'); end if;

  -- تكرار من نفس الجهاز
  select * into existing from readings where client_uuid = p_client_uuid;
  if existing.id is not null then
    return jsonb_build_object('status', 'duplicate', 'reading', to_jsonb(existing));
  end if;

  -- في قراءة ثانية لنفس الزبون بنفس الدورة
  select * into existing from readings where customer_id = p_customer and cycle_id = p_cycle;
  if existing.id is not null then
    if existing.value = p_value then
      return jsonb_build_object('status', 'duplicate', 'reading', to_jsonb(existing));
    end if;
    select full_name into who from profiles where id = auth.uid();
    perform notify(cid, 'conflict', 'تعارض في قراءة: ' || cust.name,
      format('القراءة المسجّلة %s، وأرسل %s القراءة %s. يُرجى مراجعة القراءة وتعديلها عند الحاجة.', fmt_num(existing.value), coalesce(who, 'موظف'), fmt_num(p_value)),
      jsonb_build_object('customer_id', p_customer, 'reading_id', existing.id, 'existing', existing.value, 'incoming', p_value));
    return jsonb_build_object('status', 'conflict', 'reading', to_jsonb(existing));
  end if;

  select pr2.value into prev from previous_reading(p_customer, p_cycle) pr2;
  if p_value < prev and not coalesce(p_meter_change, false) then
    perform fail(format('القراءة (%s) أقل من السابقة (%s). يُرجى اختيار «استبدال عداد / تصحيح» وإدخال السبب', fmt_num(p_value), fmt_num(prev)), 'reading_lower');
  end if;
  if coalesce(p_meter_change, false) and coalesce(trim(p_reason), '') = '' then
    perform fail('يُرجى إدخال سبب استبدال العداد / التصحيح', 'reason_required');
  end if;

  -- تبديل عداد: العداد الجديد بيبلّش من صفر، فالاستهلاك = القراءة نفسها
  cons := case when coalesce(p_meter_change, false) then p_value else p_value - prev end;
  select * into s from company_settings where company_id = cid;
  ph := price_at(cid, now());
  pr := case when cust.price_tier_id is not null then coalesce((select t.price from price_tiers t where t.id = cust.price_tier_id), ph.price_general)
             when cust.is_special then ph.price_special else ph.price_general end;
  select * into bill from calc_bill(cons, pr, ph.min_kwh, ph.min_amount);

  select avg(consumption) into avg_cons from (
    select consumption from readings where customer_id = p_customer order by created_at desc limit 4) x;
  if avg_cons is not null and avg_cons > 0 and cons > avg_cons * s.abnormal_factor then is_abn := true; end if;

  insert into readings(company_id, customer_id, cycle_id, value, previous_value, consumption, price,
    actual_amount, min_amount, final_amount, min_applied, meter_change, change_reason, abnormal, entered_by, client_uuid)
  values (cid, p_customer, p_cycle, p_value, prev, cons, pr, bill.actual, bill.min_amount, bill.final, bill.min_applied,
    coalesce(p_meter_change, false), nullif(trim(p_reason), ''), is_abn, auth.uid(), p_client_uuid)
  returning id into new_id;

  insert into ledger(company_id, customer_id, kind, amount, cycle_id, ref_id, note, created_by)
  values (cid, p_customer, 'invoice', bill.final, p_cycle, new_id, 'فاتورة الدورة ' || cy.number, auth.uid());

  -- إشعارات: استهلاك غريب + تجميع القراءات + اكتمال الدورة
  if is_abn then
    perform notify(cid, 'abnormal', 'استهلاك غير معتاد: ' || cust.name,
      format('الاستهلاك %s كيلو، والمتوسط %s', fmt_num(cons), fmt_num(round(avg_cons, 1))),
      jsonb_build_object('customer_id', p_customer, 'reading_id', new_id));
  end if;
  select count(*) into cnt from readings where cycle_id = p_cycle and entered_by = auth.uid();
  select full_name into who from profiles where id = auth.uid();
  perform notify(cid, 'readings_batch', format('أدخل %s %s قراءة', coalesce(nullif(who, ''), 'موظف'), cnt),
    'الدورة ' || cy.number, jsonb_build_object('cycle_id', p_cycle, 'count', cnt),
    'readings:' || p_cycle || ':' || auth.uid());
  select count(*) into cnt from readings where cycle_id = p_cycle;
  select count(*) into total from customers where company_id = cid and status <> 'archived';
  if cnt = total then
    perform notify(cid, 'readings_complete', 'اكتملت قراءات الدورة ' || cy.number,
      format('%s من %s. يمكنك الآن إرسال الرسائل.', cnt, total), jsonb_build_object('cycle_id', p_cycle),
      'complete:' || p_cycle);
  end if;

  return jsonb_build_object('status', 'ok', 'reading', (select to_jsonb(r) from readings r where id = new_id),
                            'balance', customer_balance(p_customer));
end $$;

-- إضافة / تعديل زبون
-- مشترك جديد من الجهاز (حتى بدون نت): الجهاز بيعطي المعرّف (new_id)، وإرسال نفس المعرّف مرتين
-- بيرجع نفس المشترك بدون تكرار ولا رسوم مرتين. رقم الحساب الرسمي بيعطيه السيرفر وقت المزامنة.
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
                          initial_reading, notes, created_by)
    values (coalesce(new_id, gen_random_uuid()), cid, acc, trim(p ->> 'name'), coalesce(trim(p ->> 'national_id'), ''), coalesce(trim(p ->> 'phone'), ''), coalesce(trim(p ->> 'meter_no'), ''),
            coalesce(trim(p ->> 'address'), ''), coalesce((p ->> 'is_special')::boolean, false),
            (select t.id from price_tiers t where t.id = nullif(p ->> 'price_tier_id', '')::uuid and t.company_id = cid),
            coalesce((p ->> 'route_order')::int, acc), coalesce((p ->> 'initial_reading')::numeric, 0),
            coalesce(p ->> 'notes', ''), auth.uid())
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
      notes = coalesce(p ->> 'notes', notes)
    where id = c.id returning * into c;
  end if;
  return jsonb_build_object('status', 'ok', 'customer', to_jsonb(c));
end $$;

-- دورة جديدة. التاريخ الافتراضي: يوم القراءة الجاي (الخميس). تغيير اليوم بيأثر على هالدورة بس.
create or replace function public.open_cycle(p_date date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; s company_settings; d date; n int; cy cycles;
begin
  cid := require_perm('admin');
  select * into s from company_settings where company_id = cid;
  d := coalesce(p_date, current_date + ((s.reading_weekday - extract(dow from current_date)::int + 7) % 7));
  select greatest(coalesce(max(number), 0), s.cycle_base) + 1 into n from cycles where company_id = cid;
  update cycles set status = 'closed', closed_at = now() where company_id = cid and status <> 'closed';
  insert into cycles(company_id, number, scheduled_date, opened_by) values (cid, n, d, auth.uid()) returning * into cy;
  return jsonb_build_object('status', 'ok', 'cycle', to_jsonb(cy));
end $$;

-- ------------------------------------------------------------
-- 11) تحميل التطبيق بطلب واحد (بدل 3 طلبات ورا بعض = دخول أسرع على الشبكة الضعيفة)
--   security invoker: نفس صلاحيات RLS بالزبط كأنها طلبات من المتصفح.
-- ------------------------------------------------------------
create or replace function public.app_bootstrap() returns jsonb
language plpgsql stable set search_path = public as $$
declare p profiles; cid uuid; res jsonb;
begin
  select * into p from profiles where id = auth.uid();
  if p.id is null then return null; end if;
  res := jsonb_build_object('profile', to_jsonb(p));
  cid := p.company_id;
  if cid is not null then
    res := res || jsonb_build_object(
      'company', (select to_jsonb(c) from companies c where c.id = cid),
      'settings', (select to_jsonb(s) || jsonb_build_object('price_tiers', price_tiers_json(cid)) from company_settings s where s.company_id = cid),
      'cycle', (select to_jsonb(y) from cycles y where y.company_id = cid order by y.number desc limit 1),
      'customers', coalesce((select jsonb_agg(to_jsonb(o) order by o.route_order, o.account_no)
                             from customer_overview o where o.company_id = cid), '[]'::jsonb));
    if p.role = 'company_admin' then
      res := res || jsonb_build_object('smsStatus', sms_status(),
        'unread', (select count(*) from notifications n where n.company_id = cid and n.read_at is null));
    end if;
  end if;
  return res;
end $$;

revoke execute on function public.app_bootstrap() from public, anon;
grant execute on function public.app_bootstrap() to authenticated;

-- فئات الأسعار الاستثنائية الإضافية (المدير): قائمة، إضافة/تعديل، حذف (مشتركيها بيرجعوا للسعر العام)
create or replace function public.price_tiers_json(p_company uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'price', t.price,
           'customers', (select count(*) from customers c where c.price_tier_id = t.id)) order by t.created_at), '[]'::jsonb)
  from price_tiers t where t.company_id = p_company and (is_member(p_company) or is_platform_admin());
$$;

create or replace function public.save_price_tier(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; nm text := trim(coalesce(p ->> 'name', '')); pr numeric := (p ->> 'price')::numeric;
begin
  cid := require_perm('admin');
  if nm = '' then perform fail('اسم الفئة مطلوب', 'invalid'); end if;
  if pr is null or pr < 0 then perform fail('سعر الكيلو غير صحيح', 'invalid'); end if;
  if exists (select 1 from price_tiers where company_id = cid and lower(name) = lower(nm) and id is distinct from nullif(p ->> 'id', '')::uuid) then
    perform fail('يوجد فئة بالاسم نفسه', 'duplicate');
  end if;
  if nullif(p ->> 'id', '') is null then
    insert into price_tiers(company_id, name, price) values (cid, nm, pr);
  else
    update price_tiers set name = nm, price = pr where id = (p ->> 'id')::uuid and company_id = cid;
    if not found then perform fail('الفئة غير موجودة', 'not_found'); end if;
  end if;
  return jsonb_build_object('status', 'ok', 'price_tiers', price_tiers_json(cid));
end $$;

create or replace function public.delete_price_tier(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  cid := require_perm('admin');
  delete from price_tiers where id = p_id and company_id = cid;
  return jsonb_build_object('status', 'ok', 'price_tiers', price_tiers_json(cid));
end $$;

-- رقم الدورة الحالية (المدير): إذا في دورة بيتغيّر رقمها (لازم أكبر من اللي قبلها)، وإلا بينحفظ أساس والدورة الجاية = الرقم + 1
create or replace function public.set_cycle_number(p_number int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; cy cycles; prev_max int;
begin
  cid := require_perm('admin');
  if p_number is null or p_number < 0 or p_number > 100000 then perform fail('رقم الدورة غير صحيح', 'invalid'); end if;
  select * into cy from cycles where company_id = cid order by number desc limit 1;
  if cy.id is null then
    update company_settings set cycle_base = p_number where company_id = cid;
    return jsonb_build_object('status', 'ok', 'cycle', null, 'next', p_number + 1);
  end if;
  if p_number < 1 then perform fail('رقم الدورة غير صحيح', 'invalid'); end if;
  select max(number) into prev_max from cycles where company_id = cid and id <> cy.id;
  if p_number <= coalesce(prev_max, 0) then
    perform fail(format('يجب أن يكون رقم الدورة أكبر من رقم الدورة السابقة (%s)', prev_max), 'invalid');
  end if;
  update cycles set number = p_number where id = cy.id returning * into cy;
  return jsonb_build_object('status', 'ok', 'cycle', to_jsonb(cy), 'next', p_number + 1);
end $$;

-- حذف مشترك نهائياً (المدير): المشترك وكل قراءاته ودفعاته ودفتره ورسائله. التأكيد باسم المشترك نفسه.
-- سجل التدقيق بيحتفظ ببياناته ورصيده وقت الحذف، ورقم الحساب بيرجع متاح.
create or replace function public.delete_customer(p_customer uuid, p_confirm_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; c customers; bal numeric;
begin
  cid := require_perm('admin');
  select * into c from customers where id = p_customer and company_id = cid for update;
  if c.id is null then perform fail('المشترك غير موجود', 'not_found'); end if;
  if trim(coalesce(p_confirm_name, '')) <> trim(c.name) then perform fail('الاسم المكتوب لا يطابق اسم المشترك', 'invalid'); end if;
  bal := customer_balance(c.id);
  perform set_config('addad.purge_customer', c.id::text, true);
  delete from customers where id = c.id;
  perform set_config('addad.purge_customer', '', true);
  -- الرصيد وقت الحذف بسجل التدقيق (الدفتر انحذف)
  update audit_log set before = coalesce(before, '{}'::jsonb) || jsonb_build_object('balance', bal, 'deleted_permanently', true)
  where company_id = cid and entity = 'customers' and entity_id = c.id::text and action = 'delete';
  return jsonb_build_object('status', 'ok', 'name', c.name, 'account_no', c.account_no, 'balance', bal);
end $$;

revoke execute on function public.price_tiers_json(uuid), public.save_price_tier(jsonb), public.delete_price_tier(uuid),
  public.set_cycle_number(int), public.delete_customer(uuid, text) from public, anon;
grant execute on function public.price_tiers_json(uuid), public.save_price_tier(jsonb), public.delete_price_tier(uuid),
  public.set_cycle_number(int), public.delete_customer(uuid, text) to authenticated;
