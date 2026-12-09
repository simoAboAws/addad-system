// المرحلة 20: تغيير العداد (#21). الرصيد والسجل القديم باقيين، والقراءة الجاية من العداد الجديد
//   CHROMIUM=... node stage20-e2e.mjs   → صور بـ dev/out/stage20-*.png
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
const boss = `mtr${stamp}`;
const dev = await token("admin", "devpass123");
check((await call("/functions/v1/admin-users", dev, { action: "create_company", company: { name: "تجربة تغيير العداد" }, admin: { username: boss, password: "boss12345", full_name: "المدير" } })).status === 200, "إنشاء الشركة");
const bossTok = await token(boss, "boss12345");
await rpc(bossTok, "update_settings", { p: { price_general: 2, min_kwh: 0.7, min_amount: 25, new_sub_fee: 0 } });
const ids = {};
for (const [i, [name, init]] of [["أمجد", 100], ["باسل", 200], ["جمال", 300]].entries()) {
  ids[name] = (await rpc(bossTok, "save_customer", { p: { name, initial_reading: init, route_order: i + 1, meter_no: `OLD-${i + 1}`, charge_fee: false } })).data.customer.id;
}
await rpc(bossTok, "add_opening_balance", { p_customer: ids["أمجد"], p_amount: 50, p_note: "دين سابق" });
const cy = (await rpc(bossTok, "open_cycle", {})).data.cycle;
await rpc(bossTok, "submit_reading", { p_client_uuid: randomUUID(), p_customer: ids["باسل"], p_cycle: cy.id, p_value: 210 });
const bal = async (name) => Number((await get(bossTok, `customer_overview?select=balance&id=eq.${ids[name]}`))[0]?.balance);
const ov = async (name) => (await get(bossTok, `customer_overview?select=prev_value,prev_new_meter,meter_no&id=eq.${ids[name]}`))[0];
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

async function openChange(name) {
  await p.evaluate((id) => { location.hash = `#/customer/${id}`; }, ids[name]);
  await p.waitForSelector(".detail__body");
  await p.waitForTimeout(600);
  await p.click('button[aria-label="إجراءات أخرى"]');
  await p.click(".modal.is-open >> text=تغيير العداد");
  await p.waitForSelector('.modal.is-open input[name="new_value"]');
}

// ---------- (أ) أمجد ما انقرأ هالدورة: آخر رقم على العداد القديم بيصير قراءة الدورة ----------
await openChange("أمجد");
await p.fill('.modal.is-open input[name="old_final"]', "112");
await p.fill('.modal.is-open input[name="meter_no"]', "NEW-1");
await p.fill('.modal.is-open textarea[name="reason"]', "تلف العداد القديم");
const hintA = await p.textContent(".modal.is-open");
check(hintA.includes("آخر قراءة مسجّلة 100") && hintA.includes("فاتورة عادية") && hintA.includes("12"), "النافذة: آخر قراءة 100، و112 بتصير قراءة الدورة (12 كيلو)");
await p.screenshot({ path: `${OUT}stage20-1-modal.png` });
await p.click('.modal.is-open .modal__foot button:has-text("تغيير العداد")');
await p.waitForSelector(".modal", { state: "detached" });
await p.waitForTimeout(800);
const ra = (await get(bossTok, `readings?select=value,previous_value,final_amount&customer_id=eq.${ids["أمجد"]}`))[0];
check(ra?.value == 112 && ra?.previous_value == 100 && ra?.final_amount == 24, `قراءة الدورة لأمجد 112 (من 100) بفاتورة 24 ₪`);
check(await bal("أمجد") === before.a + 24 && before.a === 50, "الدين السابق 50 باقي + فاتورة 24 = 74");
check((await ov("أمجد")).meter_no === "NEW-1", "رقم العداد صار NEW-1");
await p.click('.tabs__btn:has-text("القراءات")');
await p.waitForSelector(".readings__row--meter");
const tabA = await p.textContent(".detail__body");
check(tabA.includes("تغيير العداد") && tabA.includes("العداد الجديد يبدأ من 0") && tabA.includes("تلف العداد القديم") && tabA.includes("100 ← 112"), "تبويب القراءات: سطر «تغيير العداد» + القراءة القديمة باقية");
await p.screenshot({ path: `${OUT}stage20-2-history.png` });

// ---------- (ب) باسل انقرأ (210): الفرق 5 كيلو بقيد تسوية بدون حد أدنى ----------
await openChange("باسل");
await p.fill('.modal.is-open input[name="old_final"]', "205");
await p.click('.modal.is-open .modal__foot button:has-text("تغيير العداد")');
await p.waitForTimeout(500);
check((await p.textContent(".modal.is-open .field__error")).includes("أقل من آخر قراءة مسجّلة (210)"), "رفض قراءة أقل من 210");
await p.fill('.modal.is-open input[name="old_final"]', "215");
await p.fill('.modal.is-open input[name="new_value"]', "5");
check((await p.textContent(".modal.is-open")).includes("بقيد تسوية"), "النافذة: الفرق بقيد تسوية");
await p.click('.modal.is-open .modal__foot button:has-text("تغيير العداد")');
await p.waitForSelector(".modal", { state: "detached" });
await p.waitForTimeout(800);
check(await bal("باسل") === before.b + 10, `رصيد باسل زاد 10 ₪ (5 كيلو × 2)`);
check((await p.textContent(".detail__body")).includes("استهلاك العداد القديم"), "كشف الحركات: «استهلاك العداد القديم»");
await p.screenshot({ path: `${OUT}stage20-3-adjust.png` });

// ---------- (ج) جمال بدون قراءة أخيرة: الجولة بتبلّش من العداد الجديد ----------
await openChange("جمال");
await p.click('.modal.is-open .modal__foot button:has-text("تغيير العداد")');
await p.waitForSelector(".modal", { state: "detached" });
await p.waitForTimeout(500);
check(await bal("جمال") === before.c, "رصيد جمال ما تغيّر");
await p.evaluate((id) => { location.hash = `#/round/${id}`; }, ids["جمال"]);
await p.waitForSelector(".numpad");
const prevBox = await p.textContent(".round__prev");
check(prevBox.includes("قراءة بداية العداد الجديد") && prevBox.includes("0") && prevBox.includes("عداد جديد"), "الجولة: «قراءة بداية العداد الجديد» 0");
for (const ch of "3") await p.click(`.numpad__key[aria-label="${ch}"]`);
check((await p.textContent(".round__bill")).includes("6"), "معاينة الفاتورة: 3 كيلو = 6 ₪");
await p.screenshot({ path: `${OUT}stage20-4-round.png` });
await p.click(".round__save");
await p.waitForTimeout(2000);
const rc = (await get(bossTok, `readings?select=value,previous_value,consumption,final_amount&customer_id=eq.${ids["جمال"]}`))[0];
check(rc?.previous_value == 0 && rc?.consumption == 3 && rc?.final_amount == 6, "السيرفر: جمال من 0 ← 3 بفاتورة 6 ₪ (مش أقل من 300)");

// ---------- الدورة الجاية: أمجد وباسل من العداد الجديد ----------
await rpc(bossTok, "open_cycle", {});
const oa = await ov("أمجد"), ob = await ov("باسل"), oc = await ov("جمال");
check(oa.prev_value == 0 && oa.prev_new_meter && ob.prev_value == 5 && oc.prev_value == 3 && !oc.prev_new_meter, "الدورة الجاية: أمجد من 0، باسل من 5، جمال من 3");

await browser.close();
if (errors.length) { console.log("أخطاء:"); errors.forEach((e) => console.log("  " + e)); }
console.log(fails.length || errors.length ? `\n❌ ${fails.length} فشل` : "\n✅ كل فحوصات المرحلة 20 نجحت");
process.exit(fails.length || errors.length ? 1 : 0);
