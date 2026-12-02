// المرحلة 12: الطبلونات، منع قراءة نفس المشترك من موظفين، إعادة ضبط بيانات الشركة
//   CHROMIUM=... node stage12-e2e.mjs   → صور بـ dev/out/stage12-*.png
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

// ---------- شركة + مدير + موظف + 4 مشتركين + دورة ----------
const stamp = Date.now().toString(36);
const boss = `pboss${stamp}`, staff = `pstaff${stamp}`;
const COMPANY = "تجربة الطبلونات";
const dev = await token("admin", "devpass123");
check((await call("/functions/v1/admin-users", dev, { action: "create_company", company: { name: COMPANY }, admin: { username: boss, password: "boss12345", full_name: "مدير" } })).status === 200, "إنشاء الشركة");
const bossTok = await token(boss, "boss12345");
check((await call("/functions/v1/admin-users", bossTok, { action: "create_user", username: staff, password: "staff12345", full_name: "سامي القارئ" })).status === 200, "إنشاء الموظف");
const staffTok = await token(staff, "staff12345");
await rpc(bossTok, "update_settings", { p: { price_general: 1 } });
const ids = {};
for (const [i, name] of ["أمجد", "باسل", "جمال", "دانة"].entries()) {
  const r = await rpc(bossTok, "save_customer", { p: { name, initial_reading: 100, route_order: i + 1 } });
  ids[name] = r.data.customer.id;
}
const cycle = (await rpc(bossTok, "open_cycle", {})).data.cycle;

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

// ---------- توزيع الطبلونات ----------
await p.evaluate(() => { location.hash = "#/customers"; });
await p.waitForSelector(".ccard");
await p.click('button[aria-label="خيارات القائمة"]');
await p.waitForSelector(".modal.is-open .list-menu");
check(await p.locator(".modal.is-open select[aria-label='الطبلون']").count() === 0, "اختيار الطبلون مش ظاهر لما ما في طبلونات");
await p.click(".modal.is-open >> text=توزيع الطبلونات");
await p.waitForSelector(".modal.is-open .panel-pick");
await p.fill('.modal.is-open input[name="panel"]', "١");  // أرقام عربية بتتحوّل
await p.check('.modal.is-open input[aria-label="باسل"]');
await p.check('.modal.is-open input[aria-label="دانة"]');
await p.screenshot({ path: `${OUT}stage12-1-assign.png` });
await p.click('.modal.is-open .modal__foot button:has-text("حفظ")');
await p.waitForSelector(".modal", { state: "detached" });
await p.waitForTimeout(500);
const srv = (await call(`/rest/v1/customers?select=name,panel&order=name`, bossTok, null, "GET")).data ?? [];
check(srv.filter((c) => c.panel === "1").map((c) => c.name).join(",") === "باسل,دانة", `السيرفر: باسل ودانة على طبلون 1 (${JSON.stringify(srv)})`);
await p.click('button[aria-label="خيارات القائمة"]');
await p.selectOption(".modal.is-open select[aria-label='الطبلون']", "1");
await p.waitForSelector(".modal", { state: "detached" });
await p.waitForTimeout(300);
const names = await p.$$eval(".ccard__name", (n) => n.map((x) => x.textContent));
check(names.length === 2 && names.join().includes("باسل") && names.join().includes("دانة"), `فلتر الطبلون بالقائمة (${names.join("، ")})`);
check((await p.textContent(".ccard")).includes("طبلون 1"), "رقم الطبلون ظاهر على البطاقة");
await p.screenshot({ path: `${OUT}stage12-2-filter.png` });

// ---------- جولة القراءة بطبلون 1 ----------
await p.evaluate(() => { location.hash = "#/round"; });
await p.waitForSelector(".round__panel");
await p.selectOption(".round__panel", "1");
await p.waitForTimeout(300);
check((await p.textContent(".round__name")).includes("باسل"), "أول مشترك بالطبلون: باسل");
check((await p.textContent(".round__progress-row")).includes("0/2"), "التقدم محسوب على الطبلون (0/2)");
await p.screenshot({ path: `${OUT}stage12-3-round-panel.png` });

// ---------- موظف ثاني قرأ باسل قبل ما المدير يحفظ ----------
const sr = await rpc(staffTok, "submit_reading", { p_client_uuid: randomUUID(), p_customer: ids["باسل"], p_cycle: cycle.id, p_value: 150 });
check(sr.status === 200, "الموظف سجّل قراءة باسل");
for (const ch of "160") await p.click(`.numpad__key[aria-label="${ch}"]`);
await p.click(".round__save");
await p.waitForSelector(".modal.is-open");
const warn = await p.textContent(".modal.is-open");
check(warn.includes("سامي القارئ") && warn.includes("150") && warn.includes("لم تُحفظ"), `تنبيه: قرأه سامي القارئ بقيمة 150 (${warn.replace(/\s+/g, " ").slice(0, 160)})`);
await p.screenshot({ path: `${OUT}stage12-4-duplicate.png` });
await p.click('.modal.is-open .modal__foot button:has-text("حسناً")');
await p.waitForTimeout(800);
check((await p.textContent(".round__done")).includes("بواسطة سامي القارئ"), "الشاشة صارت: تمت القراءة بواسطة سامي القارئ");
await p.screenshot({ path: `${OUT}stage12-5-read-by.png` });
const rr = (await call(`/rest/v1/readings?select=value&customer_id=eq.${ids["باسل"]}`, bossTok, null, "GET")).data ?? [];
await p.waitForTimeout(1500); // صندوق الصادر فاضي، ما في قراءة ثانية
const rr2 = (await call(`/rest/v1/readings?select=value&customer_id=eq.${ids["باسل"]}`, bossTok, null, "GET")).data ?? [];
check(rr.length === 1 && rr2.length === 1 && Number(rr2[0].value) === 150, "السيرفر: قراءة واحدة بس (150)");

// المدير يقرأ دانة عادي
await p.waitForSelector(".round__name");
if (!(await p.textContent(".round__name")).includes("دانة")) await p.click(".round__save");
for (const ch of "175.5") await p.click(`.numpad__key[aria-label="${ch}"]`);
await p.click(".round__save");
await p.waitForTimeout(2000);

// ---------- إعادة ضبط البيانات ----------
await p.evaluate(() => { location.hash = "#/settings"; });
await p.click("text=إعادة ضبط البيانات");
await p.waitForSelector(".modal.is-open .msg-stats");
const go = '.modal.is-open .modal__foot .btn--danger';
check(await p.isDisabled(go), "زر إعادة الضبط معطّل قبل كتابة الاسم");
await p.fill('.modal.is-open input[aria-label="اسم الشركة للتأكيد"]', COMPANY);
// إعادة ضبط عادية بدون جولة افتتاحية (الجولة بتنفحص بـ stage13-e2e)
await p.click('.modal.is-open .toggle:has(input[name="opening"])');
await p.screenshot({ path: `${OUT}stage12-6-reset.png` });
const [dl] = await Promise.all([p.waitForEvent("download", { timeout: 20000 }).catch(() => null), p.click(go)]);
check(!!dl, "نسخة احتياطية انتنزلت قبل إعادة الضبط");
await p.waitForSelector(".modal", { state: "detached", timeout: 20000 });
await p.waitForTimeout(800);
const left = (await call(`/rest/v1/customer_overview?select=name,initial_reading,balance,panel&order=name`, bossTok, null, "GET")).data ?? [];
const by = Object.fromEntries(left.map((c) => [c.name, c]));
const readings = (await call(`/rest/v1/readings?select=id`, bossTok, null, "GET")).data ?? [];
const cycles = (await call(`/rest/v1/cycles?select=id`, bossTok, null, "GET")).data ?? [];
check(left.length === 4 && readings.length === 0 && cycles.length === 0, `المشتركون باقين (${left.length})، والقراءات والدورات انحذفت`);
check(Number(by["باسل"]?.initial_reading) === 150 && Number(by["دانة"]?.initial_reading) === 175.5 && Number(by["أمجد"]?.initial_reading) === 100,
  `آخر قراءة صارت القراءة الأولى (${by["باسل"]?.initial_reading} / ${by["دانة"]?.initial_reading})`);
check(left.every((c) => Number(c.balance) === 0) && by["باسل"]?.panel === "1", "الأرصدة صفر والطبلون باقي");
await p.evaluate(() => { location.hash = "#/"; });
await p.waitForTimeout(500);
await p.click(".cycle-bar >> text=بدء الدورة");
await p.waitForSelector(".modal.is-open");
check((await p.textContent(".modal.is-open")).includes("بدء الدورة 2"), "ترقيم الدورات بيكمل: الدورة الجاية 2");
await p.screenshot({ path: `${OUT}stage12-7-after-reset.png` });

await browser.close();
if (errors.length) { console.log("أخطاء:"); errors.forEach((e) => console.log("  " + e)); }
console.log(fails.length || errors.length ? `\n❌ ${fails.length} فشل` : "\n✅ كل فحوصات المرحلة 12 نجحت");
process.exit(fails.length || errors.length ? 1 : 0);
