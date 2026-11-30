# أدوات التجربة المحلية (مش جزء من الموقع)

بيئة Claude ما بتوصل لـ supabase.co، فبنجرّب على نسخة مقلّدة:
Postgres محلي + PostgREST حقيقي + Edge Functions الحقيقية عبر Deno + بوابة Node بتقلّد `/auth/v1`.

## التشغيل
1. Postgres 16 على المنفذ 54329 (socket بـ /tmp):
   ```bash
   mkdir -p /var/tmp/addadpg && chown postgres /var/tmp/addadpg
   su postgres -c "/usr/lib/postgresql/16/bin/initdb -D /var/tmp/addadpg/data -A trust -U postgres"
   su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /var/tmp/addadpg/data -o '-p 54329 -k /tmp' -l /var/tmp/addadpg/log start"
   ```
2. القاعدة:
   ```bash
   psql -h /tmp -p 54329 -U postgres -f dev/mock/supabase_bootstrap.sql
   psql -h /tmp -p 54329 -U postgres -f supabase/schema.sql
   psql -h /tmp -p 54329 -U postgres -f dev/tests/db_test.sql      # اختبار المحاسب والصلاحيات (بيرجع كل شي)
   psql -h /tmp -p 54329 -U postgres -f dev/tests/push_test.sql    # اختبار إشعارات الجوال (pg_net مقلّد)
   psql -h /tmp -p 54329 -U postgres -f dev/tests/bootstrap_test.sql  # اختبار app_bootstrap (عزل الشركات)
   sed "s/'CHANGE-ME-123'/'devpass123'/" supabase/first_admin.sql | psql -h /tmp -p 54329 -U postgres
   ```
3. PostgREST v12 (ملف تنفيذي من GitHub releases) ثم:
   ```bash
   cd dev && npm i
   POSTGREST_BIN=/path/to/postgrest ./start-mock.sh
   ```
   - API: http://localhost:54321 ، الموقع: http://localhost:8080 (مع رؤوس `_headers` و CSP الحقيقية)
   - الرسائل بوضع تجربة (`SMS_DRY_RUN=1`): الأرقام اللي بتنتهي بـ 0000 بتفشل عمداً.
4. التجربة بالمتصفح:
   ```bash
   CHROMIUM=/opt/pw-browsers/chromium-1194/chrome-linux/chrome node e2e.mjs   # سيناريو كامل، الصور بـ dev/out
   CHROMIUM=... node shots.mjs ahmad ahmad1234 mobile /customers /round      # صور شاشات معيّنة
   CHROMIUM=... node push-e2e.mjs   # إشعارات الجوال: تفعيل، تجربة، دفعة حقيقية، فك التشفير، عرض الـ SW
   CHROMIUM=... node perf.mjs       # قياس السرعة (شغّل الـ mock مع MOCK_LATENCY_MS=300)
   CHROMIUM=... node offline-e2e.mjs  # بدون نت: جلسة منتهية، كشف زبون، ومزامنة جهازين بالـ QR/SMS
   CHROMIUM=... node errors-e2e.mjs   # سجل أخطاء الأجهزة: خطأ بدون نت ← لوحة المطوّر
   ```
   e2e.mjs بيفترض شركة فيها مدير `ahmad / ahmad1234` (أنشئها من لوحة المطوّر أو عبر admin-users).

## كل الاختبارات بأمر واحد (نفس اللي بيشتغل على GitHub)
```bash
# على قاعدة فاضية (Postgres على المنفذ 54329)
PGHOST=localhost PGPORT=54329 POSTGREST_BIN=/path/to/postgrest dev/ci.sh
```
بيفحص: sw.js/index.html محدّثين، schema.sql مرتين، اختبارات SQL الأربعة، والسيناريوهات الأربعة بالمتصفح.

## ملاحظات
- Realtime مش مقلّد (أخطاء WebSocket بالكونسول طبيعية هون).
- Web Push: pg_net مقلّد (طابور `net._mock_queue` بتبعته البوابة)، وخدمة Push مقلّدة على المنفذ 54327 (`/__log`).
  المتصفح الـ headless ما عنده FCM، فـ push-e2e.mjs بيستبدل `pushManager.subscribe` باشتراك على `https://push.mock`.
- `make-icons.mjs` بيولّد أيقونات PNG من `icons/mark.svg` (الرمز الكامل) و`icons/favicon.svg` (المبسّط).
- `subset-fonts.py` بيقلّص الخطوط بـ `fonts/` من ملفات google/fonts الأصلية (fontTools + brotli).
- `size-check.mjs` (بـ ci.sh): مجموع ملفات SHELL ما بيتجاوز خط الأساس + 60KB.
- `perf.mjs` بيبطّئ المعالج ×4 افتراضياً (`CPU=1` لإلغائه).
