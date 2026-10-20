-- ============================================================
--  أول حساب: مطوّر المنصة. شغّله مرة وحدة بعد schema.sql
--  غيّر اسم المستخدم وكلمة المرور تحت قبل التشغيل.
-- ============================================================
do $$
declare
  v_username text := 'admin';            -- ← اسم المستخدم (إنجليزي صغير)
  v_password text := 'CHANGE-ME-123';    -- ← كلمة المرور
  v_name     text := 'مطوّر المنصة';
  v_email    text;
  v_id       uuid;
begin
  v_email := lower(v_username) || '@addad.local';
  select id into v_id from auth.users where email = v_email;
  if v_id is null then
    v_id := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
      extensions.crypt(v_password, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', jsonb_build_object('username', v_username),
      now(), now(), '', '', '', '');
    insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), v_id::text, v_id,
      jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true), 'email', now(), now(), now());
  else
    update auth.users set encrypted_password = extensions.crypt(v_password, extensions.gen_salt('bf')),
      email_confirmed_at = coalesce(email_confirmed_at, now()) where id = v_id;
  end if;
  insert into public.profiles (id, company_id, username, full_name, role, permissions, active)
  values (v_id, null, lower(v_username), v_name, 'platform_admin', '{}', true)
  on conflict (id) do update set role = 'platform_admin', active = true, company_id = null;
  raise notice 'تم: %', v_email;
end $$;
