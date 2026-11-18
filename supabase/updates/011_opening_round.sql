-- تحديث 011: الجولة الافتتاحية (قراءات العدادات الحقيقية بعد إعادة الضبط)، تعديل قراءة البداية،
-- وإدخال الدين السابق يدوياً (المرحلة 13). آمن لإعادة التشغيل، ونفسه موجود بـ schema.sql
-- ⚠️ لازم يكون 010_panels_reset.sql منشغّل قبله

-- الجولة الافتتاحية (بعد إعادة الضبط): قراءات العدادات الحقيقية بتصير قراءات بداية بدون فواتير
alter table public.company_settings add column if not exists opening_round boolean not null default false;
alter table public.customers add column if not exists opening_read_at timestamptz;
alter table public.customers add column if not exists opening_read_by uuid;

-- العرض الموحّد: مين سجّل القراءة الافتتاحية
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
  cr.created_at                                        as current_read_at,
  (select coalesce(nullif(pf.full_name, ''), pf.username) from profiles pf where pf.id = c.opening_read_by) as opening_read_by_name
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

create or replace function public.open_cycle(p_date date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; s company_settings; d date; n int; cy cycles;
begin
  cid := require_perm('admin');
  select * into s from company_settings where company_id = cid;
  if s.opening_round then perform fail('يُرجى إنهاء الجولة الافتتاحية أولاً، ثم بدء الدورة', 'opening_round'); end if;
  d := coalesce(p_date, current_date + ((s.reading_weekday - extract(dow from current_date)::int + 7) % 7));
  select greatest(coalesce(max(number), 0), s.cycle_base) + 1 into n from cycles where company_id = cid;
  update cycles set status = 'closed', closed_at = now() where company_id = cid and status <> 'closed';
  insert into cycles(company_id, number, scheduled_date, opened_by) values (cid, n, d, auth.uid()) returning * into cy;
  return jsonb_build_object('status', 'ok', 'cycle', to_jsonb(cy));
end $$;
create or replace function public.reading_status(p_customer uuid, p_cycle uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare cid uuid := my_company(); r readings;
begin
  if cid is null or not (has_perm('readings') or is_company_admin(cid)) then perform fail('ليس لديك صلاحية لهذه العملية', 'forbidden'); end if;
  -- بدون دورة = الجولة الافتتاحية
  if p_cycle is null then
    return (select case when c.opening_read_at is null then jsonb_build_object('read', false)
                        else jsonb_build_object('read', true, 'value', c.initial_reading, 'at', c.opening_read_at, 'mine', c.opening_read_by = auth.uid(),
                               'by', (select coalesce(nullif(full_name, ''), username) from profiles where id = c.opening_read_by)) end
            from customers c where c.id = p_customer and c.company_id = cid);
  end if;
  select * into r from readings where customer_id = p_customer and cycle_id = p_cycle and company_id = cid;
  if r.id is null then return jsonb_build_object('read', false); end if;
  return jsonb_build_object('read', true, 'value', r.value, 'at', r.created_at, 'mine', r.entered_by = auth.uid(),
    'by', (select coalesce(nullif(full_name, ''), username) from profiles where id = r.entered_by));
end $$;

drop function if exists public.reset_company_data(text);
create or replace function public.reset_company_data(p_confirm_name text, p_opening boolean default false) returns jsonb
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
  update customers set opening_read_at = null, opening_read_by = null where company_id = cid;
  update company_settings set cycle_base = coalesce(last_no, 0), opening_round = coalesce(p_opening, false) where company_id = cid;
  perform set_config('addad.reset_company', '', true);
  insert into audit_log(company_id, actor, action, entity, entity_id, after)
  values (cid, auth.uid(), 'reset', 'companies', cid::text,
          jsonb_build_object('readings', n_readings, 'customers_updated', n_customers, 'last_cycle', last_no, 'opening_round', coalesce(p_opening, false)));
  return jsonb_build_object('status', 'ok', 'readings', n_readings, 'next_cycle', coalesce(last_no, 0) + 1, 'opening_round', coalesce(p_opening, false));
end $$;
revoke execute on function public.reset_preview(), public.reset_company_data(text, boolean) from public, anon;
grant execute on function public.reset_preview(), public.reset_company_data(text, boolean) to authenticated;

-- قراءة افتتاحية من الجولة (موظف القراءات أو المدير، وبتشتغل من صندوق الصادر بدون نت):
-- الرقم الحقيقي على العداد بيصير قراءة البداية بدون فاتورة. أول قراءة بتوصل هي المعتمدة،
-- وإذا وصلت قراءة مختلفة من موظف ثاني ما بتنحفظ وبيوصل للمدير «تعارض».
create or replace function public.submit_opening_reading(p_customer uuid, p_value numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid := my_company(); c customers; who text;
begin
  if cid is null or not (has_perm('readings') or is_company_admin(cid)) then perform fail('ليس لديك صلاحية لهذه العملية', 'forbidden'); end if;
  if not company_writable(cid) then perform fail('انتهى اشتراك الشركة، والنظام متاح للاطلاع فقط', 'expired'); end if;
  if not (select opening_round from company_settings where company_id = cid) then perform fail('لا توجد جولة افتتاحية جارية', 'no_opening'); end if;
  if p_value is null or p_value < 0 then perform fail('القراءة غير صحيحة', 'invalid'); end if;
  select * into c from customers where id = p_customer and company_id = cid for update;
  if c.id is null then perform fail('المشترك غير موجود', 'not_found'); end if;
  if c.opening_read_at is not null then
    if c.initial_reading = p_value then return jsonb_build_object('status', 'duplicate', 'value', c.initial_reading); end if;
    select full_name into who from profiles where id = auth.uid();
    perform notify(cid, 'conflict', 'تعارض في قراءة افتتاحية: ' || c.name,
      format('القراءة المسجّلة %s، وأرسل %s القراءة %s. يُرجى مراجعة قراءة البداية وتعديلها عند الحاجة.', fmt_num(c.initial_reading), coalesce(who, 'موظف'), fmt_num(p_value)),
      jsonb_build_object('customer_id', c.id, 'existing', c.initial_reading, 'incoming', p_value));
    return jsonb_build_object('status', 'conflict', 'value', c.initial_reading);
  end if;
  update customers set initial_reading = p_value, opening_read_at = now(), opening_read_by = auth.uid() where id = c.id;
  return jsonb_build_object('status', 'ok', 'value', p_value);
end $$;

-- تعديل قراءة البداية (المدير): مسموح بس إذا ما إله قراءات بالدورات، والسبب بسجل التدقيق
create or replace function public.set_initial_reading(p_customer uuid, p_value numeric, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; c customers; opening boolean;
begin
  cid := require_perm('admin');
  if p_value is null or p_value < 0 then perform fail('القراءة غير صحيحة', 'invalid'); end if;
  select * into c from customers where id = p_customer and company_id = cid for update;
  if c.id is null then perform fail('المشترك غير موجود', 'not_found'); end if;
  if exists (select 1 from readings where customer_id = c.id) then
    perform fail('لا يمكن تعديل قراءة البداية بعد تسجيل قراءات للمشترك. يمكن تعديل القراءة نفسها من الجولة أو من صفحة المشترك.', 'has_readings');
  end if;
  select opening_round into opening from company_settings where company_id = cid;
  update customers set initial_reading = p_value,
    opening_read_at = case when opening then now() else opening_read_at end,
    opening_read_by = case when opening then auth.uid() else opening_read_by end
  where id = c.id;
  insert into audit_log(company_id, actor, action, entity, entity_id, before, after)
  values (cid, auth.uid(), 'initial_reading', 'customers', c.id::text,
          jsonb_build_object('initial_reading', c.initial_reading),
          jsonb_build_object('initial_reading', p_value, 'reason', coalesce(trim(p_reason), '')));
  return jsonb_build_object('status', 'ok', 'value', p_value);
end $$;

-- إنهاء الجولة الافتتاحية (المدير): بعدها بيقدر يبدأ الدورة الأولى
create or replace function public.finish_opening_round() returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; n_read int; n_total int;
begin
  cid := require_perm('admin');
  select count(*) filter (where opening_read_at is not null), count(*) into n_read, n_total
  from customers where company_id = cid and status <> 'archived';
  update company_settings set opening_round = false where company_id = cid;
  insert into audit_log(company_id, actor, action, entity, entity_id, after)
  values (cid, auth.uid(), 'finish_opening', 'companies', cid::text, jsonb_build_object('read', n_read, 'total', n_total));
  return jsonb_build_object('status', 'ok', 'read', n_read, 'total', n_total);
end $$;

-- دين سابق على المشترك (المدير): قيد «رصيد افتتاحي» بالدفتر. التصحيح بقيد بالسالب (الدفتر ثابت)
create or replace function public.add_opening_balance(p_customer uuid, p_amount numeric, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; c customers; l ledger;
begin
  cid := require_perm('admin');
  if p_amount is null or p_amount = 0 or abs(p_amount) > 1000000 then perform fail('المبلغ غير صحيح', 'invalid'); end if;
  select * into c from customers where id = p_customer and company_id = cid;
  if c.id is null then perform fail('المشترك غير موجود', 'not_found'); end if;
  insert into ledger(company_id, customer_id, kind, amount, note, created_by)
  values (cid, c.id, 'opening_balance', round(p_amount, 2),
          coalesce(nullif(trim(p_note), ''), case when p_amount > 0 then 'دين سابق' else 'تصحيح دين سابق' end), auth.uid())
  returning * into l;
  return jsonb_build_object('status', 'ok', 'entry', to_jsonb(l), 'balance', customer_balance(c.id));
end $$;

revoke execute on function public.submit_opening_reading(uuid, numeric), public.set_initial_reading(uuid, numeric, text),
  public.finish_opening_round(), public.add_opening_balance(uuid, numeric, text) from public, anon;
grant execute on function public.submit_opening_reading(uuid, numeric), public.set_initial_reading(uuid, numeric, text),
  public.finish_opening_round(), public.add_opening_balance(uuid, numeric, text) to authenticated;
