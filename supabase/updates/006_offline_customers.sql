-- تحديث 006: إضافة مشترك جديد من الجهاز حتى بدون نت (المرحلة 3). آمن لإعادة التشغيل، ونفسه موجود بـ schema.sql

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
    insert into customers(id, company_id, account_no, name, national_id, phone, meter_no, address, is_special, route_order,
                          initial_reading, notes, created_by)
    values (coalesce(new_id, gen_random_uuid()), cid, acc, trim(p ->> 'name'), coalesce(trim(p ->> 'national_id'), ''), coalesce(trim(p ->> 'phone'), ''), coalesce(trim(p ->> 'meter_no'), ''),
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
