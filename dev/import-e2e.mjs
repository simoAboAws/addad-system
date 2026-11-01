// استيراد المشتركين من Excel (المرحلة 7): ملف تجريبي بنفس شكل كشف العميل (أسماء وهمية)
//   CHROMIUM=... node import-e2e.mjs   → صور بـ dev/out/import-*.png
import { chromium, devices } from "playwright";
import { createRequire } from "node:module";
import fs from "node:fs";

const require = createRequire(import.meta.url);
const XLSX = require("../vendor/xlsx.full.min.js");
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

// ---------- ملف بنفس شكل كشف العميل ----------
const H = ["الرقم", "اسم المشترك", "رقم الجوال", "القراءة السابقة", "القراءة الحالية ", "عدد الكيلوات المستهلكة", "سعر الكيلو", "اجمالي المبلغ المطلوب", "الحد الأدنى", "مدفوع", "المتبقي", null, "متبقي سابق", "اجمالي الفواتير المسحتقة", "ملاحظات - دورة 5"];
const rows = [H,
  [1, "سليم عودة", 593000001, 160.7, 161.4, 0.7, 35, 24.5, 0.5, null, 24.5, null, null, 25, null],
  [2, "نادر حسن", 593000002, 287.803, 290.125, 2.322, 35, 81.27, 0, null, 81.27, null, 24, 105, "تغيير ساعة 22262.47/ عليه قديم 24ش"],
  [3, "كمال يوسف - مفصول", 593000003, 50, 50, 0, 35, 0, 25, null, 0, null, null, 25, 401234567],
  [4, "رامي سعيد", 593000004, 10, 12, 2, 35, 70, 0, null, 70, null, null, 70, " ج 7780.02 - 402345678"],
  [6, "سامي خليل - موقوف", 593000006, 5, 5, 0, 35, 0, 25, null, 0, null, null, 25, null],
  [null, "مجدي ناصر", 593000007, 124, 124, 0, 35, 0, 0, 0, 0, null, null, 0, 403456789],
  [null, 165.7, 5800.3, 529.8, 5800.3, 285, 6638],
  [null, null, null, null, null],
  [null, "باسم عادل غلط س77 حالية 18.0"],
  [null, "وليد مراد 4225.635"],
];
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "ورقة1");
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["ملخص"], [1, 2, 3]]), "الملخص");
const file = `${OUT}import-sample.xlsx`;
fs.writeFileSync(file, XLSX.write(wb, { bookType: "xlsx", type: "buffer" }));

// ---------- شركة جديدة فاضية ----------
const stamp = Date.now().toString(36);
const boss = `iboss${stamp}`;
const dev = await token("admin", "devpass123");
check((await call("/functions/v1/admin-users", dev, { action: "create_company", company: { name: "تجربة الاستيراد", max_customers: 50 }, admin: { username: boss, password: "boss12345", full_name: "مدير الاستيراد" } })).status === 200, "إنشاء الشركة");
const bossTok = await token(boss, "boss12345");

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const errors = [];
const p = await (await browser.newContext({ ...devices["iPhone 13"], locale: "ar", serviceWorkers: "block" })).newPage();
p.on("pageerror", (e) => errors.push(e.message));
await p.goto(SITE);
await p.fill('input[name="username"]', boss);
await p.fill('input[name="password"]', "boss12345");
await p.click('button[type="submit"]');
await p.waitForSelector(".shell .page");
await p.evaluate(() => { location.hash = "#/settings"; });
await p.click("text=استيراد من ملف Excel");
await p.waitForSelector(".modal.is-open .importer__file", { state: "attached" });
await p.setInputFiles(".modal.is-open .importer__file", file);
await p.waitForSelector(".importer__summary");
await p.waitForTimeout(300);
const stats = await p.$$eval(".importer__summary .msg-stat strong", (s) => s.map((x) => x.textContent));
check(stats[0] === "8" && stats[1] === "2" && stats[2] === "0", `المعاينة: 8 للاستيراد، 2 للمراجعة، 0 أخطاء (${stats.join("/")})`);
const preview = await p.textContent(".importer__list");
check(preview.includes("0593000001") && preview.includes("هوية 401234567") && preview.includes("كمال يوسف") && !preview.includes("كمال يوسف - مفصول"), "المعاينة: الجوال بصفر، الهوية من الملاحظات، و«- مفصول» انشالت من الاسم");
check(preview.includes("رقم الحساب 5 (تلقائي)") && preview.includes("رقم الحساب 7 (تلقائي)"), "الصفوف بدون رقم: أخذت أول أرقام فاضية (5 ثم 7)");
check(preview.includes("القراءة 290.125") && preview.includes("القراءة 4225.635"), "القراءات بثلاث خانات بدون تقريب");
await p.screenshot({ path: `${OUT}import-1-preview.png` });
// تصحيح اسم صف للمراجعة
await p.fill(".import-row__name-input >> nth=0", "باسم عادل الأحمد");
await p.dispatchEvent(".import-row__name-input >> nth=0", "change");
await p.click('.modal.is-open .importer__actions .btn--primary');
await p.waitForSelector('.modal.is-open .modal__foot button:has-text("استيراد")');
await p.click('.modal.is-open .modal__foot button:has-text("استيراد")');
await p.waitForSelector("text=اكتمل الاستيراد", { timeout: 20000 });
await p.screenshot({ path: `${OUT}import-2-done.png` });

const list = (await call("/rest/v1/customer_overview?select=account_no,name,phone,national_id,status,initial_reading,balance,notes&order=account_no", bossTok, null, "GET")).data ?? [];
const by = Object.fromEntries(list.map((c) => [c.account_no, c]));
check(list.length === 8, `السيرفر: 8 مشتركين (${list.length})`);
check(Number(by[2]?.balance) === 105 && Number(by[2]?.initial_reading) === 290.125, `الرصيد الافتتاحي والقراءة (${by[2]?.balance} / ${by[2]?.initial_reading})`);
check(Number(by[1]?.balance) === 25, "بدون رسوم اشتراك (25 بس)");
check(by[3]?.status === "disconnected" && by[3]?.name === "كمال يوسف" && by[6]?.status === "disconnected", "مفصول/موقوف ← حالة «مفصول» واسم نظيف");
check(by[4]?.national_id === "402345678" && by[4]?.notes === "ج 7780.02", `الهوية انتقلت والملاحظة ضلّت (${by[4]?.notes})`);
check(by[7]?.name === "باسم عادل الأحمد" && Number(by[7]?.initial_reading) === 18 && by[7]?.notes.includes("غلط س77"), `صف الملاحظات: الاسم المصحّح والقراءة (${by[7]?.name} / ${by[7]?.initial_reading})`);
check(Number(by[8]?.initial_reading) === 4225.635, "قراءة بثلاث خانات انحفظت زي ما هي");

// نفس الملف مرة ثانية: كل الصفوف «موجود مسبقاً» وما في تكرار
await p.click("text=عرض المشتركين");
await p.evaluate(() => { location.hash = "#/settings"; });
await p.click("text=استيراد من ملف Excel");
await p.waitForSelector(".modal.is-open .importer__file", { state: "attached" });
await p.setInputFiles(".modal.is-open .importer__file", file);
await p.waitForSelector(".importer__summary");
const again = await p.$$eval(".importer__summary .msg-stat strong", (s) => s.map((x) => x.textContent));
check(again[0] === "0" && again[2] === "0" && again[3] === "8", `إعادة نفس الملف: الثمانية «موجود مسبقاً» (حتى اللي بدون رقم أو تغيّر اسمه) (${again.join("/")})`);
check(await p.isDisabled(".modal.is-open .importer__actions .btn--primary"), "زر الاستيراد معطّل لأنه ما في جديد");
check(Number(((await call("/rest/v1/customers?select=id", bossTok, null, "GET")).data ?? []).length) === 8, "ما في تكرار بالسيرفر");

await browser.close();
if (errors.length) { console.log("أخطاء:"); errors.forEach((e) => console.log("  " + e)); }
console.log(fails.length || errors.length ? `\n❌ ${fails.length} فشل` : "\n✅ كل فحوصات الاستيراد نجحت");
process.exit(fails.length || errors.length ? 1 : 0);
