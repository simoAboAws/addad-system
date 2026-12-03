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
