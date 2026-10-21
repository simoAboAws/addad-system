// تجربة سجل أخطاء الأجهزة: خطأ على جوال المدير (بدون نت) ← بيوصل للوحة المطوّر لما يرجع النت
//   CHROMIUM=... node errors-e2e.mjs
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

const tokenOf = async (u, p) => (await (await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: KEY, "content-type": "application/json" }, body: JSON.stringify({ email: `${u}@addad.local`, password: p }) })).json()).access_token;
const stamp = Date.now().toString(36);
const boss = `eboss${stamp}`;
const dev = await tokenOf("admin", "devpass123");
const r = await fetch(`${API}/functions/v1/admin-users`, { method: "POST", headers: { apikey: KEY, authorization: `Bearer ${dev}`, "content-type": "application/json" },
  body: JSON.stringify({ action: "create_company", company: { name: "شركة الأخطاء" }, admin: { username: boss, password: "boss12345", full_name: "مدير" } }) });
check(r.status === 200, "إنشاء شركة");

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
async function login(dev, u, pw) {
  const ctx = await browser.newContext({ ...dev, locale: "ar" });
  const p = await ctx.newPage();
  await p.goto(SITE);
  await p.fill('input[name="username"]', u);
  await p.fill('input[name="password"]', pw);
  await p.click('button[type="submit"]');
  await p.waitForSelector(".shell .page", { timeout: 15000 });
  return { ctx, p };
}

// جوال المدير: خطأ وهو بدون نت
const A = await login(devices["Pixel 7"], boss, "boss12345");
await A.ctx.setOffline(true);
await A.p.evaluate(() => { setTimeout(() => { throw new TypeError("اختبار: خطأ تجريبي بالجولة"); }, 0); });
await A.p.evaluate(() => { Promise.reject(new Error("اختبار: وعد مرفوض")); });
await A.p.evaluate(() => { setTimeout(() => { throw new TypeError("اختبار: خطأ تجريبي بالجولة"); }, 0); }); // نفس الخطأ مرة ثانية
await A.p.evaluate(() => { setTimeout(() => { throw new Error("Failed to fetch"); }, 0); }); // ضجيج شبكة: ما بينسجّل
await sleep(500);
const queued = await A.p.evaluate(() => JSON.parse(localStorage.getItem("addad.errq") ?? "[]"));
check(queued.length === 2, `بدون نت: الأخطاء محفوظة على الجهاز (${queued.length})`);
check(queued.find((q) => q.message.includes("خطأ تجريبي"))?.hits === 2, "نفس الخطأ مرتين: بينحسب مرتين بدل ما يتكرر");
check(!!queued[0]?.version?.startsWith("addad-"), `رقم النسخة مسجّل (${queued[0]?.version})`);
await A.ctx.setOffline(false);
await A.p.evaluate(() => window.dispatchEvent(new Event("online")));
await sleep(2500);
check((await A.p.evaluate(() => JSON.parse(localStorage.getItem("addad.errq") ?? "[]").length)) === 0, "رجع النت: الأخطاء ارتفعت والطابور فضي");

// لوحة المطوّر
const D = await login({ viewport: { width: 1280, height: 900 } }, "admin", "devpass123");
await D.p.waitForSelector(".error-item", { timeout: 10000 });
const txt = await D.p.textContent(".error-list");
check(txt.includes("خطأ تجريبي") && txt.includes("شركة الأخطاء") && txt.includes("2 مرة"), "لوحة المطوّر: الخطأ ظاهر مع الشركة والعدد");
await D.p.locator(".error-item").first().scrollIntoViewIfNeeded();
await D.p.screenshot({ path: `${OUT}errors-1-platform.png`, fullPage: true });

await browser.close();
console.log(fails.length ? `\n❌ ${fails.length} فشل` : "\n✅ سجل أخطاء الأجهزة شغّال");
process.exit(fails.length ? 1 : 0);
