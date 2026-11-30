// المرحلة 8: فئات الأسعار الاستثنائية، رقم الدورة الحالية، حذف المشترك نهائياً
// المرحلة 9: حذف الشركة نهائياً من لوحة المطوّر (مع نسخة احتياطية)
//   CHROMIUM=... node stage8-e2e.mjs   → صور بـ dev/out/stage8-*.png
import { chromium, devices } from "playwright";
import fs from "node:fs";
import { createRequire } from "node:module";
const XLSX = createRequire(import.meta.url)("../vendor/xlsx.full.min.js");

const SITE = process.env.SITE ?? "http://localhost:8080/";
const API = process.env.API ?? "http://localhost:54321";
const KEY = "sb_publishable_mock";
const OUT = new URL("./out/", import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });
const fails = [];
const check = (ok, msg) => { console.log(`${ok ? "✅" : "❌"} ${msg}`); if (!ok) fails.push(msg); };

async function token(user, pass) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: KEY, "content-type": "application/json" }, body: JSON.stringify({ email: `${user}@addad.local`, password: pass }) });
  return (await r.json()).access_token;
}
async function call(path, tok, body, method = "POST") {
  const r = await fetch(`${API}${path}`, { method, headers: { apikey: KEY, authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, data: t ? JSON.parse(t) : null };
}

const stamp = Date.now().toString(36);
const boss = `sboss${stamp}`;
const dev = await token("admin", "devpass123");
check((await call("/functions/v1/admin-users", dev, { action: "create_company", company: { name: "تجربة المرحلة 8" }, admin: { username: boss, password: "boss12345", full_name: "مدير" } })).status === 200, "إنشاء الشركة");
const bossTok = await token(boss, "boss12345");
await call("/rest/v1/rpc/update_settings", bossTok, { p: { price_general: 1, price_special: 0.8 } });

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const errors = [];
const p = await (await browser.newContext({ ...devices["iPhone 13"], locale: "ar", serviceWorkers: "block" })).newPage();
p.on("pageerror", (e) => errors.push(e.message));
await p.goto(SITE);
await p.fill('input[name="username"]', boss);
await p.fill('input[name="password"]', "boss12345");
await p.click('button[type="submit"]');
await p.waitForSelector(".shell .page");

// ---------- فئة سعر جديدة ----------
await p.evaluate(() => { location.hash = "#/settings"; });
await p.click("text=إضافة فئة");
await p.waitForSelector(".modal.is-open");
await p.fill('.modal.is-open input[name="name"]', "مساجد");
await p.fill('.modal.is-open input[name="price"]', "0.5");
await p.click(".modal.is-open >> text=إضافة الفئة");
await p.waitForSelector(".tier-row");
check((await p.textContent(".tier-list")).includes("مساجد") && (await p.textContent(".tier-list")).includes("0.5 ₪ للكيلو"), "الفئة انضافت بالإعدادات");

// ---------- رقم الدورة: 5 ← أول دورة 6 ----------
await p.fill('input[name="cycle_number"]', "5");
await p.click("text=تحديث رقم الدورة");
await p.click('.modal.is-open .modal__foot button:has-text("تحديث")');
await p.waitForTimeout(800);
await p.screenshot({ path: `${OUT}stage8-1-settings.png`, fullPage: true });

// ---------- مشترك بالفئة ----------
await p.evaluate(() => { location.hash = "#/customers"; });
await p.click("text=مشترك جديد");
await p.waitForSelector(".modal.is-open");
await p.fill('.modal input[name="name"]', "مسجد الحي");
await p.fill('.modal input[name="initial_reading"]', "100");
const opts = await p.$$eval('.modal select[name="price_class"] option', (os) => os.map((o) => o.textContent));
check(opts.length === 3 && opts[2].includes("مساجد (0.5 ₪ للكيلو)"), `قائمة فئة السعر: عام، استثنائي، مساجد (${opts.join(" | ")})`);
await p.selectOption('.modal select[name="price_class"]', { label: opts[2] });
await p.click('.modal .toggle:has(input[name="charge_fee"])');
await p.click(".modal >> text=إضافة المشترك");
await p.waitForSelector(".modal", { state: "detached" });
await p.waitForTimeout(600);
const custId = p.url().split("/customer/")[1];
check(!!(await p.$(".detail .star-mark")), "النجمة ظاهرة للمشترك بالفئة");

// ---------- أول دورة رقمها 6، والقراءة بسعر الفئة ----------
await p.evaluate(() => { location.hash = "#/"; });
await p.click(".cycle-bar >> text=بدء الدورة");
await p.waitForSelector(".modal.is-open");
check((await p.textContent(".modal.is-open")).includes("بدء الدورة 6"), "زر بدء الدورة بيقول 6");
await p.click(".modal.is-open >> text=بدء الدورة 6");
await p.waitForSelector(".cycle-bar__title");
await p.waitForTimeout(400);
check((await p.textContent(".cycle-bar__title")).includes("الدورة 6"), "الدورة الأولى رقمها 6");
await p.evaluate((id) => { location.hash = `#/round/${id}`; }, custId);
await p.waitForSelector(".numpad");
for (const ch of "200") await p.click(`.numpad__key[aria-label="${ch}"]`);
const bill = await p.textContent(".round__bill");
check(bill.includes("× 0.5 ₪") && bill.includes("50 ₪"), "المعاينة: 100 كيلو × 0.5 = 50 ₪");
await p.click(".round__save");
await p.waitForTimeout(1500);
const r = (await call(`/rest/v1/readings?select=price,final_amount&customer_id=eq.${custId}`, bossTok, null, "GET")).data ?? [];
check(Number(r[0]?.price) === 0.5 && Number(r[0]?.final_amount) === 50, `السيرفر: الفاتورة بسعر الفئة (${JSON.stringify(r[0])})`);

// ---------- حذف نهائي ----------
await p.evaluate((id) => { location.hash = `#/customer/${id}`; }, custId);
await p.waitForSelector(".detail");
await p.click('.detail .tabs__btn:has-text("البيانات")');
await p.click('.detail .danger-zone button:has-text("حذف نهائي")');
await p.waitForSelector(".modal.is-open");
const del = '.modal.is-open .modal__foot .btn--danger';
check(await p.isDisabled(del), "زر الحذف معطّل قبل كتابة رقم الحساب");
const accNo = (await p.textContent(".modal.is-open .field__label .num")).trim();
await p.fill('.modal.is-open input[aria-label="رقم الحساب للتأكيد"]', `${accNo}9`);
check(await p.isDisabled(del), "رقم حساب غلط: الزر لسا معطّل");
await p.fill('.modal.is-open input[aria-label="رقم الحساب للتأكيد"]', accNo);
await p.screenshot({ path: `${OUT}stage8-2-delete.png` });
await p.click(del);
await p.waitForSelector(".modal", { state: "detached" });
await p.waitForTimeout(600);
const left = (await call(`/rest/v1/customers?select=id&id=eq.${custId}`, bossTok, null, "GET")).data ?? [];
const ledger = (await call(`/rest/v1/ledger?select=id&customer_id=eq.${custId}`, bossTok, null, "GET")).data ?? [];
check(left.length === 0 && ledger.length === 0, "السيرفر: المشترك ودفتره انحذفوا");
check(!(await p.textContent(".page")).includes("مسجد الحي"), "اختفى من القائمة");

// ---------- المرحلة 9: حذف الشركة من لوحة المطوّر ----------
const dctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ar", serviceWorkers: "block", acceptDownloads: true });
const d = await dctx.newPage();
d.on("pageerror", (e) => errors.push(e.message));
await d.goto(SITE);
await d.fill('input[name="username"]', "admin");
await d.fill('input[name="password"]', "devpass123");
await d.click('button[type="submit"]');
await d.waitForSelector(".company-card");
const card = d.locator(".company-card", { hasText: "تجربة المرحلة 8" });
await card.locator("text=حذف الشركة نهائياً").click();
await d.waitForSelector(".modal.is-open .msg-stats");
const purgeBtn = '.modal.is-open .modal__foot .btn--danger';
check(await d.isDisabled(purgeBtn), "زر حذف الشركة معطّل قبل كتابة الاسم");
await d.fill('.modal.is-open input[aria-label="اسم الشركة للتأكيد"]', "تجربة المرحلة 8");
await d.screenshot({ path: `${OUT}stage9-1-delete-company.png` });
const [dl] = await Promise.all([d.waitForEvent("download", { timeout: 20000 }).catch(() => null), d.click(purgeBtn)]);
// (متصفح الفحص بيسمّي الملفات العربية «download»؛ المتصفحات الحقيقية بتحافظ على الاسم، فبنفحص المحتوى)
let sheets = [];
if (dl) { const fp = `${OUT}stage9-backup.xlsx`; await dl.saveAs(fp); sheets = XLSX.read(fs.readFileSync(fp), { type: "buffer" }).SheetNames; }
check(sheets.includes("المشتركون") && sheets.includes("الدفتر") && sheets.includes("القراءات"), `نسخة احتياطية انتنزلت قبل الحذف وفيها كل الجداول (${sheets.length} ورقة)`);
await d.waitForSelector(".modal", { state: "detached", timeout: 20000 });
await d.waitForTimeout(800);
check(!(await d.textContent(".company-list")).includes("تجربة المرحلة 8"), "الشركة اختفت من اللوحة");
check(!(await token(boss, "boss12345")), "حساب مدير الشركة انحذف وما بيقدر يدخل");

await browser.close();
if (errors.length) { console.log("أخطاء:"); errors.forEach((e) => console.log("  " + e)); }
console.log(fails.length || errors.length ? `\n❌ ${fails.length} فشل` : "\n✅ كل فحوصات المرحلة 8 نجحت");
process.exit(fails.length || errors.length ? 1 : 0);
