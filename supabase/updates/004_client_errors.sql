-- تحديث 004: سجل أخطاء الأجهزة. آمن لإعادة التشغيل، ونفسه موجود بـ schema.sql
-- ------------------------------------------------------------
-- 12) سجل أخطاء الأجهزة: أي خطأ بيصير بالتطبيق على جوال أي مستخدم بينسجّل هون،
--     ومطوّر المنصة بيشوفه من لوحته. بيتمسح تلقائياً بعد 30 يوم.
-- ------------------------------------------------------------
create table if not exists public.client_errors (
  id           bigserial primary key,
  company_id   uuid references public.companies(id) on delete cascade,
  user_id      uuid,
  kind         text not null default 'error',
  message      text not null,
  stack        text,
  route        text,
  user_agent   text,
  app_version  text,
  hits         int not null default 1,
  occurred_at  timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists client_errors_created_idx on public.client_errors(created_at desc);
create index if not exists client_errors_user_idx on public.client_errors(user_id, created_at desc);

alter table public.client_errors enable row level security;
drop policy if exists client_errors_select on public.client_errors;
create policy client_errors_select on public.client_errors for select to authenticated
  using (is_platform_admin());
grant select on public.client_errors to authenticated;
grant all on public.client_errors to service_role;
grant usage, select on sequence public.client_errors_id_seq to service_role;

-- تسجيل دفعة أخطاء من جهاز (لحد 20 بالطلب، و100 بالساعة لكل مستخدم عشان ما حدا يعبّي الجدول)
create or replace function public.log_client_errors(p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare it jsonb; n int := 0; recent int; cid uuid;
begin
  if auth.uid() is null or jsonb_typeof(p_items) <> 'array' then return 0; end if;
  select count(*) into recent from client_errors where user_id = auth.uid() and created_at > now() - interval '1 hour';
  select company_id into cid from profiles where id = auth.uid();
  for it in select * from jsonb_array_elements(p_items) limit 20 loop
    exit when recent + n >= 100;
    continue when coalesce(it ->> 'message', '') = '';
    insert into client_errors(company_id, user_id, kind, message, stack, route, user_agent, app_version, hits, occurred_at)
    values (cid, auth.uid(), left(coalesce(it ->> 'kind', 'error'), 30), left(it ->> 'message', 500), left(it ->> 'stack', 3000),
      left(it ->> 'route', 200), left(it ->> 'ua', 300), left(it ->> 'version', 40),
      least(greatest(coalesce((it ->> 'hits')::int, 1), 1), 1000),
      case when (it ->> 'at') ~ '^\d{4}-\d{2}-\d{2}T' then (it ->> 'at')::timestamptz end);
    n := n + 1;
  end loop;
  -- تنظيف: أقدم من 30 يوم
  delete from client_errors where created_at < now() - interval '30 days';
  return n;
end $$;

create or replace function public.clear_client_errors() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then perform fail('للمطوّر فقط', 'forbidden'); end if;
  delete from client_errors;
end $$;

revoke execute on function public.log_client_errors(jsonb), public.clear_client_errors() from public, anon;
grant execute on function public.log_client_errors(jsonb), public.clear_client_errors() to authenticated;
