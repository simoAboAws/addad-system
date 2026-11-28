-- تحديث 013: المرحلة 15 (سهولة الاستخدام والدقة بعد فحص 28/11)
-- 1) القراءة المسجّلة بدون نت اللي وصلت بعد بدء دورة جديدة ما بتضيع: بتوصل للمدير كإشعار.
-- 2) الدفعة المسجّلة بدون نت بتنحسب بوقت القبض الفعلي (مش وقت المزامنة)، فبتدخل بصندوق الدورة الصح.
-- ⚠️ لازم ينشغّل **قبل** نشر الموقع (الموقع الجديد بيبعت p_paid_at). آمن لإعادة التشغيل، ونفسه موجود بـ schema.sql
-- ⚠️ لازم يكون 012_lock_internal_functions.sql منشغّل قبله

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

-- p_paid_at: وقت القبض الفعلي من الجهاز (الدفعة المسجّلة بدون نت بتوصل متأخرة). تحديث 013
drop function if exists public.record_payment(uuid, uuid, numeric, text, text, text, boolean);
create or replace function public.record_payment(
  p_client_uuid uuid, p_customer uuid, p_amount numeric, p_method text,
  p_reference text default '', p_note text default '', p_send_receipt boolean default null,
  p_paid_at timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; cust customers; pay payments; s company_settings; bal numeric; msg_id uuid; body text;
  v_at timestamptz; locked_until timestamptz;
begin
  cid := require_perm('payments');
  select * into pay from payments where client_uuid = p_client_uuid;
  if pay.id is not null then
    return jsonb_build_object('status', 'duplicate', 'payment', to_jsonb(pay), 'balance', customer_balance(pay.customer_id));
  end if;
  select * into cust from customers where id = p_customer and company_id = cid;
  if cust.id is null then perform fail('المشترك غير موجود', 'not_found'); end if;
  if p_amount is null or p_amount <= 0 then perform fail('المبلغ غير صحيح', 'invalid'); end if;
  if p_method not in ('cash','jawwal_pay','palpay') then perform fail('طريقة الدفع غير معروفة', 'invalid'); end if;

  -- وقت القبض: من الجهاز، بس مش بالمستقبل، ولا أقدم من 14 يوم، ولا قبل آخر مطابقة صندوق (عشان ما يغيّر صندوق مقفول)
  select max(least(cp.period_end, cc.created_at)) into locked_until
    from cash_closings cc cross join lateral cycle_period(cc.cycle_id) cp where cc.company_id = cid;
  v_at := least(now(), greatest(coalesce(p_paid_at, now()), now() - interval '14 days', coalesce(locked_until, '-infinity')));

  insert into payments(company_id, customer_id, amount, method, reference, note, client_uuid, created_by, created_at)
  values (cid, p_customer, round(p_amount, 2), p_method, coalesce(p_reference, ''), coalesce(p_note, ''), p_client_uuid, auth.uid(), v_at)
  returning * into pay;
  insert into ledger(company_id, customer_id, kind, amount, ref_id, note, created_by, created_at)
  values (cid, p_customer, 'payment', -pay.amount, pay.id,
          case p_method when 'cash' then 'دفعة نقدية' when 'jawwal_pay' then 'دفعة جوال باي' else 'دفعة بال باي' end, auth.uid(), v_at);
  bal := customer_balance(p_customer);

  perform notify(cid, 'payment', format('دفعة %s₪ من %s', fmt_num(pay.amount), cust.name),
    format('المتبقي %s₪', fmt_num(bal)), jsonb_build_object('customer_id', p_customer, 'payment_id', pay.id));

  select * into s from company_settings where company_id = cid;
  if coalesce(p_send_receipt, s.receipt_sms) and cust.phone <> '' then
    body := render_template(s.receipt_template, jsonb_build_object(
      'المبلغ', fmt_num(pay.amount), 'المتبقي', fmt_num(greatest(bal, 0)), 'الاسم', cust.name));
    insert into messages(company_id, customer_id, kind, phone, body, parts, created_by)
    values (cid, p_customer, 'receipt', cust.phone, body, sms_parts(body), auth.uid())
    returning id into msg_id;
  end if;

  return jsonb_build_object('status', 'ok', 'payment', to_jsonb(pay), 'balance', bal, 'receipt_message_id', msg_id);
end $$;

revoke execute on function public.record_payment(uuid, uuid, numeric, text, text, text, boolean, timestamptz) from public, anon;
grant execute on function public.record_payment(uuid, uuid, numeric, text, text, text, boolean, timestamptz) to authenticated, service_role;
