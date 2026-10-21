#!/usr/bin/env bash
# نسخة احتياطية مشفّرة لقاعدة البيانات (بيشغّلها backup.yml كل ليلة، وبتقدر تشغّلها محلياً).
#   DB_URL=postgresql://...  BACKUP_PASSPHRASE=...  .github/scripts/backup.sh <مجلد الناتج>
# الناتج: addad-backup-<التاريخ>.tar.gz.enc فيه:
#   public.sql      كل جداول التطبيق (هيكل + بيانات)
#   auth_users.sql  حسابات الدخول (auth.users + auth.identities) بيانات بس
#   summary.txt     أعداد الصفوف للتأكد إنه النسخة كاملة
# PG_IMAGE (افتراضي postgres:17): pg_dump لازم يكون نفس نسخة السيرفر أو أحدث، فبنشغّله من Docker.
#   PG_IMAGE=local  ← استخدم pg_dump المثبّت على الجهاز.
set -euo pipefail
OUT="${1:-backup-out}"
: "${DB_URL:?ناقص DB_URL}"
: "${BACKUP_PASSPHRASE:?ناقص BACKUP_PASSPHRASE}"
[ "${#BACKUP_PASSPHRASE}" -ge 16 ] || { echo "❌ BACKUP_PASSPHRASE لازم 16 خانة على الأقل"; exit 1; }
PG_IMAGE="${PG_IMAGE:-postgres:17}"
STAMP="$(date -u +%Y-%m-%d_%H%M)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$OUT"

run() { # run <pg_dump|psql> args... (الملفات بتنكتب جوا $WORK)
  if [ "$PG_IMAGE" = "local" ]; then (cd "$WORK" && "$@")
  else docker run --rm --network host -e PGCONNECT_TIMEOUT=30 -v "$WORK:/w" -w /w "$PG_IMAGE" "$@"; fi
}

echo "⏳ تصدير جداول التطبيق..."
run pg_dump "$DB_URL" --schema=public --no-owner --no-privileges -f public.sql
echo "⏳ تصدير حسابات الدخول..."
run pg_dump "$DB_URL" --data-only --table=auth.users --table=auth.identities --no-owner --no-privileges -f auth_users.sql
echo "⏳ ملخص الأعداد..."
run psql "$DB_URL" -X -A -t -v ON_ERROR_STOP=1 -o summary.txt -c "
  select 'وقت النسخة: ' || now() union all
  select format('%s: %s', t, n) from (
    select 'الشركات' t, (select count(*) from public.companies) n union all
    select 'المستخدمين', (select count(*) from public.profiles) union all
    select 'الزبائن', (select count(*) from public.customers) union all
    select 'الدورات', (select count(*) from public.cycles) union all
    select 'القراءات', (select count(*) from public.readings) union all
    select 'الدفعات', (select count(*) from public.payments) union all
    select 'قيود الدفتر', (select count(*) from public.ledger) union all
    select 'حسابات الدخول', (select count(*) from auth.users)) x"

# الاسترجاع بيكون على مشروع فيه schema اسمه public أصلاً
sed -i 's/^CREATE SCHEMA public;$/CREATE SCHEMA IF NOT EXISTS public;/' "$WORK/public.sql"

# فحص: النسخة لازم تكون فيها الجداول الأساسية
for t in companies customers readings ledger payments; do
  grep -q "CREATE TABLE public.$t " "$WORK/public.sql" || { echo "❌ الجدول $t مش موجود بالنسخة"; exit 1; }
done
cat "$WORK/summary.txt"

FILE="$OUT/addad-backup-$STAMP.tar.gz.enc"
tar -czf - -C "$WORK" public.sql auth_users.sql summary.txt \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "$FILE"
echo "✅ $FILE ($(du -h "$FILE" | cut -f1))"
