-- تحديث 003: تحميل التطبيق بطلب واحد (app_bootstrap). آمن لإعادة التشغيل، ونفسه موجود بـ schema.sql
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
      'settings', (select to_jsonb(s) from company_settings s where s.company_id = cid),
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
