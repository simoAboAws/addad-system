-- تحديث 014: زر تفعيل / إيقاف الحد الأدنى، وإلغاؤه عن قراءات الدورة الحالية (المرحلة 16).
-- آمن لإعادة التشغيل، ونفسه موجود بـ schema.sql. ⚠️ لازم يكون 010 و011 و012_lock_internal_functions و013 منشغّلين قبله

-- إيقاف الحد الأدنى مؤقتاً (مثلاً عطل بالمولد): مفتاح بالإعدادات وبسجل الأسعار، والقراءة اللي انلغى عنها بتنعلّم
alter table public.company_settings add column if not exists min_enabled boolean not null default true;
alter table public.price_history add column if not exists min_enabled boolean not null default true;
alter table public.readings add column if not exists min_waived boolean not null default false;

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
  if p_value is null or p_value < 0 then perform fail('القراءة غير صحيحة', 'invalid'); end if;

  -- تكرار من نفس الجهاز (قبل فحص الدورة: إعادة إرسال قراءة انحفظت قبل إغلاق الدورة = تكرار مش خطأ)
  select * into existing from readings where client_uuid = p_client_uuid;
  if existing.id is not null then
    return jsonb_build_object('status', 'duplicate', 'reading', to_jsonb(existing));
  end if;

  -- قراءة متأخرة (انسجّلت بدون نت، ووصلت بعد بدء دورة جديدة): ما بتنحفظ بدورة مغلقة،
  -- بس كمان ما بتضيع: بتوصل للمدير كإشعار بكل تفاصيلها، والجهاز بيعرف إنها انحالت (تحديث 013)
  if cy.status = 'closed' or cy.number <> (select max(number) from cycles where company_id = cid) then
    select full_name into who from profiles where id = auth.uid();
    perform notify(cid, 'conflict', 'قراءة متأخرة لم تُسجَّل: ' || cust.name,
      format('أرسل %s القراءة %s للدورة %s بعد بدء دورة جديدة، فلم تُسجَّل. يُرجى إدخالها في الدورة الحالية عند الحاجة.',
             coalesce(who, 'موظف'), fmt_num(p_value), cy.number),
      jsonb_build_object('customer_id', p_customer, 'cycle', cy.number, 'incoming', p_value));
    return jsonb_build_object('status', 'late', 'cycle', cy.number);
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
  -- الحد الأدنى موقوف: حد الاستهلاك -1 يعني ما بينطبق أبداً
  select * into bill from calc_bill(cons, pr, case when s.min_enabled then ph.min_kwh else -1 end, ph.min_amount);

  select avg(consumption) into avg_cons from (
    select consumption from readings where customer_id = p_customer order by created_at desc limit 4) x;
  if avg_cons is not null and avg_cons > 0 and cons > avg_cons * s.abnormal_factor then is_abn := true; end if;

  insert into readings(company_id, customer_id, cycle_id, value, previous_value, consumption, price,
    actual_amount, min_amount, final_amount, min_applied, meter_change, change_reason, abnormal, entered_by, client_uuid, min_waived)
  values (cid, p_customer, p_cycle, p_value, prev, cons, pr, bill.actual, bill.min_amount, bill.final, bill.min_applied,
    coalesce(p_meter_change, false), nullif(trim(p_reason), ''), is_abn, auth.uid(), p_client_uuid, not s.min_enabled)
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
create or replace function public.edit_reading(
  p_reading uuid, p_value numeric, p_reason text, p_meter_change boolean default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  cid uuid; r readings; cust customers; cy cycles; bill record; cons numeric; mc boolean; diff numeric; ph price_history;
begin
  cid := require_perm('readings');
  select * into r from readings where id = p_reading and company_id = cid for update;
  if r.id is null then perform fail('القراءة غير موجودة', 'not_found'); end if;
  if coalesce(trim(p_reason), '') = '' then perform fail('سبب التعديل مطلوب', 'reason_required'); end if;
  if reading_locked(r.customer_id, r.cycle_id) and not is_company_admin(cid) then
    perform fail('أُرسلت الرسالة إلى المشترك، وأصبح التعديل متاحاً للمدير فقط', 'locked');
  end if;
  select * into cy from cycles where id = r.cycle_id;
  if exists (select 1 from readings r2 join cycles c2 on c2.id = r2.cycle_id
             where r2.customer_id = r.customer_id and c2.number > cy.number) then
    perform fail('توجد قراءة أحدث لهذا المشترك، يُرجى تعديل القراءة الأحدث بدلاً منها', 'later_exists');
  end if;
  mc := coalesce(p_meter_change, r.meter_change);
  if p_value < r.previous_value and not mc then
    perform fail(format('القراءة أقل من السابقة (%s). يُرجى اختيار «استبدال عداد / تصحيح»', fmt_num(r.previous_value)), 'reading_lower');
  end if;
  if p_value = r.value and mc = r.meter_change then
    return jsonb_build_object('status', 'unchanged', 'reading', to_jsonb(r));
  end if;

  cons := case when mc then p_value else p_value - r.previous_value end;
  -- نفس السعر والحد الأدنى المحفوظين وقت القراءة
  select ph2.* into ph from price_history ph2 where ph2.company_id = cid and ph2.effective_from <= r.created_at
    order by ph2.effective_from desc limit 1;
  -- القراءة اللي انلغى عنها الحد الأدنى بتضل بدونه
  select * into bill from calc_bill(cons, r.price, case when ph.min_enabled and not r.min_waived then ph.min_kwh else -1 end, ph.min_amount);
  diff := bill.final - r.final_amount;

  insert into reading_edits(company_id, reading_id, customer_id, old_value, new_value, old_final, new_final, reason, edited_by)
  values (cid, r.id, r.customer_id, r.value, p_value, r.final_amount, bill.final, trim(p_reason), auth.uid());

  update readings set value = p_value, consumption = cons, actual_amount = bill.actual, min_amount = bill.min_amount,
    final_amount = bill.final, min_applied = bill.min_applied, meter_change = mc,
    change_reason = case when mc then trim(p_reason) else change_reason end, edited = true, updated_at = now()
  where id = r.id;

  if diff <> 0 then
    insert into ledger(company_id, customer_id, kind, amount, cycle_id, ref_id, note, created_by)
    values (cid, r.customer_id, 'adjustment', diff, r.cycle_id, r.id,
            format('تسوية تعديل قراءة الدورة %s: %s', cy.number, trim(p_reason)), auth.uid());
  end if;

  select * into cust from customers where id = r.customer_id;
  perform notify(cid, 'reading_edit', 'تعديل قراءة: ' || cust.name,
    format('%s ← %s. السبب: %s', fmt_num(r.value), fmt_num(p_value), trim(p_reason)),
    jsonb_build_object('customer_id', r.customer_id, 'reading_id', r.id));

  return jsonb_build_object('status', 'ok', 'reading', (select to_jsonb(x) from readings x where id = r.id),
                            'balance', customer_balance(r.customer_id));
end $$;
create or replace function public.update_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; s company_settings;
begin
  cid := require_perm('admin');
  update company_settings set
    price_general     = coalesce((p ->> 'price_general')::numeric, price_general),
    price_special     = coalesce((p ->> 'price_special')::numeric, price_special),
    subscription_fee  = coalesce((p ->> 'subscription_fee')::numeric, subscription_fee),
    min_ratio         = coalesce((p ->> 'min_ratio')::numeric, min_ratio),
    min_kwh           = coalesce((p ->> 'min_kwh')::numeric, min_kwh),
    min_amount        = coalesce((p ->> 'min_amount')::numeric, min_amount),
    min_enabled       = coalesce((p ->> 'min_enabled')::boolean, min_enabled),
    new_sub_fee       = coalesce((p ->> 'new_sub_fee')::numeric, new_sub_fee),
    transfer_number   = coalesce(p ->> 'transfer_number', transfer_number),
    transfer_label    = coalesce(p ->> 'transfer_label', transfer_label),
    sms_template      = coalesce(p ->> 'sms_template', sms_template),
    reminder_template = coalesce(p ->> 'reminder_template', reminder_template),
    receipt_template  = coalesce(p ->> 'receipt_template', receipt_template),
    receipt_sms       = coalesce((p ->> 'receipt_sms')::boolean, receipt_sms),
    reading_weekday   = coalesce((p ->> 'reading_weekday')::int, reading_weekday),
    grace_hours       = coalesce((p ->> 'grace_hours')::int, grace_hours),
    abnormal_factor   = coalesce((p ->> 'abnormal_factor')::numeric, abnormal_factor),
    features          = coalesce(p -> 'features', features),
    updated_at        = now()
  where company_id = cid returning * into s;
  if not exists (select 1 from price_history ph where ph.company_id = cid
                 and ph.effective_from = (select max(effective_from) from price_history where company_id = cid)
                 and ph.price_general = s.price_general and ph.price_special = s.price_special
                 and ph.min_kwh = s.min_kwh and ph.min_amount = s.min_amount and ph.min_enabled = s.min_enabled) then
    insert into price_history(company_id, price_general, price_special, subscription_fee, min_ratio, min_kwh, min_amount, min_enabled, created_by)
    values (cid, s.price_general, s.price_special, s.subscription_fee, s.min_ratio, s.min_kwh, s.min_amount, s.min_enabled, auth.uid());
  end if;
  return jsonb_build_object('status', 'ok', 'settings', to_jsonb(s));
end $$;

-- إلغاء الحد الأدنى عن قراءات الدورة الحالية (المدير): الفاتورة بتصير الاستهلاك الفعلي × السعر المحفوظ بالقراءة،
-- والفرق بينزل من الرصيد بقيد «تسوية» (الفاتورة الأصلية بتضل بالدفتر). المعاينة أولاً، والتنفيذ بعد التأكيد.
create or replace function public.min_waive_preview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare cid uuid; cy cycles;
begin
  cid := require_perm('admin');
  select * into cy from cycles where company_id = cid order by number desc limit 1;
  if cy.id is null then return jsonb_build_object('count', 0, 'total', 0, 'cycle', null); end if;
  return (select jsonb_build_object('cycle', cy.number, 'count', count(*),
                   'total', coalesce(sum(final_amount - round_half_down(actual_amount)), 0))
          from readings where cycle_id = cy.id and min_applied);
end $$;

create or replace function public.waive_min_current_cycle() returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; cy cycles; r readings; nf numeric; n int := 0; total numeric := 0;
begin
  cid := require_perm('admin');
  select * into cy from cycles where company_id = cid order by number desc limit 1;
  if cy.id is null then perform fail('لا توجد دورة', 'no_cycle'); end if;
  for r in select * from readings where cycle_id = cy.id and min_applied for update loop
    nf := round_half_down(r.actual_amount);
    update readings set final_amount = nf, min_applied = false, min_waived = true, edited = true, updated_at = now() where id = r.id;
    insert into reading_edits(company_id, reading_id, customer_id, old_value, new_value, old_final, new_final, reason, edited_by)
    values (cid, r.id, r.customer_id, r.value, r.value, r.final_amount, nf, 'إلغاء الحد الأدنى', auth.uid());
    if nf <> r.final_amount then
      insert into ledger(company_id, customer_id, kind, amount, cycle_id, ref_id, note, created_by)
      values (cid, r.customer_id, 'adjustment', nf - r.final_amount, cy.id, r.id, format('تسوية إلغاء الحد الأدنى للدورة %s', cy.number), auth.uid());
    end if;
    n := n + 1; total := total + (r.final_amount - nf);
  end loop;
  insert into audit_log(company_id, actor, action, entity, entity_id, after)
  values (cid, auth.uid(), 'waive_min', 'cycles', cy.id::text, jsonb_build_object('cycle', cy.number, 'count', n, 'total', total));
  return jsonb_build_object('status', 'ok', 'cycle', cy.number, 'count', n, 'total', total);
end $$;
revoke execute on function public.min_waive_preview(), public.waive_min_current_cycle() from public, anon;
grant execute on function public.min_waive_preview(), public.waive_min_current_cycle() to authenticated;
