// المرحلة 14 (العاجل بعد فحص 28/11): زر الحفظ بالجولة، مبلغ الدفعة 1,000، الدوال الداخلية، والملفات المكشوفة
//   CHROMIUM=... node stage14-e2e.mjs   → صور بـ dev/out/stage14-*.png
import { chromium, devices } from "playwright";
import fs from "node:fs";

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
  let data = null; try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: r.status, data };
}
const rpc = (tok, fn, args) => call(`/rest/v1/rpc/${fn}`, tok, args);

// ---------- 1) ملفات المستودع ما بتنفتح من الرابط ----------
for (const f of ["CLAUDE.md", "docs/PRICING.md", "supabase/schema.sql", "dev/e2e.mjs", ".github/workflows/ci.yml"]) {
  const r = await fetch(SITE + f, { redirect: "manual" });
  check(r.status === 302, `/${f} مقفول (${r.status})`);
}
check((await fetch(SITE + "js/main.js")).status === 200, "ملفات الموقع نفسها شغالة");

// ---------- شركتين، وموظف بالأولى ----------
const stamp = Date.now().toString(36);
const dev = await token("admin", "devpass123");
const mk = async (name, boss) => {
  await call("/functions/v1/admin-users", dev, { action: "create_company", company: { name }, admin: { username: boss, password: "boss12345", full_name: "المدير" } });
  return token(boss, "boss12345");
};
const bossA = await mk(`شركة أ ${stamp}`, `ua${stamp}`);
const bossB = await mk(`شركة ب ${stamp}`, `ub${stamp}`);
await call("/functions/v1/admin-users", bossA, { action: "create_user", username: `sa${stamp}`, password: "staff12345", full_name: "قارئ" });
const staffA = await token(`sa${stamp}`, "staff12345");
const custB = (await rpc(bossB, "save_customer", { p: { name: "مشترك ب", phone: "0599000001", opening_balance: 77 } })).data.customer.id;

// ---------- 2) الدوال الداخلية مقفولة عن المتصفح ----------
const bal = await rpc(staffA, "customer_balance", { cust: custB });
check(bal.status >= 400 && bal.data !== 77, `رصيد مشترك بشركة ثانية مقفول (${bal.status})`);
const nt = await rpc(staffA, "notify", { cid: "00000000-0000-0000-0000-000000000000", p_kind: "x", p_title: "مزوّر", p_body: "مزوّر" });
check(nt.status >= 400, `إرسال إشعار مزوّر مقفول (${nt.status})`);

// ---------- بيانات الشركة أ: مشترك قراءته السابقة 74، ومشترك عليه 260 ----------
await rpc(bossA, "update_settings", { p: { price_general: 1 } });
const r1 = (await rpc(bossA, "save_customer", { p: { name: "خالد محمد الأسطل", phone: "0599000011", initial_reading: 74, route_order: 1 } })).data.customer.id;
await rpc(bossA, "save_customer", { p: { name: "سامي يوسف النجار", phone: "0599000012", initial_reading: 1415.5, route_order: 2 } });
const payC = (await rpc(bossA, "save_customer", { p: { name: "أبو سامر الفرا", phone: "0599000013", opening_balance: 260, route_order: 3 } })).data.customer.id;
await rpc(bossA, "open_cycle", {});

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const errors = [];
async function open(size, user) {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], viewport: size, locale: "ar", serviceWorkers: "block" });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(SITE);
  await p.fill('input[name="username"]', user);
  await p.fill('input[name="password"]', user.startsWith("sa") ? "staff12345" : "boss12345");
  await p.click('button[type="submit"]');
  await p.waitForSelector(".shell .page");
  return { ctx, p };
}
const visibleAboveBar = (p) => p.evaluate(() => {
  const s = document.querySelector(".round__save").getBoundingClientRect();
  const bar = document.querySelector(".bottombar")?.getBoundingClientRect();
  const bubble = document.querySelector(".bottombar__bubble")?.getBoundingClientRect();
  const limit = Math.min(bar?.top ?? innerHeight, bubble?.top ?? innerHeight, innerHeight);
  return s.top >= 0 && s.bottom <= limit;
});

// آخر صف بلوحة الأرقام (. 0 مسح) ما بيغطيه زر الحفظ ولا الشريط السفلي (خطأ 29/11)
const keysVisible = (p) => p.evaluate(() => {
  const keys = [...document.querySelectorAll(".round__pad .numpad__key")];
  const last = keys[keys.length - 1].getBoundingClientRect();
  const nav = document.querySelector(".round__nav").getBoundingClientRect();
  const bar = document.querySelector(".bottombar")?.getBoundingClientRect();
  return last.bottom <= nav.top + 1 && last.bottom <= (bar?.top ?? innerHeight) && keys[0].getBoundingClientRect().top >= 0;
});

// ---------- 3) زر «حفظ والتالي» ظاهر بكل المقاسات، حتى مع تحذير القراءة الأقل ----------
for (const size of [{ width: 390, height: 844 }, { width: 390, height: 664 }, { width: 360, height: 640 }, { width: 375, height: 568 }]) {
  const { ctx, p } = await open(size, `sa${stamp}`);
  await p.evaluate((id) => { location.hash = `#/round/${id}`; }, r1);
  await p.waitForSelector(".numpad");
  await p.waitForTimeout(200); // fitRoundNav بيشتغل بالـ frame الجاي
  const tag = `${size.width}x${size.height}`;
  check(await visibleAboveBar(p), `${tag}: زر الحفظ ظاهر قبل الكتابة`);
  check(await keysVisible(p), `${tag}: كل لوحة الأرقام ظاهرة ومش مغطاة`);
  await p.click('.numpad__key[aria-label="8"]');
  check(!(await p.locator(".round__warn .alert--danger").count()), `${tag}: «8» من 74 ما بيطلّع تحذير «أقل من السابقة» أثناء الكتابة`);
  check(await visibleAboveBar(p), `${tag}: زر الحفظ ظاهر بعد أول رقم`);
  await p.click('.numpad__key[aria-label="مسح"]');
  for (const ch of "70") await p.click(`.numpad__key[aria-label="${ch}"]`);
  await p.waitForTimeout(200); // fitRoundNav بيشتغل بالـ frame الجاي
  check(await p.locator(".round__warn .alert--danger").count() === 1, `${tag}: «70» من 74 بيطلّع التحذير`);
  check(await visibleAboveBar(p), `${tag}: زر الحفظ ظاهر مع التحذير`);
  check(await keysVisible(p), `${tag}: لوحة الأرقام مش مغطاة مع التحذير`);
  await p.screenshot({ path: `${OUT}stage14-round-${tag}.png` });
  await ctx.close();
}

// ---------- 4) مبلغ الدفعة: 1,000 = ألف، والمبلغ الأكبر من الرصيد بده تأكيد ----------
{
  const { ctx, p } = await open({ width: 390, height: 844 }, `ua${stamp}`);
  await p.evaluate((id) => { location.hash = `#/customer/${id}`; }, payC);
  await p.waitForSelector(".detail");
  await p.click("text=تسجيل دفعة");
  await p.waitForSelector(".modal.is-open");
  await p.fill('.modal input[name="amount"]', "1,000");
  await p.click(".modal >> text=تسجيل الدفعة");
  await p.waitForSelector("text=تأكيد مبلغ الدفعة");
  const confirmBox = p.locator('.modal.is-open:has-text("تأكيد مبلغ الدفعة")');
  const txt = await confirmBox.innerText();
  // الرصيد 310 = 260 دين سابق + 50 رسوم اشتراك جديد
  check(/1,000/.test(txt) && /310/.test(txt) && /690/.test(txt), "نافذة التأكيد بتعرض 1,000 والمستحق 310 والفرق 690");
  await p.screenshot({ path: `${OUT}stage14-pay-confirm.png` });
  await confirmBox.locator(".modal__foot .btn--ghost").click(); // تراجع
  await p.waitForTimeout(300);
  check(await p.locator('.modal.is-open input[name="amount"]').count() === 1, "التراجع بيرجّع لنافذة الدفعة بدون تسجيل");
  await p.fill('.modal input[name="amount"]', "1,000");
  await p.click(".modal >> text=تسجيل الدفعة");
  await p.waitForSelector("text=تأكيد مبلغ الدفعة");
  await p.locator('.modal.is-open:has-text("تأكيد مبلغ الدفعة") .modal__foot .btn--primary').click();
  await p.waitForTimeout(2500);
  const pays = await call(`/rest/v1/payments?customer_id=eq.${payC}&select=amount`, bossA, null, "GET");
  check(pays.data?.length === 1 && Number(pays.data[0].amount) === 1000, `انحفظت دفعة 1000 ₪ (${JSON.stringify(pays.data)})`);
  await ctx.close();
}

check(errors.length === 0, `بدون أخطاء JS ${errors.join(" | ")}`);
await browser.close();
if (fails.filter(Boolean).length) { console.log(`❌ ${fails.length} فشل`); process.exit(1); }
console.log("✅ المرحلة 14 نجحت");
