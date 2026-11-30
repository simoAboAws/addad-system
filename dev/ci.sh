#!/usr/bin/env bash
# كل الاختبارات ورا بعض (بيشغّلها ci.yml مع كل push، وبتقدر تشغّلها محلياً على قاعدة فاضية).
#   PGHOST=localhost PGPORT=54329 POSTGREST_BIN=... dev/ci.sh
# المتطلبات: Postgres فاضي، PostgREST، و npm ci بـ dev/ (فيه deno و playwright).
set -euo pipefail
cd "$(dirname "$0")/.."
: "${PGHOST:=localhost}" "${PGPORT:=54329}"
export PGHOST PGPORT
P="psql -U postgres -v ON_ERROR_STOP=1 -q"
step() { echo; echo "━━━ $* ━━━"; }

step "1) ملفات الموقع محدّثة (sw.js / index.html)"
node dev/sw-manifest.mjs >/dev/null
git diff --exit-code -- sw.js index.html >/dev/null || { git diff --stat -- sw.js index.html; echo "❌ نسيت تشغيل: node dev/sw-manifest.mjs"; exit 1; }
for f in $(git ls-files 'js/*.js' 'js/**/*.js' sw.js dev/*.mjs); do node --check "$f" 2>/dev/null || node --check --input-type=module < "$f"; done
# رمز واحد لكل قرار: ما في لون مكتوب مباشرة برّا css/tokens.css (app.css القديم مستثنى لحد ما ينحذف)
if grep -nE "#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(" $(ls css/*.css | grep -vE "css/(tokens|fonts|app)\.css"); then echo "❌ لون مكتوب مباشرة برّا tokens.css"; exit 1; fi
node dev/size-check.mjs
echo "✅"

step "2) قاعدة البيانات: schema.sql مرتين (آمن لإعادة التشغيل) + الاختبارات"
$P -f dev/mock/supabase_bootstrap.sql >/dev/null 2>&1
$P -f supabase/schema.sql >/dev/null 2>&1 || $P -f supabase/schema.sql
$P -f supabase/schema.sql >/dev/null 2>&1 || $P -f supabase/schema.sql
for t in db_test push_test bootstrap_test errors_test grants_test; do $P -f "dev/tests/$t.sql" | grep PASSED; done
node dev/tests/format_test.mjs
sed "s/'CHANGE-ME-123'/'devpass123'/" supabase/first_admin.sql | $P >/dev/null 2>&1

step "3) تشغيل Supabase المقلّد"
# منفصل تماماً عن مخرجات السكربت (وإلا السكربت ما بيخلص)، وبيتسكّر بالآخر
(cd dev && PG_URI="postgres://postgres@$PGHOST:$PGPORT/postgres" exec ./start-mock.sh) > /tmp/addad-mock.log 2>&1 < /dev/null &
MOCK_PID=$!
# set +e: التنظيف ما بيغيّر نتيجة الاختبارات (pkill بيرجع 1 إذا ما لقى إشي)
trap 'set +e; kill $MOCK_PID 2>/dev/null; pkill -f "deno_wrapper[.]ts" 2>/dev/null; pkill -x postgrest 2>/dev/null' EXIT
for i in $(seq 1 60); do
  curl -sf -o /dev/null "http://localhost:54321/rest/v1/" -H "apikey: sb_publishable_mock" && curl -sf -o /dev/null http://localhost:8080/ && break
  sleep 1
done
sleep 3 # الـ Edge Functions (Deno)
for i in $(seq 1 30); do curl -s -o /dev/null -X OPTIONS http://localhost:54321/functions/v1/admin-users && break; sleep 1; done
TOK=$(curl -sf -X POST "http://localhost:54321/auth/v1/token?grant_type=password" -H "apikey: sb_publishable_mock" -H "content-type: application/json" \
  -d '{"email":"admin@addad.local","password":"devpass123"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).access_token')
curl -sf -X POST http://localhost:54321/functions/v1/admin-users -H "apikey: sb_publishable_mock" -H "authorization: Bearer $TOK" -H "content-type: application/json" \
  -d '{"action":"create_company","company":{"name":"أحمد عاشور للكهرباء","max_customers":150},"admin":{"username":"ahmad","password":"ahmad1234","full_name":"أحمد عاشور"},"sms":{"api_key":"TESTKEY","sender":"AshourPower"}}' >/dev/null
echo "✅"

step "4) المتصفح: السيناريو الكامل"
(cd dev && node e2e.mjs | tail -3)
step "5) المتصفح: إشعارات الجوال"
(cd dev && node push-e2e.mjs | tail -1)
step "6) المتصفح: العمل بدون نت ومزامنة جهازين"
(cd dev && node offline-e2e.mjs | tail -1)
step "7) المتصفح: سجل أخطاء الأجهزة"
(cd dev && node errors-e2e.mjs | tail -1)
step "8) المتصفح: استيراد المشتركين من Excel"
(cd dev && node import-e2e.mjs | tail -1)
step "9) المتصفح: فئات الأسعار ورقم الدورة والحذف النهائي"
(cd dev && node stage8-e2e.mjs | tail -1)
step "10) المتصفح: الطبلونات ومنع تكرار القراءة وإعادة ضبط البيانات"
(cd dev && node stage12-e2e.mjs | tail -1)
step "11) المتصفح: الجولة الافتتاحية وقراءة البداية والدين السابق"
(cd dev && node stage13-e2e.mjs | tail -1)

step "12) المتصفح: إصلاحات فحص 28/11 (زر الحفظ، مبلغ الدفعة، الدوال الداخلية، الملفات المكشوفة)"
(cd dev && node stage14-e2e.mjs | tail -20)

step "13) المتصفح: سهولة الاستخدام والدقة (مستحقات، بحث، استيراد، قراءة متأخرة، وقت القبض، جوال)"
(cd dev && node stage15-e2e.mjs | tail -30)

echo; echo "✅✅ كل الاختبارات نجحت"
