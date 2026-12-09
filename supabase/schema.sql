-- ============================================================
--  منصة «عدّاد» — مخطط قاعدة البيانات الكامل
--  آمن لإعادة التشغيل: شغّله كامل من SQL Editor بأي وقت.
-- ============================================================

create extension if not exists pgcrypto with schema extensions;

-- ------------------------------------------------------------
-- 1) الجداول
-- ------------------------------------------------------------

create table if not exists public.companies (
  id               uuid primary key default gen_random_uuid(),
  name             text not null,
  plan_name        text not null default 'أساسية',
  max_customers    int  not null default 150 check (max_customers >= 0),
  max_staff        int  not null default 3   check (max_staff >= 0),
  subscription     text not null default 'monthly' check (subscription in ('trial','monthly','yearly','lifetime')),
  expires_at       date,
  status           text not null default 'active' check (status in ('active','suspended')),
  phone            text,
  notes            text,
  created_at       timestamptz not null default now()
);

-- مفتاح tweetsms: كتابة فقط. ولا دور عام إله صلاحية عليه.
create table if not exists public.company_secrets (
  company_id   uuid primary key references public.companies(id) on delete cascade,
  sms_api_key  text,
  sms_sender   text,
  updated_at   timestamptz not null default now()
);

create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  company_id  uuid references public.companies(id) on delete cascade,
  username    text not null unique,
  full_name   text not null default '',
  role        text not null default 'staff' check (role in ('platform_admin','company_admin','staff')),
  permissions jsonb not null default '{"readings":true,"payments":false,"customers":false,"export":false}',
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.company_settings (
  company_id        uuid primary key references public.companies(id) on delete cascade,
  price_general     numeric(10,3) not null default 1.0,
  price_special     numeric(10,3) not null default 1.0,
  subscription_fee  numeric(10,2) not null default 35,
  min_ratio         numeric(5,4)  not null default 0.70 check (min_ratio between 0 and 1),
  new_sub_fee       numeric(10,2) not null default 50,
  transfer_number   text not null default '',
  transfer_label    text not null default 'جوال باي/بال باي',
  sms_template      text not null default E'فاتورتك {الفاتورة}ش\nالقراءة الحالية {القراءة_الحالية} (السابقة {القراءة_السابقة})\nدين سابق {الدين_السابق}ش | المطلوب {المجموع}ش\nتحويل {رقم_التحويل} جوال باي/بال باي',
  reminder_template text not null default E'تذكير: المطلوب {المجموع}ش\nتحويل {رقم_التحويل} جوال باي/بال باي',
  receipt_template  text not null default E'وصلتنا دفعتك {المبلغ}ش، شكراً لك\nالمتبقي عليك {المتبقي}ش',
  receipt_sms       boolean not null default false,
  reading_weekday   int not null default 4 check (reading_weekday between 0 and 6),
  grace_hours       int not null default 48 check (grace_hours > 0),
  abnormal_factor   numeric(5,2) not null default 3,
  features          jsonb not null default '{"loss":false,"expenses":false}',
  updated_at        timestamptz not null default now()
);

-- الحد الأدنى (قرار المستخدم 20/10): إذا الاستهلاك ≤ min_kwh كيلو → الزبون بيدفع min_amount ثابت،
-- غير هيك → الاستهلاك × سعر الكيلو. (subscription_fee و min_ratio قديمين وما عاد ينستخدموا)
alter table public.company_settings add column if not exists min_kwh numeric(10,3) not null default 0.7;
alter table public.company_settings add column if not exists min_amount numeric(10,2) not null default 25;
-- شعار الشركة (صورة صغيرة data:image، بتظهر بالتطبيق والكشوفات، مش بالرسائل)
alter table public.companies add column if not exists logo text;

create table if not exists public.price_history (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies(id) on delete cascade,
  price_general    numeric(10,3) not null,
  price_special    numeric(10,3) not null,
  subscription_fee numeric(10,2) not null,
  min_ratio        numeric(5,4)  not null,
  effective_from   timestamptz not null default now(),
  created_by       uuid
);
alter table public.price_history add column if not exists min_kwh numeric(10,3) not null default 0.7;
alter table public.price_history add column if not exists min_amount numeric(10,2) not null default 25;
create index if not exists price_history_company_idx on public.price_history(company_id, effective_from desc);

create table if not exists public.customers (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies(id) on delete cascade,
  account_no       int  not null,
  name             text not null,
  phone            text not null default '',
  meter_no         text not null default '',
  address          text not null default '',
  is_special       boolean not null default false,
  status           text not null default 'active' check (status in ('active','disconnected','archived')),
  route_order      int  not null default 0,
  initial_reading  numeric(14,3) not null default 0,
  notes            text not null default '',
  created_by       uuid,
  created_at       timestamptz not null default now(),
  unique (company_id, account_no)
);
create index if not exists customers_company_idx on public.customers(company_id);

-- فئات أسعار استثنائية إضافية (غير «استثنائي» الأساسي اللي سعره بالإعدادات): كل فئة اسم وسعر كيلو
create table if not exists public.price_tiers (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  name        text not null,
  price       numeric(10,3) not null check (price >= 0),
  created_at  timestamptz not null default now()
);
create index if not exists price_tiers_company_idx on public.price_tiers(company_id);
alter table public.customers add column if not exists price_tier_id uuid references public.price_tiers(id) on delete set null;
-- الطبلون: كل طبلون (رقم أو اسم) فيه مجموعة مشتركين، وجولة القراءة بتتصفّى حسبه
alter table public.customers add column if not exists panel text not null default '';
-- الجولة الافتتاحية (بعد إعادة الضبط): قراءات العدادات الحقيقية بتصير قراءات بداية بدون فواتير
alter table public.company_settings add column if not exists opening_round boolean not null default false;
alter table public.customers add column if not exists opening_read_at timestamptz;
alter table public.customers add column if not exists opening_read_by uuid;
-- رقم الدورة الأساسي (مثلاً 5 من كشف قديم): أول دورة بالتطبيق بتاخد الرقم + 1
alter table public.company_settings add column if not exists cycle_base int not null default 0;
-- رسالة الزبون بدون رقم الدورة (17/11): بتعتمد على القراءة السابقة والحالية بس
alter table public.company_settings alter column sms_template set default
  E'فاتورتك {الفاتورة}ش\nالقراءة الحالية {القراءة_الحالية} (السابقة {القراءة_السابقة})\nدين سابق {الدين_السابق}ش | المطلوب {المجموع}ش\nتحويل {رقم_التحويل} جوال باي/بال باي';
update public.company_settings set sms_template = substr(sms_template, char_length('دورة {رقم_الدورة} | ') + 1)
where left(sms_template, char_length('دورة {رقم_الدورة} | ')) = 'دورة {رقم_الدورة} | ';
-- رقم الهوية: ثابت وما بيتكرر داخل الشركة
alter table public.customers add column if not exists national_id text not null default '';
create unique index if not exists customers_national_id_uniq on public.customers(company_id, national_id) where national_id <> '';

create table if not exists public.cycles (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies(id) on delete cascade,
  number         int  not null,
  scheduled_date date not null,
  status         text not null default 'open' check (status in ('open','sent','closed')),
  opened_at      timestamptz not null default now(),
  sent_at        timestamptz,
  closed_at      timestamptz,
  opened_by      uuid,
  unique (company_id, number)
);

create table if not exists public.readings (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies(id) on delete cascade,
  customer_id      uuid not null references public.customers(id) on delete cascade,
  cycle_id         uuid not null references public.cycles(id) on delete cascade,
  value            numeric(14,3) not null check (value >= 0),
  previous_value   numeric(14,3) not null,
  consumption      numeric(14,3) not null,
  price            numeric(10,3) not null,
  actual_amount    numeric(14,4) not null,
  min_amount       numeric(14,4) not null,
  final_amount     numeric(12,2) not null,
  min_applied      boolean not null,
  meter_change     boolean not null default false,
  change_reason    text,
  abnormal         boolean not null default false,
  edited           boolean not null default false,
  entered_by       uuid,
  client_uuid      uuid unique,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (customer_id, cycle_id)
);
create index if not exists readings_company_cycle_idx on public.readings(company_id, cycle_id);
-- إيقاف الحد الأدنى مؤقتاً (مثلاً عطل بالمولد): مفتاح بالإعدادات وبسجل الأسعار، والقراءة اللي انلغى عنها بتنعلّم
alter table public.company_settings add column if not exists min_enabled boolean not null default true;
alter table public.price_history add column if not exists min_enabled boolean not null default true;
alter table public.readings add column if not exists min_waived boolean not null default false;

create table if not exists public.reading_edits (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  reading_id  uuid not null references public.readings(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  old_value   numeric(14,3) not null,
  new_value   numeric(14,3) not null,
  old_final   numeric(12,2) not null,
  new_final   numeric(12,2) not null,
  reason      text not null,
  edited_by   uuid,
  created_at  timestamptz not null default now()
);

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

-- دفتر الحساب: موجب = على الزبون، سالب = له.
create table if not exists public.ledger (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  kind        text not null check (kind in ('invoice','payment','new_sub_fee','adjustment','opening_balance','reversal')),
  amount      numeric(12,2) not null,
  cycle_id    uuid references public.cycles(id),
  ref_id      uuid,
  note        text not null default '',
  created_by  uuid,
  created_at  timestamptz not null default now()
);
create index if not exists ledger_customer_idx on public.ledger(customer_id, created_at);
create index if not exists ledger_company_idx on public.ledger(company_id, created_at);

create table if not exists public.payments (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  amount      numeric(12,2) not null check (amount > 0),
  method      text not null check (method in ('cash','jawwal_pay','palpay')),
  reference   text not null default '',
  note        text not null default '',
  reversed    boolean not null default false,
  client_uuid uuid unique,
  created_by  uuid,
  created_at  timestamptz not null default now()
);
create index if not exists payments_company_idx on public.payments(company_id, created_at);

create table if not exists public.messages (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete cascade,
  cycle_id    uuid references public.cycles(id) on delete cascade,
  kind        text not null check (kind in ('reading','reminder','broadcast','receipt')),
  phone       text not null,
  body        text not null,
  parts       int  not null default 1,
  status      text not null default 'pending' check (status in ('pending','sending','sent','delivered','failed')),
  provider_id text,
  error       text,
  attempts    int not null default 0,
  overdue_notified boolean not null default false,
  created_by  uuid,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz
);
-- تقارير التسليم من tweetsms (delivered · pending · phone_off · undelivered)
alter table public.messages add column if not exists dlr_status text;
alter table public.messages add column if not exists dlr_at timestamptz;

create unique index if not exists messages_one_reading_per_cycle
  on public.messages(cycle_id, customer_id) where kind = 'reading';
create index if not exists messages_company_idx on public.messages(company_id, created_at desc);

create table if not exists public.disconnections (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  action      text not null check (action in ('disconnect','reconnect')),
  note        text not null default '',
  created_by  uuid,
  created_at  timestamptz not null default now()
);

create table if not exists public.audit_log (
  id          bigserial primary key,
  company_id  uuid,
  actor       uuid,
  action      text not null,
  entity      text not null,
  entity_id   text,
  before      jsonb,
  after       jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists audit_company_idx on public.audit_log(company_id, created_at desc);

create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  kind        text not null,
  title       text not null,
  body        text not null default '',
  data        jsonb not null default '{}',
  dedupe_key  text,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create unique index if not exists notifications_dedupe on public.notifications(company_id, dedupe_key);
create index if not exists notifications_company_idx on public.notifications(company_id, created_at desc);

-- الميزات المخفية
create table if not exists public.expenses (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  category    text not null check (category in ('diesel','oil','maintenance','salaries','other')),
  amount      numeric(12,2) not null check (amount > 0),
  spent_on    date not null default current_date,
  note        text not null default '',
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);

-- مطابقة صندوق الدورة (يوم القراءة): الكاش المتوقع مقابل المعدود
create table if not exists public.cash_closings (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id) on delete cascade,
  cycle_id      uuid not null references public.cycles(id) on delete cascade,
  expected_cash numeric(12,2) not null,
  actual_cash   numeric(12,2) not null,
  difference    numeric(12,2) not null,
  note          text not null default '',
  closed_by     uuid,
  created_at    timestamptz not null default now(),
  unique (cycle_id)
);

create table if not exists public.main_meter_readings (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  cycle_id    uuid not null references public.cycles(id) on delete cascade,
  value       numeric(14,3) not null check (value >= 0),
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (cycle_id)
);

-- ------------------------------------------------------------
-- 2) دوال الهوية والصلاحيات
-- ------------------------------------------------------------

create or replace function public.my_company() returns uuid
language sql stable security definer set search_path = public as $$
  select company_id from profiles where id = auth.uid() and active
$$;

create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'platform_admin' and active)
$$;

create or replace function public.is_company_admin(cid uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles
    where id = auth.uid() and role = 'company_admin' and active
      and company_id = coalesce(cid, company_id))
$$;

create or replace function public.has_perm(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles
    where id = auth.uid() and active and company_id is not null
      and (role = 'company_admin' or coalesce((permissions ->> p)::boolean, false)))
$$;

create or replace function public.is_member(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and active and company_id = cid)
$$;

-- الشركة بتقدر تضيف بيانات؟ (فعّالة واشتراكها مش منتهي)
create or replace function public.company_writable(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from companies
    where id = cid and status = 'active' and (expires_at is null or expires_at >= current_date))
$$;

-- رمي خطأ بنص عربي + كود للمتصفح (hint)
create or replace function public.fail(msg text, code text) returns void
language plpgsql as $$
begin
  raise exception using message = msg, errcode = 'P0001', hint = code;
end $$;

-- تحقق موحّد: عضو فعّال + صلاحية + شركة قابلة للكتابة. بيرجع company_id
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

-- ------------------------------------------------------------
-- 3) المحاسب الآلي
-- ------------------------------------------------------------

-- التقريب لأقرب شيكل: 0.50 بالزبط بينزل (round half down)
create or replace function public.round_half_down(x numeric) returns numeric
language sql immutable as $$ select ceil(x - 0.5) $$;

-- حساب الفاتورة. بيرجع: actual, min_amount, final, min_applied
-- الاستهلاك ≤ حد الكيلو → المبلغ الثابت. غير هيك → الاستهلاك × السعر، وبعدين التقريب (0.50 بينزل)
drop function if exists public.calc_bill(numeric, numeric, numeric, numeric);
create function public.calc_bill(p_consumption numeric, p_price numeric, p_min_kwh numeric, p_min_amount numeric)
returns table(actual numeric, min_amount numeric, final numeric, min_applied boolean)
language sql immutable as $$
  select a, p_min_amount,
         case when p_consumption <= p_min_kwh then round_half_down(p_min_amount) else round_half_down(a) end,
         p_consumption <= p_min_kwh
  from (select round(p_consumption * p_price, 4) as a) s
$$;

-- الأسعار السارية بلحظة معيّنة
create or replace function public.price_at(cid uuid, at timestamptz default now())
returns public.price_history
language sql stable security definer set search_path = public as $$
  select * from price_history where company_id = cid and effective_from <= at
  order by effective_from desc limit 1
$$;

create or replace function public.customer_balance(cust uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount), 0) from ledger where customer_id = cust
$$;

-- عدد أجزاء SMS (نفس منطق المتصفح)
create or replace function public.sms_parts(body text) returns int
language sql immutable as $$
  select case
    when body ~ '[^\n\r -~£¥èéùìòÇØøÅå_ÆæßÉ¤¡ÄÖÑÜ§¿äöñüà@$]' then
      case when char_length(body) <= 70 then 1 else ceil(char_length(body) / 67.0)::int end
    else
      case when char_length(body) <= 160 then 1 else ceil(char_length(body) / 153.0)::int end
  end
$$;

-- رقم بدون أصفار زايدة: 1430.500 → 1430.5
-- القراءات ممكن تكون 3 خانات بعد الفاصلة (مثلاً 287.803) وما بتتقرّب
create or replace function public.fmt_num(x numeric) returns text
language sql immutable as $$ select trim_scale(round(x, 3))::text $$;

-- تعبئة القالب. سطر فيه {الدين_السابق} بينحذف إذا ما في دين.
create or replace function public.render_template(tpl text, vars jsonb) returns text
language plpgsql immutable as $$
declare
  line text; out_lines text[] := '{}'; k text; v text;
begin
  foreach line in array string_to_array(replace(tpl, E'\r', ''), E'\n') loop
    if position('{الدين_السابق}' in line) > 0 and coalesce((vars ->> 'الدين_السابق')::numeric, 0) = 0 then
      continue;
    end if;
    for k, v in select key, value from jsonb_each_text(vars) loop
      line := replace(line, '{' || k || '}', coalesce(v, ''));
    end loop;
    out_lines := out_lines || line;
  end loop;
  return array_to_string(out_lines, E'\n');
end $$;

-- نص رسالة القراءة لزبون بدورة
create or replace function public.render_reading_message(p_reading uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare r readings; cy cycles; s company_settings; bal numeric;
begin
  select * into r from readings where id = p_reading;
  select * into cy from cycles where id = r.cycle_id;
  select * into s from company_settings where company_id = r.company_id;
  bal := customer_balance(r.customer_id);
  return render_template(s.sms_template, jsonb_build_object(
    'رقم_الدورة', cy.number,
    'الفاتورة', fmt_num(r.final_amount),
    'القراءة_الحالية', fmt_num(r.value),
    'القراءة_السابقة', fmt_num(r.previous_value),
    'الدين_السابق', fmt_num(bal - r.final_amount),
    'المجموع', fmt_num(greatest(bal, 0)),
    'رقم_التحويل', s.transfer_number));
end $$;

-- ------------------------------------------------------------
-- 4) الإشعارات وسجل التدقيق
-- ------------------------------------------------------------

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

create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  -- الشعار صورة كبيرة، ما منكرره بالسجل
  b jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) - 'logo' end;
  a jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) - 'logo' end;
  cid uuid;
begin
  if tg_table_name = 'companies' then cid := coalesce(new.id, old.id);
  else cid := coalesce((a ->> 'company_id')::uuid, (b ->> 'company_id')::uuid); end if;
  if tg_op = 'UPDATE' and b = a then return new; end if;
  -- إعادة ضبط بيانات الشركة: سطر واحد بالسجل بدل آلاف الأسطر
  if current_setting('addad.reset_company', true) = cid::text then return coalesce(new, old); end if;
  insert into audit_log(company_id, actor, action, entity, entity_id, before, after)
  values (cid, auth.uid(), lower(tg_op), tg_table_name,
          coalesce(a ->> 'id', b ->> 'id', a ->> 'company_id'), b, a);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['companies','profiles','company_settings','customers','cycles','readings',
                           'payments','disconnections','expenses','main_meter_readings','cash_closings'] loop
    execute format('drop trigger if exists trg_audit on public.%I', t);
    execute format('create trigger trg_audit after insert or update or delete on public.%I
                    for each row execute function public.audit_row()', t);
  end loop;
end $$;

-- الدفتر ثابت: ممنوع تعديل أو حذف
create or replace function public.ledger_immutable() returns trigger
language plpgsql as $$
begin
  -- الحذف النهائي للمشترك (delete_customer للمدير) بيمسح دفتره كمان
  if tg_op = 'DELETE' and current_setting('addad.purge_customer', true) = old.customer_id::text then return old; end if;
  -- الحذف النهائي للشركة (purge_company من دالة admin-users لمطوّر المنصة)
  if tg_op = 'DELETE' and current_setting('addad.purge_company', true) = old.company_id::text then return old; end if;
  -- إعادة ضبط بيانات الشركة (reset_company_data للمدير)
  if tg_op = 'DELETE' and current_setting('addad.reset_company', true) = old.company_id::text then return old; end if;
  raise exception using message = 'قيود الدفتر ثابتة، ويتم التصحيح بقيد عكسي فقط', errcode = 'P0001', hint = 'ledger_immutable';
end $$;
drop trigger if exists trg_ledger_immutable on public.ledger;
create trigger trg_ledger_immutable before update or delete on public.ledger
  for each row execute function public.ledger_immutable();
-- (حذف الشركة كاملة بيحذف دفترها عبر cascade، ولهيك ما منمنع truncate)

-- حدود الباقة داخل القاعدة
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
drop trigger if exists trg_customer_limit on public.customers;
create trigger trg_customer_limit before insert on public.customers
  for each row execute function public.enforce_customer_limit();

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
drop trigger if exists trg_staff_limit on public.profiles;
create trigger trg_staff_limit before insert or update on public.profiles
  for each row execute function public.enforce_staff_limit();

-- إعدادات الشركة الجديدة + أول سعر بالسجل التاريخي
create or replace function public.company_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into company_settings(company_id) values (new.id) on conflict do nothing;
  insert into price_history(company_id, price_general, price_special, subscription_fee, min_ratio, min_kwh, min_amount, effective_from)
  select new.id, price_general, price_special, subscription_fee, min_ratio, min_kwh, min_amount, '2000-01-01'
  from company_settings where company_id = new.id
  and not exists (select 1 from price_history where company_id = new.id);
  return new;
end $$;
drop trigger if exists trg_company_defaults on public.companies;
create trigger trg_company_defaults after insert on public.companies
  for each row execute function public.company_defaults();

-- ------------------------------------------------------------
-- 5) العرض الموحّد للزبائن (بيحترم RLS)
-- ------------------------------------------------------------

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

-- ------------------------------------------------------------
-- 6) دوال العمليات (RPC)
-- ------------------------------------------------------------

-- القراءة السابقة للزبون قبل دورة معيّنة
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

create or replace function public.reading_locked(cust uuid, cyc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from messages where customer_id = cust and cycle_id = cyc
                 and kind = 'reading' and status in ('sending','sent','delivered'))
$$;

-- إدخال قراءة (بيشتغل مع صندوق الصادر: client_uuid بيمنع التكرار)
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

-- تعديل قراءة: السبب إجباري. بعد إرسال الرسالة: المدير بس.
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

-- تسجيل دفعة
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

-- إلغاء دفعة مسجّلة بالغلط: قيد عكسي (المدير فقط)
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

-- إضافة / تعديل زبون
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
    insert into customers(id, company_id, account_no, name, national_id, phone, meter_no, address, is_special, price_tier_id, route_order,
                          initial_reading, notes, panel, created_by)
    values (coalesce(new_id, gen_random_uuid()), cid, acc, trim(p ->> 'name'), coalesce(trim(p ->> 'national_id'), ''), coalesce(trim(p ->> 'phone'), ''), coalesce(trim(p ->> 'meter_no'), ''),
            coalesce(trim(p ->> 'address'), ''), coalesce((p ->> 'is_special')::boolean, false),
            (select t.id from price_tiers t where t.id = nullif(p ->> 'price_tier_id', '')::uuid and t.company_id = cid),
            coalesce((p ->> 'route_order')::int, acc), coalesce((p ->> 'initial_reading')::numeric, 0),
            coalesce(p ->> 'notes', ''), coalesce(trim(p ->> 'panel'), ''), auth.uid())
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
    if p ? 'price_tier_id' and nullif(p ->> 'price_tier_id', '')::uuid is distinct from c.price_tier_id and not is_company_admin(cid) then
      perform fail('تغيير فئة السعر متاح للمدير فقط', 'forbidden');
    end if;
    update customers set
      name = trim(p ->> 'name'),
      national_id = coalesce(trim(p ->> 'national_id'), national_id),
      phone = coalesce(trim(p ->> 'phone'), phone),
      meter_no = coalesce(trim(p ->> 'meter_no'), meter_no),
      address = coalesce(trim(p ->> 'address'), address),
      is_special = coalesce((p ->> 'is_special')::boolean, is_special),
      price_tier_id = case when p ? 'price_tier_id'
                           then (select t.id from price_tiers t where t.id = nullif(p ->> 'price_tier_id', '')::uuid and t.company_id = cid)
                           else price_tier_id end,
      route_order = coalesce((p ->> 'route_order')::int, route_order),
      notes = coalesce(p ->> 'notes', notes),
      panel = coalesce(trim(p ->> 'panel'), panel)
    where id = c.id returning * into c;
  end if;
  return jsonb_build_object('status', 'ok', 'customer', to_jsonb(c));
end $$;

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
      insert into customers(company_id, account_no, name, national_id, phone, meter_no, address, status, route_order, initial_reading, notes, panel, created_by)
      values (cid, acc, trim(r ->> 'name'), nid, coalesce(trim(r ->> 'phone'), ''), coalesce(trim(r ->> 'meter_no'), ''),
              coalesce(trim(r ->> 'address'), ''), st, acc, coalesce((r ->> 'initial_reading')::numeric, 0), coalesce(r ->> 'notes', ''),
              coalesce(trim(r ->> 'panel'), ''), auth.uid())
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

-- فئات الأسعار الاستثنائية الإضافية (المدير): قائمة، إضافة/تعديل، حذف (مشتركيها بيرجعوا للسعر العام)
create or replace function public.price_tiers_json(p_company uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'price', t.price,
           'customers', (select count(*) from customers c where c.price_tier_id = t.id)) order by t.created_at), '[]'::jsonb)
  from price_tiers t where t.company_id = p_company and (is_member(p_company) or is_platform_admin());
$$;

create or replace function public.save_price_tier(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; nm text := trim(coalesce(p ->> 'name', '')); pr numeric := (p ->> 'price')::numeric;
begin
  cid := require_perm('admin');
  if nm = '' then perform fail('اسم الفئة مطلوب', 'invalid'); end if;
  if pr is null or pr < 0 then perform fail('سعر الكيلو غير صحيح', 'invalid'); end if;
  if exists (select 1 from price_tiers where company_id = cid and lower(name) = lower(nm) and id is distinct from nullif(p ->> 'id', '')::uuid) then
    perform fail('يوجد فئة بالاسم نفسه', 'duplicate');
  end if;
  if nullif(p ->> 'id', '') is null then
    insert into price_tiers(company_id, name, price) values (cid, nm, pr);
  else
    update price_tiers set name = nm, price = pr where id = (p ->> 'id')::uuid and company_id = cid;
    if not found then perform fail('الفئة غير موجودة', 'not_found'); end if;
  end if;
  return jsonb_build_object('status', 'ok', 'price_tiers', price_tiers_json(cid));
end $$;

create or replace function public.delete_price_tier(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  cid := require_perm('admin');
  delete from price_tiers where id = p_id and company_id = cid;
  return jsonb_build_object('status', 'ok', 'price_tiers', price_tiers_json(cid));
end $$;

-- رقم الدورة الحالية (المدير): إذا في دورة بيتغيّر رقمها (لازم أكبر من اللي قبلها)، وإلا بينحفظ أساس والدورة الجاية = الرقم + 1
create or replace function public.set_cycle_number(p_number int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; cy cycles; prev_max int;
begin
  cid := require_perm('admin');
  if p_number is null or p_number < 0 or p_number > 100000 then perform fail('رقم الدورة غير صحيح', 'invalid'); end if;
  select * into cy from cycles where company_id = cid order by number desc limit 1;
  if cy.id is null then
    update company_settings set cycle_base = p_number where company_id = cid;
    return jsonb_build_object('status', 'ok', 'cycle', null, 'next', p_number + 1);
  end if;
  if p_number < 1 then perform fail('رقم الدورة غير صحيح', 'invalid'); end if;
  select max(number) into prev_max from cycles where company_id = cid and id <> cy.id;
  if p_number <= coalesce(prev_max, 0) then
    perform fail(format('يجب أن يكون رقم الدورة أكبر من رقم الدورة السابقة (%s)', prev_max), 'invalid');
  end if;
  update cycles set number = p_number where id = cy.id returning * into cy;
  return jsonb_build_object('status', 'ok', 'cycle', to_jsonb(cy), 'next', p_number + 1);
end $$;

-- حذف مشترك نهائياً (المدير): المشترك وكل قراءاته ودفعاته ودفتره ورسائله. التأكيد باسم المشترك نفسه.
-- سجل التدقيق بيحتفظ ببياناته ورصيده وقت الحذف، ورقم الحساب بيرجع متاح.
create or replace function public.delete_customer(p_customer uuid, p_confirm_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; c customers; bal numeric;
begin
  cid := require_perm('admin');
  select * into c from customers where id = p_customer and company_id = cid for update;
  if c.id is null then perform fail('المشترك غير موجود', 'not_found'); end if;
  if trim(coalesce(p_confirm_name, '')) <> trim(c.name) then perform fail('الاسم المكتوب لا يطابق اسم المشترك', 'invalid'); end if;
  bal := customer_balance(c.id);
  perform set_config('addad.purge_customer', c.id::text, true);
  delete from customers where id = c.id;
  perform set_config('addad.purge_customer', '', true);
  -- الرصيد وقت الحذف بسجل التدقيق (الدفتر انحذف)
  update audit_log set before = coalesce(before, '{}'::jsonb) || jsonb_build_object('balance', bal, 'deleted_permanently', true)
  where company_id = cid and entity = 'customers' and entity_id = c.id::text and action = 'delete';
  return jsonb_build_object('status', 'ok', 'name', c.name, 'account_no', c.account_no, 'balance', bal);
end $$;

revoke execute on function public.price_tiers_json(uuid), public.save_price_tier(jsonb), public.delete_price_tier(uuid),
  public.set_cycle_number(int), public.delete_customer(uuid, text) from public, anon;
grant execute on function public.price_tiers_json(uuid), public.save_price_tier(jsonb), public.delete_price_tier(uuid),
  public.set_cycle_number(int), public.delete_customer(uuid, text) to authenticated;

-- هل انقرا المشترك بهالدورة؟ (فحص سريع قبل الحفظ، عشان موظفين ما يقروا نفس العداد)
create or replace function public.reading_status(p_customer uuid, p_cycle uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare cid uuid := my_company(); r readings;
begin
  if cid is null or not (has_perm('readings') or is_company_admin(cid)) then perform fail('ليس لديك صلاحية لهذه العملية', 'forbidden'); end if;
  -- بدون دورة = الجولة الافتتاحية
  if p_cycle is null then
    return (select case when c.opening_read_at is null then jsonb_build_object('read', false)
                        else jsonb_build_object('read', true, 'value', c.initial_reading, 'at', c.opening_read_at, 'mine', c.opening_read_by = auth.uid(),
                               'by', (select coalesce(nullif(full_name, ''), username) from profiles where id = c.opening_read_by)) end
            from customers c where c.id = p_customer and c.company_id = cid);
  end if;
  select * into r from readings where customer_id = p_customer and cycle_id = p_cycle and company_id = cid;
  if r.id is null then return jsonb_build_object('read', false); end if;
  return jsonb_build_object('read', true, 'value', r.value, 'at', r.created_at, 'mine', r.entered_by = auth.uid(),
    'by', (select coalesce(nullif(full_name, ''), username) from profiles where id = r.entered_by));
end $$;
revoke execute on function public.reading_status(uuid, uuid) from public, anon;
grant execute on function public.reading_status(uuid, uuid) to authenticated;

-- توزيع مجموعة مشتركين على طبلون (أو شيلهم منه بقيمة فاضية)
create or replace function public.set_customers_panel(p_ids uuid[], p_panel text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; n int;
begin
  cid := require_perm('customers');
  update customers set panel = coalesce(trim(p_panel), '') where company_id = cid and id = any(p_ids);
  get diagnostics n = row_count;
  return jsonb_build_object('status', 'ok', 'updated', n);
end $$;
revoke execute on function public.set_customers_panel(uuid[], text) from public, anon;
grant execute on function public.set_customers_panel(uuid[], text) to authenticated;

-- إعادة ضبط بيانات الشركة (المدير): بتحذف الحركات بس وبتحافظ على المشتركين والإعدادات والأسعار والموظفين.
-- قراءة كل مشترك الأخيرة بتصير قراءته الأولى، والأرصدة بترجع صفر، وترقيم الدورات بيكمل من آخر رقم.
create or replace function public.reset_preview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare cid uuid;
begin
  cid := require_perm('admin');
  return jsonb_build_object(
    'customers', (select count(*) from customers where company_id = cid),
    'cycles', (select count(*) from cycles where company_id = cid),
    'readings', (select count(*) from readings where company_id = cid),
    'payments', (select count(*) from payments where company_id = cid),
    'messages', (select count(*) from messages where company_id = cid),
    'debt', (select coalesce(sum(amount), 0) from ledger where company_id = cid));
end $$;

drop function if exists public.reset_company_data(text);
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
revoke execute on function public.reset_preview(), public.reset_company_data(text, boolean) from public, anon;
grant execute on function public.reset_preview(), public.reset_company_data(text, boolean) to authenticated;

-- قراءة افتتاحية من الجولة (موظف القراءات أو المدير، وبتشتغل من صندوق الصادر بدون نت):
-- الرقم الحقيقي على العداد بيصير قراءة البداية بدون فاتورة. أول قراءة بتوصل هي المعتمدة،
-- وإذا وصلت قراءة مختلفة من موظف ثاني ما بتنحفظ وبيوصل للمدير «تعارض».
create or replace function public.submit_opening_reading(p_customer uuid, p_value numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid := my_company(); c customers; who text;
begin
  if cid is null or not (has_perm('readings') or is_company_admin(cid)) then perform fail('ليس لديك صلاحية لهذه العملية', 'forbidden'); end if;
  if not company_writable(cid) then perform fail('انتهى اشتراك الشركة، والنظام متاح للاطلاع فقط', 'expired'); end if;
  if not (select opening_round from company_settings where company_id = cid) then perform fail('لا توجد جولة افتتاحية جارية', 'no_opening'); end if;
  if p_value is null or p_value < 0 then perform fail('القراءة غير صحيحة', 'invalid'); end if;
  select * into c from customers where id = p_customer and company_id = cid for update;
  if c.id is null then perform fail('المشترك غير موجود', 'not_found'); end if;
  if c.opening_read_at is not null then
    if c.initial_reading = p_value then return jsonb_build_object('status', 'duplicate', 'value', c.initial_reading); end if;
    select full_name into who from profiles where id = auth.uid();
    perform notify(cid, 'conflict', 'تعارض في قراءة افتتاحية: ' || c.name,
      format('القراءة المسجّلة %s، وأرسل %s القراءة %s. يُرجى مراجعة قراءة البداية وتعديلها عند الحاجة.', fmt_num(c.initial_reading), coalesce(who, 'موظف'), fmt_num(p_value)),
      jsonb_build_object('customer_id', c.id, 'existing', c.initial_reading, 'incoming', p_value));
    return jsonb_build_object('status', 'conflict', 'value', c.initial_reading);
  end if;
  update customers set initial_reading = p_value, opening_read_at = now(), opening_read_by = auth.uid() where id = c.id;
  return jsonb_build_object('status', 'ok', 'value', p_value);
end $$;

-- تعديل قراءة البداية (المدير): مسموح بس إذا ما إله قراءات بالدورات، والسبب بسجل التدقيق
create or replace function public.set_initial_reading(p_customer uuid, p_value numeric, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; c customers; opening boolean;
begin
  cid := require_perm('admin');
  if p_value is null or p_value < 0 then perform fail('القراءة غير صحيحة', 'invalid'); end if;
  select * into c from customers where id = p_customer and company_id = cid for update;
  if c.id is null then perform fail('المشترك غير موجود', 'not_found'); end if;
  if exists (select 1 from readings where customer_id = c.id) then
    perform fail('لا يمكن تعديل قراءة البداية بعد تسجيل قراءات للمشترك. يمكن تعديل القراءة نفسها من الجولة أو من صفحة المشترك.', 'has_readings');
  end if;
  select opening_round into opening from company_settings where company_id = cid;
  update customers set initial_reading = p_value,
    opening_read_at = case when opening then now() else opening_read_at end,
    opening_read_by = case when opening then auth.uid() else opening_read_by end
  where id = c.id;
  insert into audit_log(company_id, actor, action, entity, entity_id, before, after)
  values (cid, auth.uid(), 'initial_reading', 'customers', c.id::text,
          jsonb_build_object('initial_reading', c.initial_reading),
          jsonb_build_object('initial_reading', p_value, 'reason', coalesce(trim(p_reason), '')));
  return jsonb_build_object('status', 'ok', 'value', p_value);
end $$;

-- إنهاء الجولة الافتتاحية (المدير): بعدها بيقدر يبدأ الدورة الأولى
create or replace function public.finish_opening_round() returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; n_read int; n_total int;
begin
  cid := require_perm('admin');
  select count(*) filter (where opening_read_at is not null), count(*) into n_read, n_total
  from customers where company_id = cid and status <> 'archived';
  update company_settings set opening_round = false where company_id = cid;
  insert into audit_log(company_id, actor, action, entity, entity_id, after)
  values (cid, auth.uid(), 'finish_opening', 'companies', cid::text, jsonb_build_object('read', n_read, 'total', n_total));
  return jsonb_build_object('status', 'ok', 'read', n_read, 'total', n_total);
end $$;

-- دين سابق على المشترك (المدير): قيد «رصيد افتتاحي» بالدفتر. التصحيح بقيد بالسالب (الدفتر ثابت)
create or replace function public.add_opening_balance(p_customer uuid, p_amount numeric, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; c customers; l ledger;
begin
  cid := require_perm('admin');
  if p_amount is null or p_amount = 0 or abs(p_amount) > 1000000 then perform fail('المبلغ غير صحيح', 'invalid'); end if;
  select * into c from customers where id = p_customer and company_id = cid;
  if c.id is null then perform fail('المشترك غير موجود', 'not_found'); end if;
  insert into ledger(company_id, customer_id, kind, amount, note, created_by)
  values (cid, c.id, 'opening_balance', round(p_amount, 2),
          coalesce(nullif(trim(p_note), ''), case when p_amount > 0 then 'دين سابق' else 'تصحيح دين سابق' end), auth.uid())
  returning * into l;
  return jsonb_build_object('status', 'ok', 'entry', to_jsonb(l), 'balance', customer_balance(c.id));
end $$;

revoke execute on function public.submit_opening_reading(uuid, numeric), public.set_initial_reading(uuid, numeric, text),
  public.finish_opening_round(), public.add_opening_balance(uuid, numeric, text) from public, anon;
grant execute on function public.submit_opening_reading(uuid, numeric), public.set_initial_reading(uuid, numeric, text),
  public.finish_opening_round(), public.add_opening_balance(uuid, numeric, text) to authenticated;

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

-- حذف شركة نهائياً (مطوّر المنصة): معاينة، نسخة احتياطية كاملة قبل الحذف، والحذف نفسه
create or replace function public.company_purge_preview(p_company uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then perform fail('هذه العملية متاحة لمطوّر المنصة فقط', 'forbidden'); end if;
  return jsonb_build_object(
    'name', (select name from companies where id = p_company),
    'customers', (select count(*) from customers where company_id = p_company),
    'users', (select count(*) from profiles where company_id = p_company),
    'cycles', (select count(*) from cycles where company_id = p_company),
    'readings', (select count(*) from readings where company_id = p_company),
    'payments', (select count(*) from payments where company_id = p_company),
    'messages', (select count(*) from messages where company_id = p_company),
    'debt', (select coalesce(sum(amount), 0) from ledger where company_id = p_company));
end $$;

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

-- بيتنادى من دالة admin-users بمفتاح service role بعد ما تتأكد إنه المستدعي مطوّر المنصة.
-- بيرجع حسابات الدخول (auth) عشان الدالة تحذفها كمان.
create or replace function public.purge_company(p_company uuid, p_confirm_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c companies; users uuid[]; n_customers int;
begin
  select * into c from companies where id = p_company for update;
  if c.id is null then perform fail('الشركة غير موجودة', 'not_found'); end if;
  if trim(coalesce(p_confirm_name, '')) <> trim(c.name) then perform fail('الاسم المكتوب لا يطابق اسم الشركة', 'invalid'); end if;
  select coalesce(array_agg(id), '{}') into users from profiles where company_id = c.id and role <> 'platform_admin';
  select count(*) into n_customers from customers where company_id = c.id;
  perform set_config('addad.purge_company', c.id::text, true);
  delete from companies where id = c.id;
  perform set_config('addad.purge_company', '', true);
  -- سجل التدقيق تبع الشركة (ما إله مفتاح أجنبي)، وبيضل سطر واحد بالحذف
  delete from audit_log where company_id = c.id;
  insert into audit_log(company_id, actor, action, entity, entity_id, before)
  values (null, auth.uid(), 'purge', 'companies', c.id::text,
          jsonb_build_object('name', c.name, 'customers', n_customers, 'users', cardinality(users)));
  return jsonb_build_object('status', 'ok', 'name', c.name, 'user_ids', to_jsonb(users), 'customers', n_customers);
end $$;

revoke execute on function public.company_purge_preview(uuid), public.company_export(uuid), public.purge_company(uuid, text) from public, anon;
grant execute on function public.company_purge_preview(uuid), public.company_export(uuid) to authenticated;
grant execute on function public.purge_company(uuid, text) to service_role;

-- فصل / إعادة توصيل / أرشفة (المدير)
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

-- دورة جديدة. التاريخ الافتراضي: يوم القراءة الجاي (الخميس). تغيير اليوم بيأثر على هالدورة بس.
create or replace function public.open_cycle(p_date date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; s company_settings; d date; n int; cy cycles;
begin
  cid := require_perm('admin');
  select * into s from company_settings where company_id = cid;
  if s.opening_round then perform fail('يُرجى إنهاء الجولة الافتتاحية أولاً، ثم بدء الدورة', 'opening_round'); end if;
  d := coalesce(p_date, current_date + ((s.reading_weekday - extract(dow from current_date)::int + 7) % 7));
  select greatest(coalesce(max(number), 0), s.cycle_base) + 1 into n from cycles where company_id = cid;
  update cycles set status = 'closed', closed_at = now() where company_id = cid and status <> 'closed';
  insert into cycles(company_id, number, scheduled_date, opened_by) values (cid, n, d, auth.uid()) returning * into cy;
  return jsonb_build_object('status', 'ok', 'cycle', to_jsonb(cy));
end $$;

create or replace function public.set_cycle_date(p_cycle uuid, p_date date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  cid := require_perm('admin');
  update cycles set scheduled_date = p_date where id = p_cycle and company_id = cid and status <> 'closed';
  return jsonb_build_object('status', 'ok');
end $$;

-- معاينة أو تجهيز رسائل الدورة (p_commit = true بينشئها بحالة «بالانتظار»)
create or replace function public.prepare_cycle_messages(p_cycle uuid, p_commit boolean default false)
returns table(message_id uuid, customer_id uuid, name text, phone text, body text, parts int, already boolean)
language plpgsql security definer set search_path = public as $$
declare cid uuid; r record; b text; mid uuid; was boolean;
begin
  cid := require_perm('admin');
  if not exists (select 1 from cycles where id = p_cycle and company_id = cid) then perform fail('الدورة غير موجودة', 'not_found'); end if;
  for r in select rd.id as rid, c.id as cust, c.name as cname, c.phone as cphone
           from readings rd join customers c on c.id = rd.customer_id
           where rd.cycle_id = p_cycle order by c.route_order, c.account_no loop
    select m.id into mid from messages m where m.cycle_id = p_cycle and m.customer_id = r.cust and m.kind = 'reading';
    was := mid is not null;
    b := render_reading_message(r.rid);
    if p_commit and not was and coalesce(r.cphone, '') <> '' then
      insert into messages(company_id, customer_id, cycle_id, kind, phone, body, parts, created_by)
      values (cid, r.cust, p_cycle, 'reading', r.cphone, b, sms_parts(b), auth.uid())
      on conflict do nothing returning id into mid;
    elsif was then
      select m.body into b from messages m where m.id = mid;
    end if;
    message_id := mid; customer_id := r.cust; name := r.cname; phone := r.cphone;
    body := b; parts := sms_parts(b); already := was;
    return next;
  end loop;
end $$;

-- رسالة جماعية أو تذكير لقائمة زبائن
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

-- الإعدادات (المدير). تغيير الأسعار بيسجّل بالسجل التاريخي.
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

-- تعديل موظف (المدير)
create or replace function public.update_staff(p_user uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  cid := require_perm('admin');
  if not exists (select 1 from profiles where id = p_user and company_id = cid and role = 'staff') then
    perform fail('الموظف غير موجود', 'not_found');
  end if;
  update profiles set
    full_name   = coalesce(p ->> 'full_name', full_name),
    permissions = coalesce(p -> 'permissions', permissions),
    active      = coalesce((p ->> 'active')::boolean, active)
  where id = p_user;
  return jsonb_build_object('status', 'ok');
end $$;

create or replace function public.mark_notifications_read(p_ids uuid[] default null) returns void
language plpgsql security definer set search_path = public as $$
declare cid uuid := my_company();
begin
  if not is_company_admin(cid) then return; end if;
  update notifications set read_at = now()
  where company_id = cid and read_at is null and (p_ids is null or id = any(p_ids));
end $$;

-- حالة ربط الرسائل للمدير (بدون كشف المفتاح)
create or replace function public.sms_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'connected', coalesce(s.sms_api_key, '') <> '',
    'sender', s.sms_sender)
  from (select my_company() as cid) x left join company_secrets s on s.company_id = x.cid
$$;

-- انتهاء مهلة السداد: إشعار للمدير (بتنادى من المتصفح وكل ساعة من pg_cron إذا متوفر)
create or replace function public.check_overdue() returns int
language plpgsql security definer set search_path = public as $$
declare r record; total int := 0;
begin
  for r in
    select m.company_id, array_agg(m.id) as ids, count(*) as n, string_agg(c.name, '، ' order by c.name) as names
    from messages m
    join customers c on c.id = m.customer_id
    join company_settings s on s.company_id = m.company_id
    where m.kind = 'reading' and m.sent_at is not null and not m.overdue_notified
      and m.sent_at < now() - make_interval(hours => s.grace_hours)
      and (auth.uid() is null or m.company_id = my_company())
    group by m.company_id
  loop
    update messages set overdue_notified = true where id = any(r.ids);
    perform notify(r.company_id, 'overdue', format('انتهت مهلة السداد: %s مشترك', (
        select count(*) from messages m join customers c on c.id = m.customer_id
        where m.id = any(r.ids) and customer_balance(c.id) > 0)),
      left(r.names, 300), jsonb_build_object('message_ids', r.ids));
    total := total + r.n;
  end loop;
  return total;
end $$;

-- إحصائيات لوحة المدير
create or replace function public.dashboard_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare cid uuid := my_company(); cy cycles; res jsonb; next_open timestamptz;
begin
  if not has_perm('readings') and not is_company_admin(cid) then return null; end if;
  select * into cy from cycles where company_id = cid order by number desc limit 1;
  with bal as (select customer_id, sum(amount) b from ledger where company_id = cid group by customer_id)
  select jsonb_build_object(
    'cycle', case when cy.id is null then null else to_jsonb(cy) end,
    'customers_total', (select count(*) from customers where company_id = cid and status <> 'archived'),
    'readings_done', (select count(*) from readings where cycle_id = cy.id),
    'messages_sent', (select count(*) from messages where cycle_id = cy.id and kind = 'reading' and status in ('sent','delivered')),
    'messages_failed', (select count(*) from messages where cycle_id = cy.id and kind = 'reading' and status = 'failed'),
    'due_cycle', (select coalesce(sum(final_amount), 0) from readings where cycle_id = cy.id),
    'collected_cycle', (select coalesce(sum(amount), 0) from payments where company_id = cid and not reversed and created_at >= coalesce(cy.opened_at, now())),
    'total_debt', (select coalesce(sum(b), 0) from bal where b > 0),
    'debtors', (select count(*) from bal where b > 0),
    'disconnected', (select count(*) from customers where company_id = cid and status = 'disconnected'),
    'methods', (select coalesce(jsonb_object_agg(method, total), '{}') from (
                  select method, sum(amount) total from payments
                  where company_id = cid and not reversed and created_at >= coalesce(cy.opened_at, now() - interval '7 days')
                  group by method) m),
    'history', (select coalesce(jsonb_agg(h order by h.number), '[]') from (
                  select c.number, c.scheduled_date,
                    (select coalesce(sum(final_amount), 0) from readings where cycle_id = c.id) invoiced,
                    (select coalesce(sum(amount), 0) from payments p where p.company_id = cid and not p.reversed
                       and p.created_at >= c.opened_at
                       and p.created_at < coalesce((select min(c2.opened_at) from cycles c2 where c2.company_id = cid and c2.number > c.number), 'infinity')) collected
                  from cycles c where c.company_id = cid order by c.number desc limit 8) h)
  ) into res;
  return res;
end $$;

-- لوحة المطوّر: الشركات مع الاستخدام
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

-- مفتاح tweetsms: كتابة فقط. ما في أي دالة بترجعه.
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

-- فترة الدورة: من فتحها لحد فتح الدورة اللي بعدها (أو هلأ)
create or replace function public.cycle_period(p_cycle uuid)
returns table(period_start timestamptz, period_end timestamptz)
language sql stable security definer set search_path = public as $$
  select c.opened_at,
         coalesce((select min(c2.opened_at) from cycles c2 where c2.company_id = c.company_id and c2.number > c.number), 'infinity')
  from cycles c where c.id = p_cycle
$$;

-- مطابقة الصندوق: الكاش المتوقع بينحسب على السيرفر من الدفعات النقدية بالدورة
create or replace function public.close_cashbox(p_cycle uuid, p_actual_cash numeric, p_note text default '')
returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; ps timestamptz; pe timestamptz; expected numeric; rec cash_closings;
begin
  cid := require_perm('admin');
  if not exists (select 1 from cycles where id = p_cycle and company_id = cid) then perform fail('الدورة غير موجودة', 'not_found'); end if;
  if p_actual_cash is null or p_actual_cash < 0 then perform fail('المبلغ غير صحيح', 'invalid'); end if;
  select period_start, period_end into ps, pe from cycle_period(p_cycle);
  select coalesce(sum(amount), 0) into expected from payments
    where company_id = cid and method = 'cash' and not reversed and created_at >= ps and created_at < pe;
  insert into cash_closings(company_id, cycle_id, expected_cash, actual_cash, difference, note, closed_by)
  values (cid, p_cycle, expected, round(p_actual_cash, 2), round(p_actual_cash, 2) - expected, coalesce(p_note, ''), auth.uid())
  on conflict (cycle_id) do update set expected_cash = excluded.expected_cash, actual_cash = excluded.actual_cash,
    difference = excluded.difference, note = excluded.note, closed_by = excluded.closed_by, created_at = now()
  returning * into rec;
  return jsonb_build_object('status', 'ok', 'closing', to_jsonb(rec));
end $$;

-- شعار الشركة: مدير الشركة لشركته، أو مطوّر المنصة لأي شركة. null = حذف الشعار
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

-- ------------------------------------------------------------
-- 7) RLS
-- ------------------------------------------------------------

alter table public.companies           enable row level security;
alter table public.company_secrets     enable row level security;
alter table public.profiles            enable row level security;
alter table public.company_settings    enable row level security;
alter table public.price_history       enable row level security;
alter table public.customers           enable row level security;
alter table public.cycles              enable row level security;
alter table public.readings            enable row level security;
alter table public.reading_edits       enable row level security;
alter table public.meter_changes       enable row level security;
alter table public.ledger              enable row level security;
alter table public.payments            enable row level security;
alter table public.messages            enable row level security;
alter table public.price_tiers         enable row level security;
alter table public.disconnections      enable row level security;
alter table public.audit_log           enable row level security;
alter table public.notifications       enable row level security;
alter table public.expenses            enable row level security;
alter table public.main_meter_readings enable row level security;
alter table public.cash_closings       enable row level security;

-- company_secrets: بدون أي policy = ممنوع على الكل (إلا service role)

drop policy if exists companies_select on public.companies;
create policy companies_select on public.companies for select to authenticated
  using (is_platform_admin() or is_member(id));

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or is_platform_admin() or is_company_admin(company_id));

drop policy if exists settings_select on public.company_settings;
create policy settings_select on public.company_settings for select to authenticated
  using (is_member(company_id) or is_platform_admin());

-- جداول بيانات الشركة: قراءة لأعضاء الشركة، والكتابة عبر الدوال فقط
do $$
declare t text;
begin
  foreach t in array array['price_history','customers','cycles','readings','reading_edits','meter_changes','ledger','payments','disconnections','price_tiers'] loop
    execute format('drop policy if exists member_select on public.%I', t);
    execute format('create policy member_select on public.%I for select to authenticated using (is_member(company_id))', t);
  end loop;
end $$;

drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages for select to authenticated
  using (is_member(company_id));

drop policy if exists notifications_select on public.notifications;
create policy notifications_select on public.notifications for select to authenticated
  using (is_company_admin(company_id));

drop policy if exists audit_select on public.audit_log;
create policy audit_select on public.audit_log for select to authenticated
  using (is_company_admin(company_id) or is_platform_admin());

-- الميزات المخفية: المدير بيكتب مباشرة
drop policy if exists expenses_all on public.expenses;
create policy expenses_all on public.expenses for all to authenticated
  using (is_company_admin(company_id))
  with check (is_company_admin(company_id) and company_writable(company_id));

drop policy if exists main_meter_all on public.main_meter_readings;
create policy main_meter_all on public.main_meter_readings for all to authenticated
  using (is_company_admin(company_id))
  with check (is_company_admin(company_id) and company_writable(company_id));

drop policy if exists cash_closings_select on public.cash_closings;
create policy cash_closings_select on public.cash_closings for select to authenticated
  using (is_company_admin(company_id));

-- ------------------------------------------------------------
-- 8) GRANT صريح (مشاريع Supabase الجديدة ما بتعطيه تلقائياً)
-- ------------------------------------------------------------

grant usage on schema public to anon, authenticated, service_role;
revoke all on all tables in schema public from anon;
revoke all on all functions in schema public from public, anon;

grant select on public.cash_closings to authenticated;
grant select on public.price_tiers to authenticated;
grant select on public.companies, public.profiles, public.company_settings, public.price_history,
  public.customers, public.cycles, public.readings, public.reading_edits, public.meter_changes, public.ledger, public.payments,
  public.messages, public.disconnections, public.audit_log, public.notifications, public.customer_overview
  to authenticated;
grant select, insert, update, delete on public.expenses, public.main_meter_readings to authenticated;
revoke all on public.company_secrets from authenticated, anon, public;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to authenticated, service_role;

-- دوال داخلية ما إلها داعي تنادى من المتصفح
revoke execute on function public.audit_row(), public.ledger_immutable(), public.enforce_customer_limit(),
  public.enforce_staff_limit(), public.company_defaults() from authenticated;
-- الحذف النهائي للشركة: من دالة admin-users (service role) بس
revoke execute on function public.purge_company(uuid, text) from authenticated;
-- دوال مساعدة بصلاحية كاملة وبدون فحص للشركة: من جوا الدوال بس (تحديث 012)
revoke execute on function
  public.notify(uuid, text, text, text, jsonb, text),
  public.customer_balance(uuid),
  public.price_at(uuid, timestamptz),
  public.render_reading_message(uuid),
  public.previous_reading(uuid, uuid),
  public.meter_baseline(uuid),
  public.reading_locked(uuid, uuid),
  public.cycle_period(uuid)
from public, anon, authenticated;

-- ------------------------------------------------------------
-- 9) Realtime للإشعارات + فحص المهلة كل ساعة
-- ------------------------------------------------------------

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                     and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

do $$ begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'addad-check-overdue';
  perform cron.schedule('addad-check-overdue', '7 * * * *', 'select public.check_overdue()');
exception when others then
  raise notice 'pg_cron غير متاح، فحص المهلة رح يصير من المتصفح: %', sqlerrm;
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
      'settings', (select to_jsonb(s) || jsonb_build_object('price_tiers', price_tiers_json(cid)) from company_settings s where s.company_id = cid),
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
  if not is_platform_admin() then perform fail('هذه العملية متاحة لمطوّر المنصة فقط', 'forbidden'); end if;
  delete from client_errors;
end $$;

revoke execute on function public.log_client_errors(jsonb), public.clear_client_errors() from public, anon;
grant execute on function public.log_client_errors(jsonb), public.clear_client_errors() to authenticated;

-- تحديث 016: تقييم التطبيق (3/12).
-- بيطلع للمدير بعد إرسال رسائل كل دورة، مرة وحدة بالدورة، وبيقدر يقيّم أو يأجّل.
-- التقييمات بتوصل لمطوّر المنصة بس (لوحة الشركات)، والنشر للتسويق بموافقة صاحب التقييم.
-- آمن لإعادة التشغيل، ونفسه موجود بآخر schema.sql.

create table if not exists public.app_ratings (
  id          bigserial primary key,
  company_id  uuid not null references public.companies(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  cycle_id    uuid references public.cycles(id) on delete set null,
  stars       int  not null check (stars between 1 and 5),
  comment     text,
  consent     boolean not null default false,
  created_at  timestamptz not null default now()
);
create unique index if not exists app_ratings_user_cycle on public.app_ratings(user_id, cycle_id);
create index if not exists app_ratings_created_idx on public.app_ratings(created_at desc);

alter table public.app_ratings enable row level security;
drop policy if exists app_ratings_select on public.app_ratings;
create policy app_ratings_select on public.app_ratings for select to authenticated using (is_platform_admin());
grant select on public.app_ratings to authenticated;
grant all on public.app_ratings to service_role;
grant usage, select on sequence public.app_ratings_id_seq to service_role;

-- حفظ التقييم: تقييم واحد لكل مستخدم بكل دورة (بيتعدّل إذا رجع قيّم بنفس الدورة)
create or replace function public.submit_rating(p_cycle uuid, p_stars int, p_comment text default null, p_consent boolean default false)
returns void
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  select company_id into cid from profiles where id = auth.uid() and active;
  if cid is null then perform fail('غير مسموح', 'forbidden'); end if;
  if p_stars is null or p_stars < 1 or p_stars > 5 then perform fail('يُرجى اختيار تقييم من 1 إلى 5', 'bad_stars'); end if;
  if p_cycle is not null and not exists (select 1 from cycles where id = p_cycle and company_id = cid) then
    perform fail('الدورة غير موجودة', 'not_found');
  end if;
  insert into app_ratings(company_id, user_id, cycle_id, stars, comment, consent)
  values (cid, auth.uid(), p_cycle, p_stars, nullif(left(trim(coalesce(p_comment, '')), 1000), ''), coalesce(p_consent, false))
  on conflict (user_id, cycle_id) do update
    set stars = excluded.stars, comment = excluded.comment, consent = excluded.consent, created_at = now();
end $$;

-- لوحة المطوّر: التقييمات مع اسم الشخص والشركة
create or replace function public.platform_ratings()
returns table(id bigint, company text, person text, username text, cycle_no int, stars int, comment text, consent boolean, created_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then perform fail('هذه العملية متاحة لمطوّر المنصة فقط', 'forbidden'); end if;
  return query
    select r.id, c.name, coalesce(nullif(p.full_name, ''), p.username), p.username, cy.number, r.stars, r.comment, r.consent, r.created_at
    from app_ratings r
    join companies c on c.id = r.company_id
    join profiles p on p.id = r.user_id
    left join cycles cy on cy.id = r.cycle_id
    order by r.created_at desc
    limit 500;
end $$;

revoke execute on function public.submit_rating(uuid, int, text, boolean), public.platform_ratings() from public, anon;
grant execute on function public.submit_rating(uuid, int, text, boolean), public.platform_ratings() to authenticated;
