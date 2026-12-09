-- تحديث 017: تغيير العداد (#21، المرحلة 20).
-- زر «تغيير العداد» بصفحة المشترك (المدير): القراءة الجاية بتنحسب من قراءة العداد الجديد،
-- والرصيد والقراءات والفواتير القديمة بيضلوا زي ما هم كمرجع.
-- آمن لإعادة التشغيل، ونفسه موجود بـ schema.sql. ⚠️ لازم يكون 010 لحد 016 منشغّلين قبله.

-- تغيير العداد (#21): سجل ثابت لكل تبديل. القراءة الجاية بتنحسب من قراءة العداد الجديد (new_value)،
-- والقراءات والفواتير والرصيد القديم بيضلوا زي ما هم. القراءة الأخيرة للعداد القديم اختيارية:
-- إذا المشترك ما انقرأ بالدورة الحالية بتصير قراءة الدورة (فاتورة عادية)، وإلا قيد «تسوية» بفرق الاستهلاك.
create table if not exists public.meter_changes (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies(id) on delete cascade,
  customer_id      uuid not null references public.customers(id) on delete cascade,
  cycle_id         uuid references public.cycles(id) on delete set null,
  -- ترتيب التبديل بالنسبة للقراءات: رقم الدورة وقتها (0 = قبل أول دورة)، وهل كان المشترك منقري فيها
  -- (بما فيها القراءة الأخيرة للعداد القديم). القراءة الجاية بعد التبديل بتنحسب من new_value
  cycle_no         int not null default 0,
  after_reading    boolean not null default false,
  old_meter_no     text not null default '',
  new_meter_no     text not null default '',
  old_base         numeric(14,3) not null,
  old_final_value  numeric(14,3),
  final_amount     numeric(12,2),
  final_mode       text check (final_mode in ('reading','adjustment')),
  ref_id           uuid,
  new_value        numeric(14,3) not null check (new_value >= 0),
  reason           text not null default '',
  created_by       uuid,
  created_at       timestamptz not null default now()
);
create index if not exists meter_changes_customer_idx on public.meter_changes(customer_id, created_at desc);

alter table public.meter_changes enable row level security;
drop policy if exists member_select on public.meter_changes;
create policy member_select on public.meter_changes for select to authenticated using (is_member(company_id));
grant select on public.meter_changes to authenticated;
grant all on public.meter_changes to service_role;

create or replace function public.previous_reading(cust uuid, before_cycle uuid)
returns table(value numeric, read_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare n int; lr record; mc record;
begin
  select number into n from cycles where id = before_cycle;
  select r.value, r.created_at, cy.number into lr from readings r join cycles cy on cy.id = r.cycle_id
  where r.customer_id = cust and cy.number < n order by cy.number desc limit 1;
  -- تغيير عداد (#21): آخر تبديل قبل هالدورة، أو خلالها قبل ما ينقرأ المشترك فيها.
  -- لو التبديل بعد آخر قراءة، القراءة السابقة = قراءة العداد الجديد
  select m.new_value, m.created_at, m.cycle_no, m.after_reading into mc from meter_changes m
  where m.customer_id = cust and (n is null or m.cycle_no < n or (m.cycle_no = n and not m.after_reading))
  order by m.cycle_no desc, m.after_reading desc, m.created_at desc limit 1;
  if mc.created_at is not null and (lr.number is null or mc.cycle_no > lr.number or (mc.cycle_no = lr.number and mc.after_reading)) then
    return query select mc.new_value, mc.created_at;
  else
    return query select coalesce(lr.value, (select initial_reading from customers where id = cust)), lr.created_at;
  end if;
end $$;

-- القراءة اللي بتنحسب منها القراءة الجاية للمشترك (آخر قراءة أو آخر تغيير عداد، أيهم أحدث)
create or replace function public.meter_baseline(cust uuid) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare lr record; mc record;
begin
  select r.value, cy.number into lr from readings r join cycles cy on cy.id = r.cycle_id
  where r.customer_id = cust order by cy.number desc, r.created_at desc limit 1;
  select m.new_value, m.cycle_no, m.after_reading, m.created_at into mc from meter_changes m where m.customer_id = cust
  order by m.cycle_no desc, m.after_reading desc, m.created_at desc limit 1;
  if mc.created_at is not null and (lr.number is null or mc.cycle_no > lr.number or (mc.cycle_no = lr.number and mc.after_reading)) then
    return mc.new_value;
  end if;
  return coalesce(lr.value, (select initial_reading from customers where id = cust));
end $$;

revoke execute on function public.previous_reading(uuid, uuid), public.meter_baseline(uuid) from public, anon, authenticated;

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
  -- القراءة السابقة: آخر قراءة قبل الدورة الحالية، إلا إذا تغيّر العداد بعدها (#21) فقراءة العداد الجديد
  case when (mc.created_at is not null and (pv.number is null or mc.cycle_no > pv.number or (mc.cycle_no = pv.number and mc.after_reading)))
       then mc.new_value else coalesce(pv.value, c.initial_reading) end as prev_value,
  case when (mc.created_at is not null and (pv.number is null or mc.cycle_no > pv.number or (mc.cycle_no = pv.number and mc.after_reading)))
       then mc.created_at else pv.created_at end       as prev_read_at,
  (mc.created_at is not null and (pv.number is null or mc.cycle_no > pv.number or (mc.cycle_no = pv.number and mc.after_reading))) as prev_new_meter,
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
  select r.value, r.created_at, cy.number from readings r join cycles cy on cy.id = r.cycle_id
  where r.customer_id = c.id and cy.number < cur.number order by cy.number desc limit 1) pv on true
left join lateral (
  select m.new_value, m.created_at, m.cycle_no, m.after_reading from meter_changes m
  where m.customer_id = c.id and (cur.number is null or m.cycle_no < cur.number or (m.cycle_no = cur.number and not m.after_reading))
  order by m.cycle_no desc, m.after_reading desc, m.created_at desc limit 1) mc on true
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
  -- آخر قراءة لكل مشترك (أو قراءة عداده الجديد إذا تغيّر بعدها) بتصير قراءته الأولى
  update customers c set initial_reading = meter_baseline(c.id)
  where c.company_id = cid and (exists (select 1 from readings r where r.customer_id = c.id)
                                or exists (select 1 from meter_changes m where m.customer_id = c.id));
  get diagnostics n_customers = row_count;
  delete from notifications where company_id = cid;
  delete from messages where company_id = cid;
  delete from disconnections where company_id = cid;
  delete from ledger where company_id = cid;
  delete from payments where company_id = cid;
  delete from reading_edits where company_id = cid;
  delete from meter_changes where company_id = cid;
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

-- تغيير العداد (#21، المدير): القراءة الجاية بتنحسب من قراءة العداد الجديد. الرصيد والقراءات القديمة ما بتتغيّر.
-- p_old_final (اختياري): آخر رقم على العداد القديم. إذا المشترك ما انقرأ بالدورة الحالية بتصير قراءته فيها
-- (فاتورة عادية)، وإذا انقرأ بينضاف فرق الاستهلاك بقيد «تسوية» بسعر الكيلو بدون حد أدنى.
create or replace function public.change_meter(p_customer uuid, p_new_value numeric, p_old_final numeric default null,
  p_new_meter_no text default null, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; c customers; cy cycles; base numeric; mode text; amt numeric; ref uuid; res jsonb;
  ph price_history; pr numeric; bill record; mc meter_changes;
begin
  cid := require_perm('admin');
  if p_new_value is null or p_new_value < 0 then perform fail('قراءة العداد الجديد غير صحيحة', 'invalid'); end if;
  if p_old_final is not null and p_old_final < 0 then perform fail('القراءة الأخيرة للعداد القديم غير صحيحة', 'invalid'); end if;
  if (select opening_round from company_settings where company_id = cid) then
    perform fail('خلال الجولة الافتتاحية تُعدَّل قراءة البداية مباشرة بدلاً من تغيير العداد', 'opening');
  end if;
  select * into c from customers where id = p_customer and company_id = cid for update;
  if c.id is null then perform fail('المشترك غير موجود', 'not_found'); end if;
  base := meter_baseline(c.id);
  select * into cy from cycles where company_id = cid order by number desc limit 1;

  if p_old_final is not null then
    if p_old_final < base then
      perform fail(format('القراءة الأخيرة للعداد القديم (%s) أقل من القراءة السابقة (%s)', fmt_num(p_old_final), fmt_num(base)), 'reading_lower');
    end if;
    if cy.id is not null and cy.status <> 'closed'
       and not exists (select 1 from readings where customer_id = c.id and cycle_id = cy.id) then
      -- قراءة الدورة الحالية = آخر رقم على العداد القديم (فاتورة عادية بالحد الأدنى إذا مفعّل)
      res := submit_reading(gen_random_uuid(), c.id, cy.id, p_old_final, false, null);
      mode := 'reading'; ref := (res -> 'reading' ->> 'id')::uuid; amt := (res -> 'reading' ->> 'final_amount')::numeric;
    elsif p_old_final > base then
      ph := price_at(cid, now());
      pr := case when c.price_tier_id is not null then coalesce((select t.price from price_tiers t where t.id = c.price_tier_id), ph.price_general)
                 when c.is_special then ph.price_special else ph.price_general end;
      select * into bill from calc_bill(p_old_final - base, pr, -1, 0);
      mode := 'adjustment'; amt := bill.final;
      if amt <> 0 then
        insert into ledger(company_id, customer_id, kind, amount, cycle_id, note, created_by)
        values (cid, c.id, 'adjustment', amt, cy.id,
                format('استهلاك العداد القديم قبل تغييره: %s ← %s (%s كيلو)', fmt_num(base), fmt_num(p_old_final), fmt_num(p_old_final - base)), auth.uid())
        returning id into ref;
      end if;
    end if;
  end if;

  insert into meter_changes(company_id, customer_id, cycle_id, cycle_no, after_reading, old_meter_no, new_meter_no, old_base, old_final_value,
    final_amount, final_mode, ref_id, new_value, reason, created_by)
  values (cid, c.id, cy.id, coalesce(cy.number, 0),
    cy.id is not null and exists (select 1 from readings where customer_id = c.id and cycle_id = cy.id), c.meter_no, coalesce(nullif(trim(p_new_meter_no), ''), c.meter_no), base, p_old_final,
    amt, mode, ref, p_new_value, coalesce(trim(p_reason), ''), auth.uid())
  returning * into mc;
  if nullif(trim(p_new_meter_no), '') is not null then
    update customers set meter_no = trim(p_new_meter_no) where id = c.id;
  end if;
  insert into audit_log(company_id, actor, action, entity, entity_id, before, after)
  values (cid, auth.uid(), 'meter_change', 'customers', c.id::text,
          jsonb_build_object('meter_no', c.meter_no, 'base', base, 'old_final', p_old_final),
          jsonb_build_object('meter_no', mc.new_meter_no, 'new_value', p_new_value, 'final_amount', amt, 'mode', mode, 'reason', mc.reason));
  return jsonb_build_object('status', 'ok', 'change', to_jsonb(mc), 'balance', customer_balance(c.id));
end $$;
revoke execute on function public.change_meter(uuid, numeric, numeric, text, text) from public, anon;
grant execute on function public.change_meter(uuid, numeric, numeric, text, text) to authenticated;

create or replace function public.company_export(p_company uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb := '{}'::jsonb; t text; part jsonb;
begin
  if not is_platform_admin() then perform fail('هذه العملية متاحة لمطوّر المنصة فقط', 'forbidden'); end if;
  foreach t in array array['customers','cycles','readings','reading_edits','meter_changes','ledger','payments','messages','disconnections',
                           'price_history','price_tiers','company_settings','expenses','cash_closings','main_meter_readings'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x where x.company_id = $1', t)
      into part using p_company;
    res := res || jsonb_build_object(t, part);
  end loop;
  return res;
end $$;

notify pgrst, 'reload schema';
