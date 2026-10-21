-- تحديث 002: إشعارات الجوال (Web Push). آمن لإعادة التشغيل، ونفسه موجود بـ schema.sql
create or replace function public.notify(cid uuid, p_kind text, p_title text, p_body text,
  p_data jsonb default '{}', p_key text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_key is null then
    insert into notifications(company_id, kind, title, body, data) values (cid, p_kind, p_title, p_body, p_data);
  else
    insert into notifications(company_id, kind, title, body, data, dedupe_key)
    values (cid, p_kind, p_title, p_body, p_data, p_key)
    on conflict (company_id, dedupe_key) do update
      set title = excluded.title, body = excluded.body, data = excluded.data,
          created_at = clock_timestamp(), read_at = null;
  end if;
end $$;

-- ------------------------------------------------------------
-- 10) إشعارات الجوال (Web Push): للمدير بس، على الأحداث المهمة
--   - كل جهاز فعّل الإشعارات إله صف بـ push_subscriptions.
--   - أي إشعار مهم بينضاف، الـ trigger بينادي Edge Function «push-notify» عبر pg_net.
--   - مفاتيح VAPID ورابط الدالة بـ push_settings: الدالة بتعبّيهم لحالها أول مرة،
--     والجدول بدون أي صلاحية للمتصفح (service role بس).
-- ------------------------------------------------------------

alter table public.notifications add column if not exists pushed_at timestamptz;

create table if not exists public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  user_agent  text,
  created_at  timestamptz not null default now(),
  last_ok_at  timestamptz
);
create index if not exists push_subs_company_idx on public.push_subscriptions(company_id);

create table if not exists public.push_settings (
  id                int primary key default 1 check (id = 1),
  function_url      text,
  vapid_public_key  text,
  vapid_private_key text,
  updated_at        timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;
alter table public.push_settings      enable row level security;
-- push_settings: بدون policy = ممنوع على الكل (إلا service role)

drop policy if exists push_subs_select on public.push_subscriptions;
create policy push_subs_select on public.push_subscriptions for select to authenticated
  using (user_id = auth.uid());

grant select on public.push_subscriptions to authenticated;
revoke all on public.push_settings from authenticated, anon, public;
grant all on public.push_subscriptions, public.push_settings to service_role;

-- الأحداث اللي بتوصل على الجوال
create or replace function public.push_kinds() returns text[]
language sql immutable as $$
  select array['reading_edit','payment','readings_complete','overdue','sms_failed','conflict','abnormal']
$$;

-- تسجيل جهاز المدير (الاشتراك من المتصفح)
create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_ua text default null)
returns void language plpgsql security definer set search_path = public as $$
declare cid uuid := my_company();
begin
  if not is_company_admin(cid) then perform fail('إشعارات الجوال للمدير فقط', 'forbidden'); end if;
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

create or replace function public.push_unsubscribe(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from push_subscriptions where endpoint = p_endpoint and user_id = auth.uid()
$$;

-- لما ينضاف إشعار مهم (أو يتجدد إشعار مكرر): نادِ push-notify
create or replace function public.push_on_notification() returns trigger
language plpgsql security definer set search_path = public as $$
declare u text;
begin
  if not (new.kind = any(push_kinds())) then return new; end if;
  if tg_op = 'UPDATE' and new.created_at is not distinct from old.created_at then return new; end if;
  if not exists (select 1 from push_subscriptions where company_id = new.company_id) then return new; end if;
  select function_url into u from push_settings where id = 1;
  if u is null then return new; end if;
  begin
    perform net.http_post(url := u, body := jsonb_build_object('notification_id', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds := 10000);
  exception when others then
    raise warning 'push: تعذّر طلب pg_net: %', sqlerrm;  -- الإشعار نفسه ما بيتأثر
  end;
  return new;
end $$;

-- التحديث المكرر (dedupe) بيرجّع الإشعار جديد، فلازم ينبعت مرة ثانية
create or replace function public.notifications_reset_push() returns trigger
language plpgsql as $$
begin
  if new.created_at is distinct from old.created_at then new.pushed_at := null; end if;
  return new;
end $$;

drop trigger if exists notifications_reset_push on public.notifications;
create trigger notifications_reset_push before update on public.notifications
  for each row execute function public.notifications_reset_push();

drop trigger if exists notifications_push on public.notifications;
create trigger notifications_push after insert or update on public.notifications
  for each row execute function public.push_on_notification();

revoke execute on function public.push_on_notification(), public.notifications_reset_push(), public.push_kinds(),
  public.push_subscribe(text, text, text, text), public.push_unsubscribe(text) from public, anon, authenticated;
grant execute on function public.push_subscribe(text, text, text, text), public.push_unsubscribe(text) to authenticated;
grant execute on function public.push_kinds() to service_role;

do $$ begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net غير متاح، إشعارات الجوال ما رح تنبعت: %', sqlerrm;
end $$;
