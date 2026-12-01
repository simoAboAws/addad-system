// المرحلة 16: زر تفعيل / إيقاف الحد الأدنى، وإلغاؤه عن قراءات الدورة الحالية بالاستهلاك الفعلي
//   CHROMIUM=... node stage16-e2e.mjs   → صور بـ dev/out/stage16-*.png
import { chromium, devices } from "playwright";
import fs from "node:fs";
import { randomUUID } from "node:crypto";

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
const rpc = (tok, fn, args) => call(`/rest/v1/rpc/${fn}`, tok, args);
const get = async (tok, q) => (await call(`/rest/v1/${q}`, tok, null, "GET")).data ?? [];

// ---------- شركة: سعر الكيلو 2، الحد الأدنى 0.7 كيلو = 25 ₪ ----------
const stamp = Date.now().toString(36);
const boss = `mboss${stamp}`;
const dev = await token("admin", "devpass123");
check((await call("/functions/v1/admin-users", dev, { action: "create_company", company: { name: "تجربة الحد الأدنى" }, admin: { username: boss, password: "boss12345", full_name: "المدير" } })).status === 200, "إنشاء الشركة");
const bossTok = await token(boss, "boss12345");
await rpc(bossTok, "update_settings", { p: { price_general: 2, min_kwh: 0.7, min_amount: 25 } });
const ids = {};
for (const [i, name] of ["أمجد", "باسل", "جمال", "دانة"].entries()) {
  ids[name] = (await rpc(bossTok, "save_customer", { p: { name, initial_reading: 100, route_order: i + 1 } })).data.customer.id;
}
const cy = (await rpc(bossTok, "open_cycle", {})).data.cycle;
// قراءات الأسبوع (عطل بالمولد): أمجد 0.5 كيلو، باسل 0 كيلو ← حد أدنى 25 ₪. جمال 10 كيلو ← 20 ₪
for (const [name, v] of [["أمجد", 100.5], ["باسل", 100], ["جمال", 110]]) {
  await rpc(bossTok, "submit_reading", { p_client_uuid: randomUUID(), p_customer: ids[name], p_cycle: cy.id, p_value: v });
}
const fin = async (name) => Number((await get(bossTok, `readings?select=final_amount&customer_id=eq.${ids[name]}`))[0]?.final_amount);
const bal = async (name) => Number((await get(bossTok, `customer_overview?select=balance&id=eq.${ids[name]}`))[0]?.balance);
check(await fin("أمجد") === 25 && await fin("باسل") === 25 && await fin("جمال") === 20, "قبل: أمجد وباسل 25 ₪ (حد أدنى)، وجمال 20 ₪");
const before = { a: await bal("أمجد"), b: await bal("باسل"), c: await bal("جمال") };

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const errors = [];
const p = await (await browser.newContext({ ...devices["iPhone 13"], locale: "ar", serviceWorkers: "block" })).newPage();
p.on("pageerror", (e) => errors.push(e.message));
await p.goto(SITE);
await p.fill('input[name="username"]', boss);
await p.fill('input[name="password"]', "boss12345");
await p.click('button[type="submit"]');
await p.waitForSelector(".shell .page");

// ---------- إيقاف الحد الأدنى من الإعدادات ----------
await p.evaluate(() => { location.hash = "#/settings"; });
await p.waitForSelector(".min-toggle");
check(await p.isChecked('.min-toggle input[name="min_enabled"]'), "الحد الأدنى مفعّل افتراضياً");
await p.screenshot({ path: `${OUT}stage16-1-on.png` });
await p.click(".min-toggle .toggle");
await p.waitForSelector(".modal.is-open");
check((await p.textContent(".modal.is-open")).includes("إيقاف الحد الأدنى"), "تأكيد الإيقاف");
await p.click('.modal.is-open .modal__foot button:has-text("إيقاف")');
// بعد الإيقاف: عرض قراءات الدورة الحالية
await p.waitForSelector('.modal.is-open .modal__title:has-text("قراءات الدورة")', { timeout: 10000 });
const waive = await p.textContent(".modal.is-open");
check(waive.includes("يوجد 2 قراءة") && waive.includes("49"), `المعاينة: قراءتين، والفرق 49 ₪ (${waive.replace(/\s+/g, " ").slice(0, 140)})`);
await p.screenshot({ path: `${OUT}stage16-2-waive.png` });
await p.click('.modal.is-open .modal__foot button:has-text("إلغاء الحد الأدنى عنها")');
await p.waitForTimeout(1500);
check(await fin("أمجد") === 1 && await fin("باسل") === 0, "بعد الإلغاء: أمجد 1 ₪ (0.5 × 2)، وباسل 0 ₪");
check(await fin("جمال") === 20, "جمال (فوق الحد) ما تغيّر: 20 ₪");
check(before.a - await bal("أمجد") === 24 && before.b - await bal("باسل") === 25 && before.c === await bal("جمال"), "الأرصدة: نزل 24 ₪ من أمجد و25 ₪ من باسل، وجمال ما تغيّر");
check(!(await p.isChecked('.min-toggle input[name="min_enabled"]')) && (await p.textContent(".callout")).includes("موقوف"), "الإعدادات: الحد الأدنى موقوف");
await p.screenshot({ path: `${OUT}stage16-3-off.png`, fullPage: false });

// كشف حساب أمجد فيه التسوية
await p.evaluate((id) => { location.hash = `#/customer/${id}`; }, ids["أمجد"]);
await p.waitForSelector(".detail__body");
await p.waitForTimeout(800);
check((await p.textContent(".detail__body")).includes("تسوية إلغاء الحد الأدنى"), "كشف الحساب: «تسوية إلغاء الحد الأدنى»");
await p.screenshot({ path: `${OUT}stage16-4-ledger.png` });

// ---------- قراءة جديدة والحد الأدنى موقوف ----------
await p.evaluate((id) => { location.hash = `#/round/${id}`; }, ids["دانة"]);
await p.waitForSelector(".numpad");
for (const ch of "100.3") await p.click(`.numpad__key[aria-label="${ch}"]`);
const bill = await p.textContent(".round__bill");
check(bill.includes("الحد الأدنى موقوف") && !bill.includes("يُطبَّق الحد الأدنى") && bill.includes("1 ₪"), "الجولة: 0.3 كيلو = 1 ₪ مع ملاحظة «الحد الأدنى موقوف»");
await p.screenshot({ path: `${OUT}stage16-5-round.png` });
await p.click(".round__save");
await p.waitForTimeout(2000);
check(await fin("دانة") === 1, "السيرفر: فاتورة دانة 1 ₪ بدون حد أدنى");

// ---------- إعادة التفعيل ----------
await p.evaluate(() => { location.hash = "#/settings"; });
await p.waitForSelector(".min-toggle");
await p.click(".min-toggle .toggle");
await p.click('.modal.is-open .modal__foot button:has-text("تفعيل")');
await p.waitForTimeout(1000);
const st = (await get(bossTok, "company_settings?select=min_enabled"))[0];
check(st?.min_enabled === true, "إعادة التفعيل انحفظت");

await browser.close();
if (errors.length) { console.log("أخطاء:"); errors.forEach((e) => console.log("  " + e)); }
console.log(fails.length || errors.length ? `\n❌ ${fails.length} فشل` : "\n✅ كل فحوصات المرحلة 16 نجحت");
process.exit(fails.length || errors.length ? 1 : 0);
