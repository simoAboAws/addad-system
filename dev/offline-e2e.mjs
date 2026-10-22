// تجربة العمل بدون إنترنت: جلسة مفتوحة بدون نت، تفاصيل الزبائن بدون نت، والمزامنة بين جهازين بدون نت،
// ومشترك جديد بدون نت (المرحلة 3): قراءة ودفعة وكشف قبل المزامنة، ورقم حساب رسمي بعدها.
//   CHROMIUM=... node offline-e2e.mjs   → صور بـ dev/out/offline-*.png
import { chromium, devices } from "playwright";
import fs from "node:fs";

const SITE = process.env.SITE ?? "http://localhost:8080/";
const API = process.env.API ?? "http://localhost:54321";
const KEY = "sb_publishable_mock";
const OUT = new URL("./out/", import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });
const fails = [];
const check = (ok, msg) => { console.log(`${ok ? "✅" : "❌"} ${msg}`); if (!ok) fails.push(msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function token(user, pass) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: KEY, "content-type": "application/json" }, body: JSON.stringify({ email: `${user}@addad.local`, password: pass }) });
  return (await r.json()).access_token;
}
async function call(path, tok, body, method = "POST") {
  const r = await fetch(`${API}${path}`, { method, headers: { apikey: KEY, authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, data: t ? JSON.parse(t) : null };
}

// ---------- تجهيز: شركة + مدير + موظف + 4 زبائن + دورة ----------
const stamp = Date.now().toString(36);
const boss = `oboss${stamp}`, staff = `ostaff${stamp}`;
const dev = await token("admin", "devpass123");
check((await call("/functions/v1/admin-users", dev, { action: "create_company", company: { name: "تجربة بدون نت" }, admin: { username: boss, password: "boss12345", full_name: "المدير" } })).status === 200, "إنشاء الشركة");
const bossTok = await token(boss, "boss12345");
check((await call("/functions/v1/admin-users", bossTok, { action: "create_user", username: staff, password: "staff1234", full_name: "سامي الموظف", permissions: { readings: true, payments: true, customers: true } })).status === 200, "إنشاء الموظف");
for (const [name, init] of [["زبون واحد", 100], ["زبون اثنين", 200], ["زبون ثلاثة", 300], ["زبون أربعة", 400]]) {
  await call("/rest/v1/rpc/save_customer", bossTok, { p: { name, initial_reading: init, charge_fee: false, opening_balance: 10 } });
}
check((await call("/rest/v1/rpc/open_cycle", bossTok, {})).status === 200, "فتح دورة");

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const errors = [];
async function device(dev, name) {
  const ctx = await browser.newContext({ ...dev, locale: "ar" });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(SITE).origin });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(`[${name}] ${e.message}`));
  return { ctx, p };
}
async function login(p, u, pw) {
  await p.goto(SITE);
  await p.fill('input[name="username"]', u);
  await p.fill('input[name="password"]', pw);
  await p.click('button[type="submit"]');
  await p.waitForSelector(".shell .page", { timeout: 15000 });
  await p.waitForTimeout(2500); // SW + تنزيل تفاصيل الزبائن
}
const typeOnPad = async (p, v) => { for (const ch of String(v)) await p.click(`.numpad__key[aria-label="${ch}"]`); };

// ================= جهاز الموظف: قراءات بدون نت =================
const S = await device(devices["Pixel 7"], "staff");
await login(S.p, staff, "staff1234");
await S.ctx.setOffline(true);
await S.p.reload();
await S.p.waitForSelector(".shell .page", { timeout: 10000 });
check(true, "الموظف: التطبيق فتح بدون نت (الجلسة مفتوحة)");
// Safari بيرفض أي صفحة من الـ SW فيها تحويل (redirect)، والسيرفر (زي Cloudflare) بيحوّل index.html لـ /
const redirected = await S.p.evaluate(async () => {
  const out = [];
  for (const k of await caches.keys()) {
    const c = await caches.open(k);
    for (const req of await c.keys()) if ((await c.match(req)).redirected) out.push(req.url);
  }
  return out;
});
check(redirected.length === 0, `ما في رد محفوظ فيه تحويل (Safari) ${redirected.join(" ")}`);
await S.p.evaluate(() => { location.hash = "#/round"; });
await S.p.waitForSelector(".numpad");
check((await S.p.textContent(".round")).includes("100"), "الموظف بيشوف القراءة السابقة بدون نت");
await typeOnPad(S.p, "130"); await S.p.click(".round__save"); await S.p.waitForTimeout(300);
await typeOnPad(S.p, "260"); await S.p.click(".round__save"); await S.p.waitForTimeout(300);
await S.p.screenshot({ path: `${OUT}offline-1-staff-round.png` });

// الموظف: إرسال (رسالة SMS = نفس النص اللي بالـ QR والملف)
await S.p.evaluate(() => { location.hash = "#/outbox"; });
await S.p.click(".offsync-open");
await S.p.click('.modal.is-open button:has-text("إرسال")');
await S.p.waitForSelector(".modal.is-open .offsync-count");
check((await S.p.textContent(".modal.is-open .offsync-count")).includes("2 عملية"), "الإرسال: عمليتين (قراءتين)");
await S.p.screenshot({ path: `${OUT}offline-2-send.png` });
await S.p.click(".modal.is-open >> text=عرض رمز QR");
await S.p.waitForSelector(".offsync-qr svg");
await S.p.waitForTimeout(400);
await S.p.screenshot({ path: `${OUT}offline-3-qr.png` });
// فك الرمز المعروض نفسه بـ jsQR (الصورة ← النص)
const qrText = await S.p.evaluate(async () => {
  await new Promise((r) => { const s = document.createElement("script"); s.src = "vendor/jsQR.min.js"; s.onload = r; document.head.append(s); });
  const svg = document.querySelector(".offsync-qr svg");
  const img = new Image();
  img.src = "data:image/svg+xml;base64," + btoa(new XMLSerializer().serializeToString(svg));
  await img.decode();
  const c = document.createElement("canvas"); c.width = 600; c.height = 600;
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, 600, 600); x.drawImage(img, 0, 0, 600, 600);
  return window.jsQR(x.getImageData(0, 0, 600, 600).data, 600, 600)?.data ?? null;
});
check(/^AD1\.[0-9a-z]{4}\.1\.\d+\./.test(qrText ?? ""), "رمز QR بيتقرأ (jsQR) وفيه بيانات المزامنة");
await S.p.click(".modal.is-open .icon-btn[aria-label='إغلاق']");
await S.p.waitForTimeout(300);
await S.p.click(".offsync-open");
await S.p.click('.modal.is-open button:has-text("إرسال")');
await S.p.click(".modal.is-open >> text=رسالة نصية SMS");
await S.p.waitForSelector(".offsync-sms");
const smsHrefs = await S.p.$$eval(".offsync-sms a", (as) => as.map((a) => decodeURIComponent(a.getAttribute("href").replace("sms:?&body=", ""))));
const smsText = smsHrefs.join("\n");
check(smsText.includes("AD1."), `نص الرسالة جاهز (${smsHrefs.length} رسالة)`);

// ================= جهاز المدير: استقبال بدون نت =================
const M = await device({ viewport: { width: 1280, height: 820 } }, "manager");
await login(M.p, boss, "boss12345");
await M.ctx.setOffline(true);
// جلسة منتهية + بدون نت: لازم يضل داخل
await M.p.evaluate(() => { const k = "addad.auth"; const s = JSON.parse(localStorage.getItem(k)); s.expires_at = Math.floor(Date.now() / 1000) - 60; localStorage.setItem(k, JSON.stringify(s)); });
await M.p.reload();
await M.p.waitForSelector(".shell .page", { timeout: 10000 }).catch(async (e) => {
  await M.p.screenshot({ path: `${OUT}offline-debug.png` });
  console.log("DEBUG", await M.p.evaluate(() => ({ auth: localStorage.getItem("addad.auth")?.slice(0, 80), html: document.body.innerText.slice(0, 200), sw: !!navigator.serviceWorker.controller })));
  throw e;
});
check(!(await M.p.isVisible(".login")), "المدير: التوكن منتهي وبدون نت، والتطبيق ضل مفتوح");
// تفاصيل زبون بدون نت
await M.p.evaluate(() => { location.hash = "#/customers"; });
await M.p.click("text=زبون ثلاثة");
await M.p.waitForSelector(".detail");
await M.p.click(".detail >> text=كشف الحساب").catch(() => {});
await M.p.waitForTimeout(500);
const detailTxt = await M.p.textContent(".detail");
check(detailTxt.includes("غير متصل: البيانات من آخر مزامنة") && !detailTxt.includes("لم تُحفظ تفاصيل"), "كشف حساب الزبون بيفتح بدون نت");
await M.p.screenshot({ path: `${OUT}offline-4-detail-offline.png` });

await M.p.evaluate(() => { location.hash = "#/outbox"; });
await M.p.click(".offsync-open");
await M.p.click('.modal.is-open button:has-text("استقبال")');
await M.p.fill(".modal.is-open textarea", smsText);
await M.p.click(".modal.is-open >> text=قراءة الرسالة");
await M.p.waitForSelector(".offsync-stats");
await M.p.waitForTimeout(350);
const stats = await M.p.$$eval(".offsync-stat strong", (s) => s.map((x) => x.textContent));
check(stats[0] === "2", `المعاينة: 2 جديدة (${stats.join("/")})`);
await M.p.screenshot({ path: `${OUT}offline-5-merge-preview.png` });
await M.p.click('.modal.is-open button:has-text("دمج")');
await M.p.waitForTimeout(500);
check((await M.p.$$(".outbox-item")).length === 2, "المدير: العمليتين بصندوق الصادر");
await M.p.evaluate(() => { location.hash = "#/customers"; });
await M.p.waitForTimeout(400);
await M.p.screenshot({ path: `${OUT}offline-6-manager-after-merge.png` });

// نفس الرمز مرة ثانية ← ما في جديد
await M.p.evaluate(() => { location.hash = "#/outbox"; });
await M.p.click(".offsync-open");
await M.p.click('.modal.is-open button:has-text("استقبال")');
await M.p.fill(".modal.is-open textarea", smsText);
await M.p.click(".modal.is-open >> text=قراءة الرسالة");
await M.p.waitForSelector(".offsync-stats");
check((await M.p.$$eval(".offsync-stat strong", (s) => s.map((x) => x.textContent)))[1] === "2", "نفس الرمز مرتين: «موجودة مسبقاً» وما بتتكرر");
await M.p.click(".modal.is-open .icon-btn[aria-label='إغلاق']");

// تراجع ثم دمج من جديد
await M.p.click(".offsync-open");
await M.p.click('.modal.is-open button:has-text("تراجع عن آخر دمج")');
await M.p.waitForSelector('.modal.is-open .modal__foot button:has-text("تراجع")');
await M.p.click('.modal.is-open .modal__foot button:has-text("تراجع")');
await M.p.waitForTimeout(500);
check((await M.p.$$(".outbox-item")).length === 0, "التراجع شال العمليات المدموجة");
await M.p.click(".offsync-open");
await M.p.click('.modal.is-open button:has-text("استقبال")');
await M.p.fill(".modal.is-open textarea", smsText);
await M.p.click(".modal.is-open >> text=قراءة الرسالة");
await M.p.waitForSelector(".offsync-stats");
await M.p.click('.modal.is-open button:has-text("دمج")');
await M.p.waitForTimeout(500);

// ================= المدير برجع عليه النت أول =================
await M.ctx.setOffline(false);
await M.p.evaluate(() => window.dispatchEvent(new Event("online")));
let readings = [];
for (let i = 0; i < 20; i++) {
  await sleep(500);
  readings = (await call(`/rest/v1/readings?select=value,client_uuid,entered_by`, bossTok, null, "GET")).data ?? [];
  if (readings.length >= 2) break;
}
check(readings.length === 2, `المدير رفع القراءتين للسيرفر فور رجوع النت (${readings.length})`);
await M.p.waitForTimeout(800);
check((await M.p.$$(".outbox-item")).length === 0, "صندوق المدير فاضي بعد المزامنة");

// الموظف برجع عليه النت بعدين ← نفس العمليات ما بتتكرر
await S.ctx.setOffline(false);
await S.p.evaluate(() => window.dispatchEvent(new Event("online")));
await sleep(3000);
readings = (await call(`/rest/v1/readings?select=value`, bossTok, null, "GET")).data ?? [];
check(readings.length === 2, `بعد مزامنة الموظف كمان: لسا 2 قراءات بس (${readings.length})`);
const left = await S.p.evaluate(() => document.querySelectorAll(".outbox-item").length);
const failed = await S.p.evaluate(() => document.querySelectorAll(".outbox-item .badge--danger").length);
check(left === 0 && failed === 0, `صندوق الموظف فاضي وبدون فشل (${left}/${failed})`);
await S.p.screenshot({ path: `${OUT}offline-7-staff-synced.png` });

// ================= مشترك جديد بدون نت (المرحلة 3) =================
// نافذة رسالة المزامنة من فوق لسا مفتوحة
while (await S.p.$(".modal.is-open")) { await S.p.keyboard.press("Escape"); await S.p.waitForTimeout(300); }
await S.ctx.setOffline(true);
await S.p.evaluate(() => { location.hash = "#/customers"; });
await S.p.waitForSelector(".list-pane");
await S.p.click("text=مشترك جديد");
await S.p.waitForSelector(".modal.is-open");
await S.p.fill('.modal input[name="name"]', "سامر خليل");
await S.p.fill('.modal input[name="phone"]', "0599111222");
await S.p.fill('.modal input[name="national_id"]', "401234567");
await S.p.fill('.modal input[name="initial_reading"]', "1415.5");
await S.p.click(".modal >> text=إضافة المشترك");
await S.p.waitForSelector(".modal", { state: "detached" });
await S.p.waitForTimeout(400);
const newId = S.p.url().split("/customer/")[1];
check(/^[0-9a-f-]{36}$/.test(newId ?? ""), "المشترك الجديد انحفظ على الجهاز وانفتحت صفحته بدون نت");
let det = await S.p.textContent(".detail");
check(det.includes("رقم الحساب مؤقت") && det.includes("50 ₪"), "رقم حساب مؤقت ورسوم الاشتراك (50) ظاهرين قبل المزامنة");
check(det.includes("رسوم اشتراك جديد"), "الحركات المحلية: رسوم الاشتراك");
// دفعة بدون نت
await S.p.click(".detail >> text=تسجيل دفعة");
await S.p.waitForSelector(".modal.is-open");
await S.p.fill('.modal input[name="amount"]', "20");
await S.p.click(".modal >> text=تسجيل الدفعة");
await S.p.waitForSelector(".modal", { state: "detached" });
// قراءة بدون نت من الجولة
await S.p.evaluate((id) => { location.hash = `#/round/${id}`; }, newId);
await S.p.waitForSelector(".numpad");
check((await S.p.textContent(".round__card")).includes("1,415.5") || (await S.p.textContent(".round__card")).includes("1415.5"), "الجولة: القراءة السابقة 1415.5 بدون تقريب");
await typeOnPad(S.p, "1425.5"); await S.p.click(".round__save"); await S.p.waitForTimeout(400);
await S.p.evaluate((id) => { location.hash = `#/customer/${id}`; }, newId);
await S.p.waitForSelector(".detail");
await S.p.waitForTimeout(300);
det = await S.p.textContent(".detail");
check(det.includes("فاتورة الدورة") && det.includes("دفعة"), "الكشف المحلي فيه الفاتورة والدفعة قبل المزامنة");
await S.p.screenshot({ path: `${OUT}offline-8-new-customer-offline.png` });
await S.p.evaluate(() => { location.hash = "#/outbox"; });
await S.p.waitForSelector(".outbox-item");
check((await S.p.$$(".outbox-item")).length === 3, "صندوق الصادر: المشترك + الدفعة + القراءة");
await S.p.screenshot({ path: `${OUT}offline-9-outbox-new-customer.png` });
// رجع النت: المشترك بيرتفع أول، وبعده دفعته وقراءته
await S.ctx.setOffline(false);
await S.p.evaluate(() => window.dispatchEvent(new Event("online")));
let srv = [];
for (let i = 0; i < 20; i++) {
  await sleep(500);
  srv = (await call(`/rest/v1/customer_overview?select=id,account_no,initial_reading,balance,current_value&id=eq.${newId}`, bossTok, null, "GET")).data ?? [];
  if (srv[0]?.current_value != null) break;
}
const nc = srv[0];
check(!!nc && nc.account_no === 5, `المشترك وصل للسيرفر بنفس المعرّف ورقم حساب رسمي (${nc?.account_no})`);
check(Number(nc?.initial_reading) === 1415.5 && Number(nc?.current_value) === 1425.5, `القراءات بدون تقريب (${nc?.initial_reading} ← ${nc?.current_value})`);
// 50 رسوم + 10 فاتورة (10 كيلو × 1) − 20 دفعة = 40
check(Number(nc?.balance) === 40, `الرصيد على السيرفر: رسوم + فاتورة − دفعة (${nc?.balance})`);
await S.p.waitForTimeout(1200);
check((await S.p.$$(".outbox-item")).length === 0, "صندوق الموظف فاضي بعد مزامنة المشترك الجديد");
await S.p.evaluate((id) => { location.hash = `#/customer/${id}`; }, newId);
await S.p.waitForSelector(".detail");
await S.p.waitForTimeout(800);
check((await S.p.textContent(".detail")).includes("رقم الحساب 5"), "بعد المزامنة: بيظهر رقم الحساب الرسمي");
await S.p.screenshot({ path: `${OUT}offline-10-new-customer-synced.png` });
// نفس المشترك مرة ثانية للسيرفر (جهاز ثاني عنده نفس العملية): ما بيتكرر
const again = await call("/rest/v1/rpc/save_customer", bossTok, { p: { new_id: newId, name: "سامر خليل", national_id: "401234567" } });
check(again.data?.status === "duplicate", "نفس المعرّف مرتين: ما في تكرار ولا رسوم مرتين");

// السيرفر رفض المشترك (رقم هوية مكرر): بيظهر «فشلت» مع السبب، وعملياته بتستنّى، والتصحيح بيعيد المحاولة
await S.ctx.setOffline(true);
await S.p.evaluate(() => { location.hash = "#/customers"; });
await S.p.waitForSelector(".list-pane");
await S.p.click("text=مشترك جديد");
await S.p.waitForSelector(".modal.is-open");
await S.p.fill('.modal input[name="name"]', "رامي ناصر");
await S.p.fill('.modal input[name="national_id"]', "401234567");
await S.p.click(".modal >> text=إضافة المشترك");
await S.p.waitForSelector(".modal", { state: "detached" });
await S.p.waitForTimeout(300);
const dupId = S.p.url().split("/customer/")[1];
await S.p.click(".detail >> text=تسجيل دفعة");
await S.p.fill('.modal input[name="amount"]', "5");
await S.p.click(".modal >> text=تسجيل الدفعة");
await S.p.waitForSelector(".modal", { state: "detached" });
await S.p.evaluate(() => { location.hash = "#/outbox"; });
await S.ctx.setOffline(false);
await S.p.evaluate(() => window.dispatchEvent(new Event("online")));
await S.p.waitForSelector(".outbox-item .badge--danger", { timeout: 10000 });
const obx = await S.p.textContent(".outbox-list");
check(obx.includes("رقم الهوية مسجّل لمشترك آخر") && obx.includes("بانتظار إضافة المشترك"), "الرفض: السبب ظاهر والدفعة بتستنّى المشترك");
await S.p.screenshot({ path: `${OUT}offline-11-rejected.png` });
await S.p.click(".outbox-item >> text=تعديل البيانات");
await S.p.waitForSelector(".modal.is-open");
check((await S.p.textContent(".modal.is-open")).includes("رفض الخادم إضافة المشترك"), "نموذج التصحيح بيبيّن سبب الرفض");
await S.p.fill('.modal input[name="national_id"]', "402222222");
await S.p.click(".modal >> text=حفظ التعديلات");
await S.p.waitForSelector(".modal", { state: "detached" });
let dup = [];
for (let i = 0; i < 20; i++) {
  await sleep(500);
  dup = (await call(`/rest/v1/customer_overview?select=account_no,national_id,balance&id=eq.${dupId}`, bossTok, null, "GET")).data ?? [];
  if (dup[0] && Number(dup[0].balance) === 45) break;
}
check(dup[0]?.account_no === 6 && dup[0]?.national_id === "402222222" && Number(dup[0]?.balance) === 45, `بعد التصحيح: انضاف برقم 6 وارتفعت دفعته (${JSON.stringify(dup[0])})`);
await S.p.waitForTimeout(800);
check((await S.p.$$(".outbox-item")).length === 0, "صندوق الصادر فاضي بعد التصحيح");

await browser.close();
if (errors.length) { console.log("أخطاء:"); errors.forEach((e) => console.log("  " + e)); }
console.log(fails.length || errors.length ? `\n❌ ${fails.length} فشل` : "\n✅ كل فحوصات العمل بدون نت نجحت");
process.exit(fails.length || errors.length ? 1 : 0);
