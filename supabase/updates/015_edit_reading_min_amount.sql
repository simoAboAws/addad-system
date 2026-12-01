-- تحديث 015: تعديل القراءة بياخد مبلغ الحد الأدنى المحفوظ بالقراءة نفسها (مش من سجل الأسعار).
-- السبب: لما ينعدّل الحد الأدنى لقراءات دورة كاملة (مثلاً 15 بدل 25)، تعديل قراءة بعدين ما يرجّعها 25.
-- آمن لإعادة التشغيل، ونفسه موجود بـ schema.sql. ⚠️ بعد 014_min_toggle.sql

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
  -- القراءة اللي انلغى عنها الحد الأدنى بتضل بدونه. مبلغ الحد الأدنى من القراءة نفسها
  -- (بيتغيّر إذا انعدّل للدورة كلها، مثلاً 15 بدل 25)، وحد الاستهلاك من سجل الأسعار وقت القراءة
  select * into bill from calc_bill(cons, r.price, case when ph.min_enabled and not r.min_waived then ph.min_kwh else -1 end, r.min_amount);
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
