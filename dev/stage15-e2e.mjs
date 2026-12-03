// المرحلة 15 (سهولة الاستخدام والدقة بعد فحص 28/11): مين عليه مستحقات، البحث بالهمزة، الاستيراد (آلاف وCSV)،
// القراءة المتأخرة بعد دورة جديدة، وقت قبض الدفعة، رقم الجوال، وتنبيه معاينة الرسائل
//   CHROMIUM=... node stage15-e2e.mjs   → صور بـ dev/out/stage15-*.png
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
  let data = null; try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: r.status, data };
}
const rpc = (tok, fn, args) => call(`/rest/v1/rpc/${fn}`, tok, args);
const get = async (tok, q) => (await call(`/rest/v1/${q}`, tok, null, "GET")).data ?? [];

const stamp = Date.now().toString(36);
const boss = `pboss${stamp}`, staff = `pstaff${stamp}`;
const dev = await token("admin", "devpass123");
check((await call("/functions/v1/admin-users", dev, { action: "create_company", company: { name: `تجربة المرحلة 15 ${stamp}` }, admin: { username: boss, password: "boss12345", full_name: "المدير" } })).status === 200, "إنشاء الشركة");
const bossTok = await token(boss, "boss12345");
await call("/functions/v1/admin-users", bossTok, { action: "create_user", username: staff, password: "staff12345", full_name: "سامي القارئ" });
const staffTok = await token(staff, "staff12345");
await rpc(bossTok, "update_settings", { p: { price_general: 1 } });
const ids = {};
for (const [i, name] of ["أبو سامر الفرا", "إبراهيم مصطفى النجار", "خالد عيسى"].entries()) {
  ids[name] = (await rpc(bossTok, "save_customer", { p: { name, phone: `05990000${i}1`, initial_reading: 100, route_order: i + 1, opening_balance: i === 2 ? 0 : 40, charge_fee: i !== 2 } })).data.customer.id;
}

// ---------- 1) قراءة متأخرة: انسجّلت بدون نت للدورة 1 ووصلت بعد بدء الدورة 2 ----------
const cy1 = (await rpc(bossTok, "open_cycle", {})).data.cycle;
const cy2 = (await rpc(bossTok, "open_cycle", {})).data.cycle;
const lateUuid = randomUUID();
const late = await rpc(staffTok, "submit_reading", { p_client_uuid: lateUuid, p_customer: ids["خالد عيسى"], p_cycle: cy1.id, p_value: 130 });
check(late.status === 200 && late.data?.status === "late" && late.data?.cycle === cy1.number, `القراءة المتأخرة ما بتفشل، بترجع late (${JSON.stringify(late.data)})`);
const notes = await get(bossTok, `notifications?select=title,body,data&kind=eq.conflict&order=created_at.desc&limit=1`);
check(notes[0]?.title?.includes("قراءة متأخرة") && notes[0]?.body?.includes("130"), `المدير وصله إشعار بالقراءة المتأخرة (${notes[0]?.title})`);
check((await get(bossTok, `readings?select=id&customer_id=eq.${ids["خالد عيسى"]}`)).length === 0, "ما انحفظت بدورة مغلقة");
// قراءة انحفظت قبل الإغلاق وانبعتت مرة ثانية = تكرار مش خطأ
const okUuid = randomUUID();
await rpc(staffTok, "submit_reading", { p_client_uuid: okUuid, p_customer: ids["أبو سامر الفرا"], p_cycle: cy2.id, p_value: 110 });
await rpc(bossTok, "open_cycle", {});
const again = await rpc(staffTok, "submit_reading", { p_client_uuid: okUuid, p_customer: ids["أبو سامر الفرا"], p_cycle: cy2.id, p_value: 110 });
check(again.data?.status === "duplicate", `إعادة إرسال قراءة محفوظة بعد إغلاق دورتها = تكرار (${again.data?.status})`);

// ---------- 2) وقت القبض: الدفعة بدون نت بتنحسب بوقت القبض ----------
const paidAt = new Date(Date.now() - 3 * 3600e3).toISOString();
const pay = await rpc(bossTok, "record_payment", { p_client_uuid: randomUUID(), p_customer: ids["إبراهيم مصطفى النجار"], p_amount: 10, p_method: "cash", p_paid_at: paidAt });
check(pay.data?.status === "ok" && Math.abs(new Date(pay.data.payment.created_at) - new Date(paidAt)) < 2000, `الدفعة بوقت القبض (${pay.data?.payment?.created_at})`);
const future = await rpc(bossTok, "record_payment", { p_client_uuid: randomUUID(), p_customer: ids["إبراهيم مصطفى النجار"], p_amount: 1, p_method: "cash", p_paid_at: "2099-01-01T00:00:00Z" });
check(new Date(future.data?.payment?.created_at) <= new Date(), "وقت بالمستقبل بيصير هلأ");
const old = await rpc(bossTok, "record_payment", { p_client_uuid: randomUUID(), p_customer: ids["إبراهيم مصطفى النجار"], p_amount: 1, p_method: "cash" });
check(old.data?.status === "ok", "بدون p_paid_at (نسخة قديمة من التطبيق) شغّال");

// ---------- الواجهة ----------
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const errors = [];
const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "ar", serviceWorkers: "block" });
const p = await ctx.newPage();
p.on("pageerror", (e) => errors.push(e.message));
await p.goto(SITE);
await p.fill('input[name="username"]', boss);
await p.fill('input[name="password"]', "boss12345");
await p.click('button[type="submit"]');
await p.waitForSelector(".shell .page");

// 3) مربع «مجموع الديون» بيفتح قائمة «عليه مستحقات» مرتبة بالأعلى
await p.waitForSelector("a.stat-card--link");
await p.screenshot({ path: `${OUT}stage15-dashboard.png` });
check(await p.locator(".late-note, .dash-quiet").count() >= 1, "المتأخرون ظاهرين (بطاقة أو سطر «لا يوجد»)");
await p.click("a.stat-card--link");
await p.waitForSelector('[role="radiogroup"][aria-label="تصفية حسب الحالة"]');
await p.waitForTimeout(400);
check(await p.getAttribute('[role="radiogroup"][aria-label="تصفية حسب الحالة"] [aria-checked="true"]', "data-filter") === "debt", "الفلتر «عليه مستحقات» مختار");
const body = await p.locator(".page").innerText();
check(body.includes("أبو سامر الفرا") && body.includes("إبراهيم مصطفى النجار") && !body.includes("خالد عيسى"), "القائمة فيها بس اللي عليهم مستحقات");
await p.screenshot({ path: `${OUT}stage15-debt-list.png` });

// 4) البحث بدون همزة وبأي ترتيب
await p.click('[role="radiogroup"][aria-label="تصفية حسب الحالة"] [data-filter="all"]');
const search = p.locator('.page input[type="search"], .page input[placeholder*="بحث"]').first();
for (const [q, want, not] of [["ابو سامر", "أبو سامر الفرا", "خالد"], ["الفرا ابو", "أبو سامر الفرا", "خالد"], ["ابراهيم مصطفي", "إبراهيم مصطفى النجار", "خالد"]]) {
  await search.fill(q);
  await p.waitForTimeout(500);
  const t = await p.locator(".page").innerText();
  check(t.includes(want) && !t.includes(not), `البحث «${q}» بيلاقي «${want}»`);
}
await search.fill("");

// 5) رقم الجوال الناقص بينرفض
await p.evaluate(() => { location.hash = "#/customers"; });
await p.click("button.fab");
await p.waitForSelector(".modal.is-open");
await p.fill('.modal input[name="name"]', "مشترك تجربة الجوال");
await p.fill('.modal input[name="phone"]', "059912");
await p.click(".modal.is-open .modal__foot .btn--primary");
await p.waitForTimeout(300);
check((await p.locator(".modal.is-open .field__error").innerText()).includes("رقم الجوال غير صحيح"), "«059912» بيطلّع خطأ رقم الجوال");
await p.fill('.modal input[name="phone"]', "+970 599 123 456");
await p.click(".modal.is-open .modal__foot .btn--primary");
await p.waitForTimeout(2500);
const added = await get(bossTok, `customers?select=phone&name=eq.${encodeURIComponent("مشترك تجربة الجوال")}`);
check(added[0]?.phone === "0599123456", `«+970 599 123 456» انحفظ 0599123456 (${added[0]?.phone})`);

// 6) معاينة الرسائل بتنبّه بعدد اللي ما انقرأوا
await rpc(bossTok, "submit_reading", { p_client_uuid: randomUUID(), p_customer: ids["خالد عيسى"], p_cycle: (await get(bossTok, "cycles?select=id&order=number.desc&limit=1"))[0].id, p_value: 150 });
await p.evaluate(() => { location.hash = "#/messages"; });
await p.reload();
await p.waitForSelector("text=معاينة وإرسال رسائل الدورة");
await p.click("text=معاينة وإرسال رسائل الدورة");
await p.waitForSelector(".modal.is-open .sms-preview");
const prev = await p.locator(".modal.is-open").innerText();
check(/لم تُسجَّل قراءات 3 من أصل 4/.test(prev), `تنبيه المعاينة: 3 من 4 بلا قراءة (${prev.match(/لم تُسجَّل قراءات[^.]*/)?.[0]})`);
await p.screenshot({ path: `${OUT}stage15-messages-warning.png` });
await p.locator(".modal.is-open .modal__foot .btn--ghost").click();

// 7) الاستيراد: «1,250» = 1250، وCSV بـ UTF-8 بدون BOM (زي Google Sheets)
const csv = "اسم المشترك,رقم الجوال,القراءة الحالية,المبلغ المستحق\nسليم عودة,0593000001,\"12,345\",\"1,250\"\nنادر حسن,0593000002,290.125,40\n";
const csvFile = `${OUT}stage15-import.csv`;
fs.writeFileSync(csvFile, Buffer.from(csv, "utf8"));
await p.evaluate(() => { location.hash = "#/settings"; });
await p.click("text=استيراد من ملف Excel");
await p.waitForSelector(".modal.is-open .importer__file", { state: "attached" });
await p.setInputFiles(".modal.is-open .importer__file", csvFile);
await p.waitForSelector(".importer__summary");
await p.waitForTimeout(300);
const imp = await p.locator(".modal.is-open").innerText();
check(imp.includes("سليم عودة") && imp.includes("نادر حسن"), "CSV بالعربي انقرأ صح (بدون تخريب الأسماء)");
check(imp.includes("12345") || imp.includes("12,345"), "القراءة «12,345» = 12345");
await p.screenshot({ path: `${OUT}stage15-import-csv.png` });
await p.click(".modal.is-open .importer__actions .btn--primary");
await p.waitForTimeout(500);
const confirm = p.locator('.modal.is-open:has-text("تأكيد الاستيراد") .modal__foot .btn--primary');
if (await confirm.count()) await confirm.click();
await p.waitForTimeout(3000);
const sel = (await get(bossTok, `customer_overview?select=name,balance,initial_reading&name=eq.${encodeURIComponent("سليم عودة")}`))[0];
check(Number(sel?.balance) === 1250 && Number(sel?.initial_reading) === 12345, `انحفظ: الدين 1250 والقراءة 12345 (${sel?.balance} / ${sel?.initial_reading})`);

check(errors.length === 0, `بدون أخطاء JS ${errors.join(" | ")}`);
await browser.close();
if (fails.length) { console.log(`❌ ${fails.length} فشل`); process.exit(1); }
console.log("✅ المرحلة 15 نجحت");
