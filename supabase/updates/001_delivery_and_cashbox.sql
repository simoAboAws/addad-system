-- ============================================================
--  تحديث 001: تقارير التسليم + صندوق الدورة
--  آمن لو انشغّل أكثر من مرة. (نفس الموجود بـ schema.sql)
-- ============================================================

-- 1) تقارير التسليم
alter table public.messages add column if not exists dlr_status text;
alter table public.messages add column if not exists dlr_at timestamptz;

-- 2) جدول مطابقة الصندوق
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
alter table public.cash_closings enable row level security;
drop policy if exists cash_closings_select on public.cash_closings;
create policy cash_closings_select on public.cash_closings for select to authenticated
  using (is_company_admin(company_id));
grant select on public.cash_closings to authenticated;
grant all on public.cash_closings to service_role;
drop trigger if exists trg_audit on public.cash_closings;
create trigger trg_audit after insert or update or delete on public.cash_closings
  for each row execute function public.audit_row();

-- 3) الدوال
create or replace function public.cycle_period(p_cycle uuid)
returns table(period_start timestamptz, period_end timestamptz)
language sql stable security definer set search_path = public as $$
  select c.opened_at,
         coalesce((select min(c2.opened_at) from cycles c2 where c2.company_id = c.company_id and c2.number > c.number), 'infinity')
  from cycles c where c.id = p_cycle
$$;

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

revoke execute on function public.cycle_period(uuid), public.close_cashbox(uuid, numeric, text) from public, anon;
grant execute on function public.cycle_period(uuid), public.close_cashbox(uuid, numeric, text) to authenticated, service_role;

select 'تم التحديث ✅' as result;
