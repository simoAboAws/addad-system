// تجربة كاملة بالمتصفح على النسخة المقلّدة. التشغيل: راجع dev/README.md
// node e2e.mjs  → صور بـ dev/out/
import { chromium, devices } from "playwright";
import fs from "node:fs";
import { createRequire } from "node:module";
const XLSX = createRequire(import.meta.url)("../vendor/xlsx.full.min.js");

const SITE = process.env.SITE ?? "http://localhost:8080/";
const OUT = new URL("./out/", import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const problems = [];
let step = 0;

async function newPage(device, name) {
  const ctx = await browser.newContext({ ...device, locale: "ar", acceptDownloads: true, serviceWorkers: "block" });
  const p = await ctx.newPage();
  p.on("console", (m) => {
    const t = m.text();
    if ((m.type() === "error" || m.type() === "warning") && !/WebSocket|realtime/i.test(t)) problems.push(`[${name}] ${m.type()}: ${t}`);
  });
  p.on("pageerror", (e) => problems.push(`[${name}] pageerror: ${e.message}`));
  return { ctx, p };
}
const shot = async (p, name) => { await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}${String(++step).padStart(2, "0")}-${name}.png` }); };
const toastText = async (p) => (await p.locator(".toast").allTextContents()).join(" | ");

async function login(p, user, pass) {
  await p.goto(SITE);
  await p.fill('input[name="username"]', user);
  await p.fill('input[name="password"]', pass);
  await p.click('button[type="submit"]');
  await p.waitForSelector(".shell", { timeout: 15000 });
  await p.waitForTimeout(600);
}

async function typeOnPad(p, value) {
  for (const ch of String(value)) await p.click(`.numpad__key[aria-label="${ch}"]`);
}

// ================= المدير على الجوال =================
const phone = devices["iPhone 13"];
const { ctx: adminCtx, p } = await newPage(phone, "admin-mobile");
await login(p, "ahmad", "ahmad1234");
await shot(p, "dashboard-empty");

// إعدادات: رقم التحويل والأسعار
await p.goto(SITE + "#/settings");
await p.waitForSelector('input[name="transfer_number"]');
await p.fill('input[name="transfer_number"]', "0599373282");
await p.fill('input[name="price_general"]', "1");
await p.fill('input[name="price_special"]', "0.8");
await shot(p, "settings");
await p.click("text=حفظ الإعدادات");
await p.waitForTimeout(2500);
await p.waitForSelector(".shell");

// زبائن
const customers = [
  { name: "محمد سليمان", phone: "0599000001", initial: "1405.5", debt: "0", special: false },
  { name: "خالد عيسى", phone: "0599000002", initial: "800", debt: "10", special: true },
  { name: "ليلى حسن", phone: "0569001111", initial: "50", debt: "0", special: false },
  { name: "أبو سامر", phone: "0599000000", initial: "2200", debt: "120", special: false },
  { name: "سعاد يوسف", phone: "", initial: "300", debt: "0", special: false },
];
await p.goto(SITE + "#/customers");
for (const c of customers) {
  await p.click("text=مشترك جديد");
  await p.waitForSelector(".modal.is-open");
  await p.fill('.modal input[name="name"]', c.name);
  await p.fill('.modal input[name="phone"]', c.phone);
  await p.fill('.modal input[name="initial_reading"]', c.initial);
  await p.fill('.modal input[name="opening_balance"]', c.debt);
  if (c.special) await p.selectOption('.modal select[name="price_class"]', "special");
  if (c === customers[0]) await shot(p, "customer-form");
  await p.click(".modal >> text=إضافة المشترك");
  await p.waitForSelector(".modal", { state: "detached" });
  await p.goto(SITE + "#/customers");
}
await p.waitForTimeout(500);
await shot(p, "customers-list");

// قسم المشتركين: ترتيب أبجدي افتراضي، عناوين الأحرف، وفلتر الحالة كقائمة منسدلة مع العدد
const names = await p.$$eval(".ccard__name", (els) => els.map((x) => x.textContent));
const wantOrder = ["أبو سامر", "خالد عيسى", "سعاد يوسف", "ليلى حسن", "محمد سليمان"];
if (JSON.stringify(names) !== JSON.stringify(wantOrder)) throw new Error(`الترتيب الأبجدي غلط: ${names.join("، ")}`);
const letters = await p.$$eval(".letter-head__char", (els) => els.map((x) => x.textContent).join(""));
if (letters !== "أخسلم") throw new Error(`عناوين الأحرف غلط: ${letters}`);
await p.click('[role="radiogroup"][aria-label="تصفية حسب الحالة"] [data-filter="special"]');
const specialOpt = (await p.textContent(".results-count")).replace(/\s+/g, " ").trim();
if (specialOpt !== "عرض: سعر استثنائي (1)") throw new Error(`عدد الفلتر غلط: ${specialOpt}`);
const filtered = await p.$$eval(".ccard__name", (els) => els.map((x) => x.textContent));
if (filtered.join() !== "خالد عيسى") throw new Error(`الفلتر غلط: ${filtered.join("، ")}`);
await shot(p, "customers-filter-special");
await p.click('[role="radiogroup"][aria-label="تصفية حسب الحالة"] [data-filter="all"]');

// دورة جديدة
await p.goto(SITE + "#/");
await p.click(".cycle-bar >> text=بدء الدورة 1");
await p.waitForSelector(".modal.is-open");
await p.click(".modal >> text=بدء الدورة 1");
await p.waitForSelector(".cycle-bar__title");
await shot(p, "dashboard-cycle1");

// جولة القراءات
await p.click('.bottombar a[data-path="/round"]');
await p.waitForSelector(".numpad");
await typeOnPad(p, "1430.5");
await shot(p, "round-typing");
await p.click(".round__save");
await p.waitForTimeout(300);
// خالد (استثنائي): 830 → 30 × 0.8 = 24 → حد أدنى 24.5 → 24
await typeOnPad(p, "830");
await p.click(".round__save");
await p.waitForTimeout(300);
// ليلى: قراءة أقل من السابقة → تحذير
await typeOnPad(p, "40");
await shot(p, "round-lower-warning");
// التنبيه بيحلّ محل المعاينة، والسبب بينطلب بحوار عند الحفظ (G3 2-ج)
await p.click(".round__save");
await p.waitForSelector(".modal.is-open textarea");
await p.fill(".modal.is-open textarea", "تبديل عداد");
await p.click(".modal.is-open .modal__foot .btn--primary");
await p.waitForTimeout(300);
await typeOnPad(p, "2290");
await p.click(".round__save");
await p.waitForTimeout(300);
await typeOnPad(p, "320");
await p.click(".round__save");
await p.waitForTimeout(1500);
await shot(p, "round-done");

// الرسائل
await p.goto(SITE + "#/messages");
await p.waitForSelector("text=معاينة وإرسال رسائل الدورة");
await p.click("text=معاينة وإرسال رسائل الدورة");
await p.waitForSelector(".modal.is-open .sms-preview");
await shot(p, "messages-confirm");
await p.click(".modal.is-open .modal__foot .btn--primary");
await p.waitForTimeout(4000);
await shot(p, "messages-after-send");
const afterSend = await toastText(p);
await p.click("text=تحديث حالة التسليم");
await p.waitForTimeout(2500);
const dlrToast = await toastText(p);
await p.evaluate(() => window.scrollTo(0, 0));
await shot(p, "messages-delivery");

// دفعة لخالد
await p.goto(SITE + "#/customers");
await p.click("text=خالد عيسى");
await p.waitForSelector(".detail");
await p.click(".detail >> text=تسجيل دفعة");
await p.waitForSelector(".modal.is-open");
await p.fill('.modal input[name="amount"]', "20");
await p.click('.modal [data-method="jawwal_pay"]');
await shot(p, "payment-modal");
await p.click(".modal .pay-sheet__submit");
await p.waitForTimeout(2500);
await shot(p, "customer-detail");
const payToast = await toastText(p);

// كشف PDF
const [download] = await Promise.all([p.waitForEvent("download", { timeout: 15000 }).catch(() => null), p.click("text=كشف حساب PDF")]);
if (download) await download.saveAs(`${OUT}statement.pdf`); else problems.push("statement PDF: no download");

// تعديل قراءة بعد الإرسال (المدير مسموح)
await p.click('.tabs__btn:has-text("القراءات")');
await p.waitForSelector(".readings__row");
await p.click('.readings__row .icon-btn[aria-label="تعديل القراءة"]');
await p.fill('.modal textarea[name="reason"]', "خطأ بالقراءة");
await p.fill('.modal input[name="value"]', "835");
await p.click(".modal >> text=حفظ التعديل");
await p.waitForTimeout(2500);
await shot(p, "customer-readings-edited");

// الرئيسية بعد الإرسال
await p.goto(SITE + "#/");
await p.waitForTimeout(1500);
await shot(p, "dashboard-after");
await p.evaluate(() => window.scrollTo(0, 2000));
await shot(p, "dashboard-after-bottom");

// موظف جديد
await p.goto(SITE + "#/staff");
await p.click("text=موظف جديد");
await p.fill('.modal input[name="full_name"]', "سامي");
await p.fill('.modal input[name="username"]', "sami");
await p.fill('.modal input[name="password"]', "sami12345");
await p.click('.modal .toggle:has(input[name="payments"])');
await p.click(".modal >> text=إنشاء الحساب");
await p.waitForTimeout(2000);
await shot(p, "staff");

// دورة 2 للتجربة بدون نت
await p.goto(SITE + "#/");
await p.click("text=دورة جديدة");
await p.click(".modal >> text=بدء الدورة 2");
await p.waitForTimeout(2000);

// ================= الموظف بدون نت =================
const { ctx: staffCtx, p: s } = await newPage(phone, "staff-mobile");
await login(s, "sami", "sami12345");
await shot(s, "staff-round");
await staffCtx.setOffline(true);
await s.evaluate(() => window.dispatchEvent(new Event("offline")));
await typeOnPad(s, "1440");
await s.click(".round__save");
await s.waitForTimeout(300);
await typeOnPad(s, "845");
await s.click(".round__save");
await s.waitForTimeout(600);
await shot(s, "staff-offline-pending");
const badgeOffline = await s.locator(".sync-badge").textContent();
await staffCtx.setOffline(false);
await s.evaluate(() => window.dispatchEvent(new Event("online")));
await s.waitForTimeout(3500);
const badgeOnline = await s.locator(".sync-badge").textContent();
await shot(s, "staff-synced");

// ================= آيباد وكمبيوتر =================
for (const [dev, label] of [[devices["iPad (gen 7)"], "ipad"], [{ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }, "desktop"]]) {
  const { p: q } = await newPage(dev, label);
  await login(q, "ahmad", "ahmad1234");
  await shot(q, `${label}-dashboard`);
  await q.goto(SITE + "#/customers");
  await q.waitForTimeout(800);
  await q.click(`text=خالد عيسى`);
  await q.waitForTimeout(1500);
  await shot(q, `${label}-customers`);
  await q.goto(SITE + "#/round");
  await q.waitForTimeout(800);
  await shot(q, `${label}-round`);
}

// ================= كشف الدورة (Excel): كل المشتركين بسطر، والمعادلة متطابقة =================
await p.goto(SITE + "#/reports");
await p.waitForSelector('select[aria-label="الدورة"] option[value]', { state: "attached" });
const cyOpts = await p.$$eval('select[aria-label="الدورة"] option', (os) => os.map((o) => o.textContent));
const [cyDl] = await Promise.all([p.waitForEvent("download", { timeout: 20000 }), p.click(".card:has-text('كشف الدورة') >> text=Excel")]);
const cyFile = `${OUT}cycle-statement.xlsx`;
await cyDl.saveAs(cyFile);
const cwb = XLSX.read(fs.readFileSync(cyFile), { type: "buffer" });
const crow = XLSX.utils.sheet_to_json(cwb.Sheets[cwb.SheetNames[0]]);
const ctot = crow[crow.length - 1];
const cdata = crow.slice(0, -1);
const near = (a, b) => Math.abs(a - b) < 0.01;
if (cyOpts.length !== 2 || !cwb.SheetNames.includes("الملخص")) throw new Error(`كشف الدورة: ${cyOpts.join("|")} / ${cwb.SheetNames.join("|")}`);
if (cdata.length !== 5 || ctot["اسم المشترك"] !== "المجموع") throw new Error(`كشف الدورة: عدد الصفوف ${cdata.length}`);
for (const r of cdata) if (!near(r["متبقي سابق"] + r["فاتورة الدورة"] - r["المدفوع خلال الدورة"], r["إجمالي المستحق"])) throw new Error(`كشف الدورة: المعادلة غلط عند ${r["اسم المشترك"]}`);
if (!near(cdata.reduce((a, r) => a + r["إجمالي المستحق"], 0), ctot["إجمالي المستحق"])) throw new Error("كشف الدورة: المجموع غلط");
const [pdfDl] = await Promise.all([p.waitForEvent("download", { timeout: 30000 }), p.click(".card:has-text('كشف الدورة') >> text=PDF للطباعة")]);
await pdfDl.saveAs(`${OUT}cycle-statement.pdf`);
if (fs.statSync(`${OUT}cycle-statement.pdf`).size < 20000) throw new Error("كشف الدورة PDF فاضي");

// ================= مطوّر المنصة =================
const { p: d } = await newPage({ viewport: { width: 1440, height: 900 } }, "platform");
await login(d, "admin", "devpass123");
await d.waitForTimeout(1000);
await shot(d, "platform");

// ================= خطأ دخول =================
const { p: e } = await newPage(phone, "login-error");
await e.goto(SITE);
await e.fill('input[name="username"]', "ahmad");
await e.fill('input[name="password"]', "wrong-pass");
await e.click('button[type="submit"]');
await e.waitForTimeout(250);
await shot(e, "login-error");

console.log(JSON.stringify({ afterSend, dlrToast, payToast, badgeOffline, badgeOnline, problems }, null, 2));
await browser.close();
// أخطاء JavaScript حقيقية = فشل (التحذيرات المتوقعة: SW محجوب بـ Playwright، وقطع النت المقصود، ودخول غلط)
const real = problems.filter((x) => /pageerror/.test(x));
if (real.length) { console.log(`❌ ${real.length} خطأ JavaScript`); process.exit(1); }
console.log("✅ السيناريو الكامل نجح");
