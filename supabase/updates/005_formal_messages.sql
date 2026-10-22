-- تحديث 005: صياغة رسمية (فصحى) لرسائل الأخطاء والإشعارات وقيود الدفتر. آمن لإعادة التشغيل، ونفسه موجود بـ schema.sql

create or replace function public.require_perm(p text) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare cid uuid;
begin
  cid := my_company();
  if cid is null then perform fail('الحساب غير مرتبط بشركة', 'no_company'); end if;
  if p = 'admin' then
    if not is_company_admin(cid) then perform fail('هذه العملية للمدير فقط', 'forbidden'); end if;
  elsif p is not null and not has_perm(p) then
    perform fail('ليس لديك صلاحية لهذه العملية', 'forbidden');
  end if;
  if not company_writable(cid) then
    perform fail('انتهى اشتراك الشركة، والنظام متاح للاطلاع فقط. يُرجى التواصل مع مطوّر المنصة', 'expired');
  end if;
  return cid;
end $$;

create or replace function public.ledger_immutable() returns trigger
language plpgsql as $$
begin
  raise exception using message = 'قيود الدفتر ثابتة، ويتم التصحيح بقيد عكسي فقط', errcode = 'P0001', hint = 'ledger_immutable';
end $$;

create or replace function public.enforce_customer_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare lim int; cnt int;
begin
  select max_customers into lim from companies where id = new.company_id;
  select count(*) into cnt from customers where company_id = new.company_id and status <> 'archived';
  if cnt >= lim then
    perform fail(format('تم بلوغ الحد الأقصى للمشتركين في باقتك (%s). يُرجى التواصل مع مطوّر المنصة لترقية الباقة', lim), 'customer_limit');
  end if;
  return new;
end $$;

create or replace function public.enforce_staff_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare lim int; cnt int;
begin
  if new.role <> 'staff' or not new.active then return new; end if;
  if tg_op = 'UPDATE' and old.active and old.role = 'staff' then return new; end if;
  select max_staff into lim from companies where id = new.company_id;
  select count(*) into cnt from profiles where company_id = new.company_id and role = 'staff' and active and id <> new.id;
  if cnt >= lim then
    perform fail(format('تم بلوغ الحد الأقصى للموظفين في باقتك (%s)', lim), 'staff_limit');
  end if;
  return new;
end $$;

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
  pr := case when cust.is_special then ph.price_special else ph.price_general end;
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
  select * into bill from calc_bill(cons, r.price, ph.min_kwh, ph.min_amount);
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

create or replace function public.record_payment(
  p_client_uuid uuid, p_customer uuid, p_amount numeric, p_method text,
  p_reference text default '', p_note text default '', p_send_receipt boolean default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; cust customers; pay payments; s company_settings; bal numeric; msg_id uuid; body text;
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

  insert into payments(company_id, customer_id, amount, method, reference, note, client_uuid, created_by)
  values (cid, p_customer, round(p_amount, 2), p_method, coalesce(p_reference, ''), coalesce(p_note, ''), p_client_uuid, auth.uid())
  returning * into pay;
  insert into ledger(company_id, customer_id, kind, amount, ref_id, note, created_by)
  values (cid, p_customer, 'payment', -pay.amount, pay.id,
          case p_method when 'cash' then 'دفعة نقدية' when 'jawwal_pay' then 'دفعة جوال باي' else 'دفعة بال باي' end, auth.uid());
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

create or replace function public.reverse_payment(p_payment uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; pay payments;
begin
  cid := require_perm('admin');
  if coalesce(trim(p_reason), '') = '' then perform fail('السبب مطلوب', 'reason_required'); end if;
  select * into pay from payments where id = p_payment and company_id = cid for update;
  if pay.id is null then perform fail('الدفعة غير موجودة', 'not_found'); end if;
  if pay.reversed then perform fail('الدفعة ملغاة مسبقاً', 'invalid'); end if;
  update payments set reversed = true where id = pay.id;
  insert into ledger(company_id, customer_id, kind, amount, ref_id, note, created_by)
  values (cid, pay.customer_id, 'reversal', pay.amount, pay.id, 'إلغاء دفعة: ' || trim(p_reason), auth.uid());
  return jsonb_build_object('status', 'ok', 'balance', customer_balance(pay.customer_id));
end $$;

create or replace function public.save_customer(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; c customers; s company_settings; acc int; opening numeric;
begin
  cid := require_perm('customers');
  if coalesce(trim(p ->> 'name'), '') = '' then perform fail('اسم المشترك مطلوب', 'invalid'); end if;
  if coalesce(trim(p ->> 'national_id'), '') <> '' then
    if trim(p ->> 'national_id') !~ '^[0-9]{9}$' then perform fail('يجب أن يتكون رقم الهوية من 9 أرقام', 'invalid'); end if;
    if exists (select 1 from customers where company_id = cid and national_id = trim(p ->> 'national_id')
               and id is distinct from nullif(p ->> 'id', '')::uuid) then
      perform fail('رقم الهوية مسجّل لمشترك آخر', 'duplicate');
    end if;
  end if;

  if p ->> 'id' is null then
    acc := coalesce((p ->> 'account_no')::int, (select coalesce(max(account_no), 0) + 1 from customers where company_id = cid));
    if exists (select 1 from customers where company_id = cid and account_no = acc) then
      perform fail('رقم الحساب مستخدم لمشترك آخر', 'duplicate');
    end if;
    insert into customers(company_id, account_no, name, national_id, phone, meter_no, address, is_special, route_order,
                          initial_reading, notes, created_by)
    values (cid, acc, trim(p ->> 'name'), coalesce(trim(p ->> 'national_id'), ''), coalesce(trim(p ->> 'phone'), ''), coalesce(trim(p ->> 'meter_no'), ''),
            coalesce(trim(p ->> 'address'), ''), coalesce((p ->> 'is_special')::boolean, false),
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
    update customers set
      name = trim(p ->> 'name'),
      national_id = coalesce(trim(p ->> 'national_id'), national_id),
      phone = coalesce(trim(p ->> 'phone'), phone),
      meter_no = coalesce(trim(p ->> 'meter_no'), meter_no),
      address = coalesce(trim(p ->> 'address'), address),
      is_special = coalesce((p ->> 'is_special')::boolean, is_special),
      route_order = coalesce((p ->> 'route_order')::int, route_order),
      notes = coalesce(p ->> 'notes', notes)
    where id = c.id returning * into c;
  end if;
  return jsonb_build_object('status', 'ok', 'customer', to_jsonb(c));
end $$;

create or replace function public.set_customer_status(p_customer uuid, p_action text, p_note text default '')
returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; c customers;
begin
  cid := require_perm('admin');
  select * into c from customers where id = p_customer and company_id = cid for update;
  if c.id is null then perform fail('المشترك غير موجود', 'not_found'); end if;
  if p_action = 'disconnect' then
    update customers set status = 'disconnected' where id = c.id;
    insert into disconnections(company_id, customer_id, action, note, created_by) values (cid, c.id, 'disconnect', coalesce(p_note, ''), auth.uid());
  elsif p_action = 'reconnect' then
    update customers set status = 'active' where id = c.id;
    insert into disconnections(company_id, customer_id, action, note, created_by) values (cid, c.id, 'reconnect', coalesce(p_note, ''), auth.uid());
  elsif p_action = 'archive' then
    update customers set status = 'archived' where id = c.id;
  elsif p_action = 'unarchive' then
    update customers set status = 'active' where id = c.id;
  else
    perform fail('عملية غير معروفة', 'invalid');
  end if;
  return jsonb_build_object('status', 'ok');
end $$;

create or replace function public.queue_messages(p_kind text, p_customers uuid[], p_body text default null)
returns uuid[]
language plpgsql security definer set search_path = public as $$
declare cid uuid; s company_settings; c record; b text; ids uuid[] := '{}'; mid uuid;
begin
  cid := require_perm('admin');
  if p_kind not in ('reminder','broadcast') then perform fail('نوع الرسالة غير معروف', 'invalid'); end if;
  if p_kind = 'broadcast' and coalesce(trim(p_body), '') = '' then perform fail('نص الرسالة فارغ', 'invalid'); end if;
  select * into s from company_settings where company_id = cid;
  for c in select * from customers where company_id = cid and id = any(p_customers) and phone <> '' loop
    b := render_template(coalesce(nullif(trim(p_body), ''), s.reminder_template), jsonb_build_object(
      'الاسم', c.name, 'المجموع', fmt_num(greatest(customer_balance(c.id), 0)),
      'رقم_التحويل', s.transfer_number, 'رقم_الحساب', c.account_no));
    insert into messages(company_id, customer_id, kind, phone, body, parts, created_by)
    values (cid, c.id, p_kind, c.phone, b, sms_parts(b), auth.uid()) returning id into mid;
    ids := ids || mid;
  end loop;
  return ids;
end $$;

create or replace function public.platform_companies() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then perform fail('هذه العملية متاحة لمطوّر المنصة فقط', 'forbidden'); end if;
  return (select coalesce(jsonb_agg(x order by x.created_at), '[]') from (
    select co.*,
      (select count(*) from customers c where c.company_id = co.id and c.status <> 'archived') as customers_count,
      (select count(*) from profiles p where p.company_id = co.id and p.role = 'staff' and p.active) as staff_count,
      (select jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username, 'full_name', p.full_name, 'active', p.active))
         from profiles p where p.company_id = co.id and p.role = 'company_admin') as admins,
      coalesce((select s.sms_api_key <> '' from company_secrets s where s.company_id = co.id), false) as sms_connected,
      (select s.sms_sender from company_secrets s where s.company_id = co.id) as sms_sender
    from companies co) x);
end $$;

create or replace function public.platform_update_company(p_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then perform fail('هذه العملية متاحة لمطوّر المنصة فقط', 'forbidden'); end if;
  update companies set
    name          = coalesce(p ->> 'name', name),
    plan_name     = coalesce(p ->> 'plan_name', plan_name),
    max_customers = coalesce((p ->> 'max_customers')::int, max_customers),
    max_staff     = coalesce((p ->> 'max_staff')::int, max_staff),
    subscription  = coalesce(p ->> 'subscription', subscription),
    expires_at    = case when p ? 'expires_at' then nullif(p ->> 'expires_at', '')::date else expires_at end,
    status        = coalesce(p ->> 'status', status),
    phone         = coalesce(p ->> 'phone', phone),
    notes         = coalesce(p ->> 'notes', notes)
  where id = p_id;
  return jsonb_build_object('status', 'ok');
end $$;

create or replace function public.platform_set_sms_secret(p_company uuid, p_api_key text, p_sender text)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then perform fail('هذه العملية متاحة لمطوّر المنصة فقط', 'forbidden'); end if;
  insert into company_secrets(company_id, sms_api_key, sms_sender, updated_at)
  values (p_company, nullif(trim(p_api_key), ''), nullif(trim(p_sender), ''), now())
  on conflict (company_id) do update set
    sms_api_key = coalesce(nullif(trim(excluded.sms_api_key), ''), company_secrets.sms_api_key),
    sms_sender  = coalesce(nullif(trim(excluded.sms_sender), ''), company_secrets.sms_sender),
    updated_at  = now();
  return jsonb_build_object('status', 'ok');
end $$;

create or replace function public.set_company_logo(p_company uuid, p_logo text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not (is_platform_admin() or is_company_admin(p_company)) then perform fail('ليس لديك صلاحية لهذه العملية', 'forbidden'); end if;
  if p_logo is not null and (p_logo !~ '^data:image/(png|jpeg|webp);base64,' or length(p_logo) > 300000) then
    perform fail('يجب أن تكون الصورة بصيغة PNG أو JPG وبحجم صغير', 'invalid');
  end if;
  update companies set logo = p_logo where id = p_company;
  return jsonb_build_object('status', 'ok');
end $$;

create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_ua text default null)
returns void language plpgsql security definer set search_path = public as $$
declare cid uuid := my_company();
begin
  if not is_company_admin(cid) then perform fail('إشعارات الجوال متاحة للمدير فقط', 'forbidden'); end if;
  if coalesce(p_endpoint, '') !~ '^https://' or length(p_endpoint) > 1000
     or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    perform fail('بيانات الاشتراك غير صالحة', 'invalid');
  end if;
  insert into push_subscriptions(company_id, user_id, endpoint, p256dh, auth, user_agent)
  values (cid, auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_ua, 300))
  on conflict (endpoint) do update
    set company_id = excluded.company_id, user_id = excluded.user_id, p256dh = excluded.p256dh,
        auth = excluded.auth, user_agent = excluded.user_agent, created_at = now();
end $$;

create or replace function public.clear_client_errors() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then perform fail('هذه العملية متاحة لمطوّر المنصة فقط', 'forbidden'); end if;
  delete from client_errors;
end $$;
