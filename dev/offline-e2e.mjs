// تجربة العمل بدون إنترنت: جلسة مفتوحة بدون نت، تفاصيل الزبائن بدون نت، والمزامنة بين جهازين بدون نت.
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

await browser.close();
if (errors.length) { console.log("أخطاء:"); errors.forEach((e) => console.log("  " + e)); }
console.log(fails.length || errors.length ? `\n❌ ${fails.length} فشل` : "\n✅ كل فحوصات العمل بدون نت نجحت");
process.exit(fails.length || errors.length ? 1 : 0);
