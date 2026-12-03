// المرحلة 13: إعادة الضبط مع جولة قراءات افتتاحية (مع وبدون نت، ومنع التكرار)، تعديل قراءة البداية، والدين السابق
//   CHROMIUM=... node stage13-e2e.mjs   → صور بـ dev/out/stage13-*.png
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

// ---------- شركة فيها قراءات غلط من «الكشف القديم» ----------
const stamp = Date.now().toString(36);
const boss = `oboss${stamp}`, staff = `ostaff${stamp}`;
const COMPANY = "تجربة الجولة الافتتاحية";
const dev = await token("admin", "devpass123");
check((await call("/functions/v1/admin-users", dev, { action: "create_company", company: { name: COMPANY }, admin: { username: boss, password: "boss12345", full_name: "المدير" } })).status === 200, "إنشاء الشركة");
const bossTok = await token(boss, "boss12345");
await call("/functions/v1/admin-users", bossTok, { action: "create_user", username: staff, password: "staff12345", full_name: "سامي القارئ" });
const staffTok = await token(staff, "staff12345");
await rpc(bossTok, "update_settings", { p: { price_general: 1 } });
const ids = {};
for (const [i, name] of ["أمجد", "باسل", "جمال"].entries()) {
  ids[name] = (await rpc(bossTok, "save_customer", { p: { name, phone: `05990000${i}1`, initial_reading: 100, route_order: i + 1, panel: "2" } })).data.customer.id;
}
const cy = (await rpc(bossTok, "open_cycle", {})).data.cycle;
for (const name of Object.keys(ids)) await rpc(bossTok, "submit_reading", { p_client_uuid: randomUUID(), p_customer: ids[name], p_cycle: cy.id, p_value: 500 }); // قراءات غلط

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const errors = [];
const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "ar", serviceWorkers: "block", acceptDownloads: true });
const p = await ctx.newPage();
p.on("pageerror", (e) => errors.push(e.message));
await p.goto(SITE);
await p.fill('input[name="username"]', boss);
await p.fill('input[name="password"]', "boss12345");
await p.click('button[type="submit"]');
await p.waitForSelector(".shell .page");

// ---------- إعادة الضبط مع الجولة الافتتاحية ----------
await p.evaluate(() => { location.hash = "#/settings"; });
await p.click("text=إعادة ضبط البيانات");
await p.waitForSelector(".modal.is-open .msg-stats");
check(await p.isChecked('.modal.is-open input[name="opening"]'), "خيار الجولة الافتتاحية مفعّل افتراضياً");
await p.fill('.modal.is-open input[aria-label="اسم الشركة للتأكيد"]', COMPANY);
await p.screenshot({ path: `${OUT}stage13-1-reset.png` });
await Promise.all([p.waitForEvent("download", { timeout: 20000 }).catch(() => null), p.click(".modal.is-open .modal__foot .btn--danger")]);
await p.waitForSelector(".round__intro", { timeout: 20000 });
check((await p.textContent(".round__progress-row")).includes("الجولة الافتتاحية") && (await p.textContent(".round__progress-row")).includes("0/3"), "انتقل لجولة القراءات الافتتاحية (0/3)");
check(!(await p.$(".round__bill .bill-line--total")), "ما في فاتورة بالجولة الافتتاحية");
check((await p.textContent(".round__prev")).includes("500"), "القراءة القديمة (الغلط) ظاهرة للمقارنة");
await p.screenshot({ path: `${OUT}stage13-2-opening.png` });

// أمجد: القراءة الحقيقية 312.5 (مع إنترنت)
check((await p.textContent(".round__name")).includes("أمجد"), "أول مشترك: أمجد");
for (const ch of "312.5") await p.click(`.numpad__key[aria-label="${ch}"]`);
check((await p.textContent(".round__bill")).includes("الفرق"), "بيعرض الفرق عن القراءة القديمة");
await p.click(".round__save");
await p.waitForTimeout(1500);

// باسل: بدون إنترنت، بتنحفظ بصندوق الصادر وبتتزامن لما يرجع النت
await ctx.setOffline(true);
check((await p.textContent(".round__name")).includes("باسل"), "التالي: باسل");
for (const ch of "280") await p.click(`.numpad__key[aria-label="${ch}"]`);
await p.click(".round__save");
await p.waitForTimeout(600);
check((await get(bossTok, `customers?select=opening_read_at&id=eq.${ids["باسل"]}`))[0]?.opening_read_at === null, "بدون نت: القراءة لسا ما وصلت السيرفر");
await p.screenshot({ path: `${OUT}stage13-3-offline.png` });
await ctx.setOffline(false);
await p.evaluate(() => window.dispatchEvent(new Event("online")));
await p.waitForTimeout(3000);
const bas = (await get(bossTok, `customers?select=initial_reading,opening_read_at&id=eq.${ids["باسل"]}`))[0];
check(Number(bas?.initial_reading) === 280 && !!bas?.opening_read_at, `رجع النت: قراءة باسل وصلت (${bas?.initial_reading})`);

// جمال: الموظف سجّلها أول، والمدير بيشوف «تمت القراءة» وما بينحفظ إشي
check((await rpc(staffTok, "submit_opening_reading", { p_customer: ids["جمال"], p_value: 150 })).data?.status === "ok", "الموظف سجّل قراءة جمال الافتتاحية");
check((await p.textContent(".round__name")).includes("جمال"), "التالي: جمال");
for (const ch of "160") await p.click(`.numpad__key[aria-label="${ch}"]`);
await p.click(".round__save");
await p.waitForSelector(".modal.is-open");
const warn = await p.textContent(".modal.is-open");
check(warn.includes("سامي القارئ") && warn.includes("150"), "تنبيه: قرأه سامي القارئ (150)");
await p.click('.modal.is-open .modal__foot button:has-text("حسناً")');
await p.waitForTimeout(600);
check((await p.textContent(".round__done")).includes("بواسطة سامي القارئ"), "الشاشة: سُجّلت بواسطة سامي القارئ");
await p.screenshot({ path: `${OUT}stage13-4-dup.png` });
check(Number((await get(bossTok, `customers?select=initial_reading&id=eq.${ids["جمال"]}`))[0]?.initial_reading) === 150, "السيرفر: قراءة جمال 150 (الأولى بس)");

// الموظف التاني نفسه (تكرار بدون نت): رقم مختلف ← تعارض للمدير
check((await rpc(staffTok, "submit_opening_reading", { p_customer: ids["أمجد"], p_value: 999 })).data?.status === "conflict", "قراءة ثانية مختلفة لأمجد ← تعارض وما بتنحفظ");

// ---------- المدير: تعديل قراءة البداية + الدين السابق ----------
await p.evaluate((id) => { location.hash = `#/customer/${id}`; }, ids["أمجد"]);
await p.waitForSelector(".detail");
await p.click('button[aria-label="إجراءات أخرى"]');
await p.click(".modal.is-open >> text=تعديل قراءة البداية");
await p.fill('.modal.is-open input[name="value"]', "313");
await p.fill('.modal.is-open textarea[name="reason"]', "تصحيح بعد المراجعة");
await p.click('.modal.is-open .modal__foot button:has-text("حفظ")');
await p.waitForSelector(".modal", { state: "detached" });
check(Number((await get(bossTok, `customers?select=initial_reading&id=eq.${ids["أمجد"]}`))[0]?.initial_reading) === 313, "المدير عدّل قراءة البداية لأمجد (313)");
await p.click('button[aria-label="إجراءات أخرى"]');
await p.click(".modal.is-open >> text=إضافة دين سابق");
await p.fill('.modal.is-open input[name="amount"]', "120");
await p.fill('.modal.is-open input[name="note"]', "دين قبل التطبيق");
await p.screenshot({ path: `${OUT}stage13-5-debt.png` });
await p.click('.modal.is-open .modal__foot button:has-text("حفظ")');
await p.waitForSelector(".modal", { state: "detached" });
await p.waitForTimeout(800);
check((await p.textContent(".balance-card")).includes("120"), "الرصيد صار 120");
check((await p.textContent(".detail__body")).includes("دين قبل التطبيق"), "الدين ظاهر بكشف الحركات");
// تصحيح 20
await p.click('button[aria-label="إجراءات أخرى"]');
await p.click(".modal.is-open >> text=إضافة دين سابق");
await p.selectOption('.modal.is-open select[name="kind"]', "fix");
await p.fill('.modal.is-open input[name="amount"]', "20");
await p.click('.modal.is-open .modal__foot button:has-text("حفظ")');
await p.waitForSelector(".modal", { state: "detached" });
const bal = (await get(bossTok, `customer_overview?select=balance&id=eq.${ids["أمجد"]}`))[0];
check(Number(bal?.balance) === 100, `بعد التصحيح: 100 (${bal?.balance})`);
await p.screenshot({ path: `${OUT}stage13-6-detail.png` });

// ---------- إنهاء الجولة وبدء الدورة: الفاتورة من القراءة الحقيقية ----------
await p.evaluate(() => { location.hash = "#/"; });
await p.waitForSelector(".cycle-bar");
check((await p.textContent(".cycle-bar")).includes("3/3"), "الرئيسية: القراءات الافتتاحية 3/3");
await p.screenshot({ path: `${OUT}stage13-7-dashboard.png` });
await p.click(".cycle-bar >> text=إنهاء الجولة الافتتاحية");
await p.click('.modal.is-open .modal__foot button:has-text("إنهاء الجولة")');
await p.waitForTimeout(1200);
await p.click(".cycle-bar >> text=بدء الدورة");
await p.waitForSelector(".modal.is-open");
check((await p.textContent(".modal.is-open")).includes("بدء الدورة 2"), "بعد الإنهاء: بدء الدورة 2");
await p.click(".modal.is-open >> text=بدء الدورة 2");
await p.waitForTimeout(1000);
await p.evaluate((id) => { location.hash = `#/round/${id}`; }, ids["أمجد"]);
await p.waitForSelector(".numpad");
check((await p.textContent(".round__prev")).includes("313"), "الدورة 2: القراءة السابقة لأمجد = 313");
for (const ch of "333") await p.click(`.numpad__key[aria-label="${ch}"]`);
check((await p.textContent(".round__bill")).includes("20 ₪"), "الفاتورة: 20 كيلو × 1 = 20 ₪");

await browser.close();
if (errors.length) { console.log("أخطاء:"); errors.forEach((e) => console.log("  " + e)); }
console.log(fails.length || errors.length ? `\n❌ ${fails.length} فشل` : "\n✅ كل فحوصات المرحلة 13 نجحت");
process.exit(fails.length || errors.length ? 1 : 0);
