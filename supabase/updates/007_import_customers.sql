-- تحديث 007: استيراد المشتركين من Excel (المرحلة 7) + عرض القراءات بثلاث خانات بالرسائل. آمن لإعادة التشغيل، ونفسه موجود بـ schema.sql

-- القراءات ممكن تكون 3 خانات بعد الفاصلة (مثلاً 287.803) وما بتتقرّب
create or replace function public.fmt_num(x numeric) returns text
language sql immutable as $$ select trim_scale(round(x, 3))::text $$;

-- استيراد مشتركين من ملف Excel (مدير الشركة فقط). كل صف لحاله: إذا فشل صف ما بيأثر على الباقي.
-- رقم الحساب الموجود بيتخطّى (فإعادة استيراد نفس الملف ما بتكرر حدا)، وما في رسوم اشتراك.
-- p_rows: [{account_no, name, phone, national_id, meter_no, address, initial_reading, opening_balance, status, notes}]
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
      insert into customers(company_id, account_no, name, national_id, phone, meter_no, address, status, route_order, initial_reading, notes, created_by)
      values (cid, acc, trim(r ->> 'name'), nid, coalesce(trim(r ->> 'phone'), ''), coalesce(trim(r ->> 'meter_no'), ''),
              coalesce(trim(r ->> 'address'), ''), st, acc, coalesce((r ->> 'initial_reading')::numeric, 0), coalesce(r ->> 'notes', ''), auth.uid())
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
revoke execute on function public.import_customers(jsonb) from public, anon;
grant execute on function public.import_customers(jsonb) to authenticated;
