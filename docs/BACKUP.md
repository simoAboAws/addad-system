# النسخ الاحتياطي والاسترجاع

## كيف بيشتغل
- كل ليلة (2:43 الفجر تقريباً بتوقيت فلسطين) الـ workflow `Nightly backup` بياخد نسخة من قاعدة البيانات، بيشفّرها، وبيحفظها بـ **GitHub ← Actions ← Nightly backup ← (آخر تشغيل) ← Artifacts** لمدة **30 يوم**.
- بتقدر تشغّله يدوياً بأي وقت: Actions ← Nightly backup ← **Run workflow**.
- إذا فشل، GitHub بيبعتلك إيميل.
- محتوى النسخة (بعد فك التشفير):
  - `public.sql`: كل جداول التطبيق (هيكل + بيانات): الشركات، الزبائن، القراءات، الدفتر، الدفعات، الرسائل...
  - `auth_users.sql`: حسابات الدخول.
  - `summary.txt`: أعداد الصفوف ووقت النسخة.

## التجهيز (مرة وحدة)
1. **Supabase ← Project Settings ← Database:** إذا ما بتعرف كلمة مرور القاعدة، اكبس **Reset database password** ← **Generate a password** (أحرف وأرقام بس، بدون رموز) واحفظها. استنّى دقيقتين قبل ما تجرّب.
2. **Supabase ← زر Connect (فوق) ← Session pooler:** انسخ الرابط، وبدّل `[YOUR-PASSWORD]` بكلمة المرور.
   - لازم **Session pooler** بالزبط (مش Direct connection): أجهزة GitHub ما بتدعم IPv6.
3. **GitHub ← المستودع ← Settings ← Secrets and variables ← Actions ← New repository secret:**
   - `SUPABASE_DB_URL` = الرابط من الخطوة 2.
   - `BACKUP_PASSPHRASE` = كلمة سر طويلة (16 خانة أو أكثر) من اختيارك.
4. ⚠️ **احفظ `BACKUP_PASSPHRASE` بمكان آمن برّا GitHub** (دفتر، مدير كلمات مرور). بدونها **ولا نسخة بتنفتح**.
5. Actions ← Nightly backup ← **Run workflow** للتجربة، ولازم يطلع ✅.

## أخطاء صارت وحلّها
- `BACKUP_PASSPHRASE لازم 16 خانة على الأقل` ← كلمة سر القفل قصيرة: حدّث السر بكلمة أطول.
- `password authentication failed for user "postgres"` ← كلمة مرور القاعدة بالرابط غلط (أو القوسين `[ ]` لسا موجودين): اعمل كلمة مرور جديدة من Generate وحدّث `SUPABASE_DB_URL`.

## ✅ الحالة
- انجهّزت ونجحت أول نسخة حقيقية بـ 22/10/2026 (حوالي 137 KB).

## الاسترجاع (وقت الطوارئ)
> الأفضل تعملها مع Claude. هاي الخطوات للمرجع.

1. نزّل الملف `addad-backup-....tar.gz.enc` من Artifacts وفك ضغط الـ zip.
2. فك التشفير (على كمبيوتر فيه openssl):
   ```bash
   openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in addad-backup-XXXX.tar.gz.enc | tar -xz
   ```
   بيطلب كلمة السر (`BACKUP_PASSPHRASE`).
3. شوف `summary.txt` وتأكد إنه الأعداد منطقية.
4. على مشروع Supabase **جديد وفاضي** (رابط Session pooler تبعه):
   ```bash
   psql "<رابط المشروع الجديد>" -v ON_ERROR_STOP=1 -f auth_users.sql
   psql "<رابط المشروع الجديد>" -v ON_ERROR_STOP=1 -f public.sql
   ```
   (حسابات الدخول أول، لأن جدول الحسابات بالتطبيق مربوط فيها.)
5. Edge Functions: انشر `admin-users` و`send-sms` و`push-notify` من جديد، وحدّث `js/config.js` و`_headers` برابط ومفتاح المشروع الجديد.

## تجربة محلية
```bash
DB_URL="postgresql://postgres@localhost:54329/postgres" BACKUP_PASSPHRASE="test-passphrase-123456" PG_IMAGE=local .github/scripts/backup.sh out
```
انجرّبت: نسخة ← فك تشفير ← استرجاع على قاعدة فاضية ← نفس الأعداد بالزبط.
