// تجربة إشعارات الجوال (Web Push) كاملة على النسخة المقلّدة. التشغيل: راجع dev/README.md
//   CHROMIUM=... node push-e2e.mjs   → صور بـ dev/out/push-*.png
// المتصفح الـ headless ما عنده خدمة Push حقيقية (FCM/Apple)، فبنستبدل pushManager.subscribe
// باشتراك على https://push.mock بمفاتيح من عندنا، وبنفك تشفير الإشعار اللي بيوصل للخدمة المقلّدة
// عشان نتأكد إنه التشفير والتوقيع والمحتوى صح (RFC 8291 / aes128gcm + VAPID).
import { chromium, devices } from "playwright";
import crypto from "node:crypto";
import fs from "node:fs";

const SITE = process.env.SITE ?? "http://localhost:8080/";
const API = process.env.API ?? "http://localhost:54321";
const PUSH_LOG = process.env.PUSH_LOG ?? "http://127.0.0.1:54327/__log";
const OUT = new URL("./out/", import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });
const KEY = "sb_publishable_mock";
const fails = [];
const check = (ok, msg) => { console.log(`${ok ? "✅" : "❌"} ${msg}`); if (!ok) fails.push(msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- أدوات API ----------
async function token(user, pass) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: KEY, "content-type": "application/json" },
    body: JSON.stringify({ email: `${user}@addad.local`, password: pass }) });
  return (await r.json()).access_token;
}
async function call(path, tok, body) {
  const r = await fetch(`${API}${path}`, { method: "POST", headers: { apikey: KEY, authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, data: t ? JSON.parse(t) : null };
}
const pushLog = async () => (await fetch(PUSH_LOG)).json();

// ---------- فك تشفير aes128gcm (RFC 8291) ----------
function decrypt(bodyB64, uaPrivate, uaPublic, authSecret) {
  const buf = Buffer.from(bodyB64, "base64");
  const salt = buf.subarray(0, 16), rs = buf.readUInt32BE(16), idlen = buf[20];
  const asPublic = buf.subarray(21, 21 + idlen), ct = buf.subarray(21 + idlen);
  const ecdh = crypto.createECDH("prime256v1"); ecdh.setPrivateKey(uaPrivate);
  const shared = ecdh.computeSecret(asPublic);
  const hkdf = (salt, ikm, info, len) => Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, len));
  const ikm = hkdf(authSecret, shared, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
  const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  check(rs >= 18, "record size سليم");
  return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString());
}

// ---------- تجهيز: شركة ومدير وزبون ----------
const dev = await token("admin", "devpass123");
const stamp = Date.now().toString(36);
const boss = `pboss${stamp}`;
const created = await call("/functions/v1/admin-users", dev, { action: "create_company",
  company: { name: "شركة تجربة الإشعارات" }, admin: { username: boss, password: "boss12345", full_name: "أبو أحمد" } });
check(created.status === 200, `إنشاء شركة تجربة (${created.status})`);
const bossTok = await token(boss, "boss12345");
const cust = await call("/rest/v1/rpc/save_customer", bossTok, { p: { name: "محمد التجربة", phone: "0599000001", initial_reading: 10, charge_fee: false } });
const custId = cust.data?.id ?? cust.data?.customer?.id;
check(!!custId, "إضافة زبون");

// مفاتيح «الجهاز» المقلّد
const ua = crypto.createECDH("prime256v1"); ua.generateKeys();
const uaPublic = ua.getPublicKey(), authSecret = crypto.randomBytes(16);
const b64u = (b) => Buffer.from(b).toString("base64url");
const fakeSub = { endpoint: `https://push.mock/push/dev-${stamp}`, p256dh: b64u(uaPublic), auth: b64u(authSecret) };

// Chromium الكامل (مش headless shell): الـ shell ما بيدعم الإشعارات، فالإذن بيطلع «مرفوض»
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: "chromium" });
const errors = [];
async function page(device, name, { stubPush = true } = {}) {
  const ctx = await browser.newContext({ ...device, locale: "ar" });
  await ctx.grantPermissions(["notifications"], { origin: new URL(SITE).origin });
  if (stubPush) {
    await ctx.addInitScript((sub) => {
      if (!window.PushManager) return;
      let current = null;
      const make = (key) => ({
        endpoint: sub.endpoint, options: { applicationServerKey: key },
        toJSON: () => ({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }),
        unsubscribe: async () => { current = null; return true; },
      });
      PushManager.prototype.getSubscription = async () => current;
      PushManager.prototype.subscribe = async (opts) => {
        const k = opts.applicationServerKey;
        window.__vapidKeyLen = k.byteLength ?? k.length;
        current = make(k.buffer ?? k);
        return current;
      };
    }, fakeSub);
  }
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(`[${name}] ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error" && !/WebSocket|realtime/i.test(m.text())) errors.push(`[${name}] ${m.text()}`); });
  return { ctx, p };
}
async function login(p, user, pass, hash = "#/notifications") {
  await p.goto(SITE);
  await p.fill('input[name="username"]', user);
  await p.fill('input[name="password"]', pass);
  await p.click('button[type="submit"]');
  await p.waitForSelector(".shell", { timeout: 15000 });
  await p.evaluate((h) => { location.hash = h; }, hash);
  await p.waitForSelector(".push-card strong", { timeout: 10000 });
  await p.waitForTimeout(500);
}

// ================= أندرويد: تفعيل ← تجربة ← حدث حقيقي =================
const { p } = await page(devices["Pixel 7"], "android");
await login(p, boss, "boss12345");
const first = await p.textContent(".push-card strong");
check(first.includes("غير مفعّلة"), `الحالة الأولى: غير مفعّلة (${first})`);
await p.screenshot({ path: `${OUT}push-1-off-mobile.png` });

await p.click("text=تفعيل إشعارات الجوال");
await p.waitForFunction(() => /: مفعّلة على هذا الجهاز/.test(document.querySelector(".push-card strong")?.textContent ?? ""), null, { timeout: 10000 });
check(true, "التفعيل: الحالة صارت مفعّلة");
const keyLen = await p.evaluate(() => window.__vapidKeyLen);
check(keyLen === 65, `مفتاح VAPID العام 65 بايت (${keyLen})`);
await p.waitForTimeout(800);
await p.screenshot({ path: `${OUT}push-2-on-mobile.png` });

const before = (await pushLog()).length;
await p.click("text=إرسال إشعار تجريبي");
await sleep(1500);
let log = await pushLog();
check(log.length === before + 1, "إشعار التجربة وصل لخدمة Push");
let last = log.at(-1);
check(last?.headers["content-encoding"] === "aes128gcm", "التشفير aes128gcm");
check(/^vapid t=.+, k=.+/.test(last?.headers.authorization ?? ""), "توقيع VAPID موجود");
{
  // التحقق من توقيع JWT (ES256) بالمفتاح العام نفسه، ومن aud و sub
  const [, jwt, k] = last.headers.authorization.match(/^vapid t=([^,]+), k=(.+)$/);
  const [h64, c64, s64] = jwt.split(".");
  const pub = Buffer.from(k, "base64url");
  const key = crypto.createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") } });
  const valid = crypto.verify("sha256", Buffer.from(`${h64}.${c64}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(s64, "base64url"));
  const claims = JSON.parse(Buffer.from(c64, "base64url"));
  check(valid, "توقيع VAPID صحيح (ES256)");
  check(claims.aud === "https://push.mock" && /^https?:\/\//.test(claims.sub) && claims.exp > Date.now() / 1000, `JWT: aud=${claims.aud} sub=${claims.sub}`);
}
const testMsg = last && decrypt(last.body, ua.getPrivateKey(), uaPublic, authSecret);
check(testMsg?.title === "إشعار تجريبي", `فك التشفير: ${testMsg?.title}`);
await p.screenshot({ path: `${OUT}push-3-test-sent-mobile.png` });

// حدث حقيقي: دفعة ← trigger ← pg_net ← push-notify ← الجهاز
const n0 = (await pushLog()).length;
const pay = await call("/rest/v1/rpc/record_payment", bossTok, { p_client_uuid: crypto.randomUUID(), p_customer: custId, p_amount: 20, p_method: "cash" });
check(pay.status === 200, `تسجيل دفعة (${pay.status})`);
let got = null;
for (let i = 0; i < 20 && !got; i++) { await sleep(500); const l = await pushLog(); if (l.length > n0) got = l.at(-1); }
check(!!got, "إشعار الدفعة وصل تلقائياً (trigger → pg_net → push-notify)");
const payMsg = got && decrypt(got.body, ua.getPrivateKey(), uaPublic, authSecret);
check(payMsg?.title?.startsWith("دفعة 20") && payMsg?.title?.includes("محمد التجربة"), `محتوى إشعار الدفعة: ${payMsg?.title}`);
check(payMsg?.url === `#/customer/${custId}`, "الضغط بيفتح صفحة الزبون");
await sleep(1500);
check((await pushLog()).length === n0 + 1, "ما في تكرار للإشعار");

// نفس الإشعار مرة ثانية من برّا (مهاجم أو تكرار) ← ما بينبعت
const { data: notes } = await (async () => {
  const r = await fetch(`${API}/rest/v1/notifications?select=id,kind&order=created_at.desc&limit=1`, { headers: { apikey: KEY, authorization: `Bearer ${bossTok}` } });
  return { data: await r.json() };
})();
const replay = await fetch(`${API}/functions/v1/push-notify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ notification_id: notes[0].id }) }).then((r) => r.json());
check(replay.status === "skipped", "إعادة نفس الإشعار مرفوضة (skipped)");
const bogus = await fetch(`${API}/functions/v1/push-notify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ notification_id: "x' or 1=1" }) });
check(bogus.status === 400, "رقم إشعار غير صالح مرفوض");
const anonTest = await fetch(`${API}/functions/v1/push-notify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "test" }) });
check(anonTest.status === 401, "إشعار التجربة بدون دخول مرفوض");

// عرض الإشعار من Service Worker (رسالة push مباشرة عبر CDP)
const cdp = await p.context().newCDPSession(p);
await cdp.send("ServiceWorker.enable");
const regId = await new Promise((resolve) => {
  cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => { const r = e.registrations.find((x) => !x.isDeleted); if (r) resolve(r.registrationId); });
  setTimeout(() => resolve(null), 4000);
});
if (regId) {
  await cdp.send("ServiceWorker.deliverPushMessage", { origin: new URL(SITE).origin, registrationId: regId,
    data: JSON.stringify({ title: "دفعة 20₪ من محمد التجربة", body: "", tag: "t1", url: `#/customer/${custId}` }) });
  await sleep(1000);
  const shown = await p.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ title: n.title, dir: n.dir, url: n.data?.url })));
  check(shown.some((n) => n.title.includes("دفعة 20") && n.dir === "rtl" && n.url?.startsWith("#/customer/")), `SW عرض الإشعار (${shown.length})`);
} else {
  check(false, "ما لقيت Service Worker مسجّل");
}

// إيقاف على الجهاز
await p.click("text=إيقاف على هذا الجهاز");
await p.waitForFunction(() => document.querySelector(".push-card strong")?.textContent.includes("غير مفعّلة"), null, { timeout: 10000 });
const subsLeft = await fetch(`${API}/rest/v1/push_subscriptions?select=id`, { headers: { apikey: KEY, authorization: `Bearer ${bossTok}` } }).then((r) => r.json());
check(Array.isArray(subsLeft) && subsLeft.length === 0, "الإيقاف مسح الاشتراك من القاعدة");

// ================= شاشات ثانية =================
const { p: tab } = await page(devices["iPad (gen 7) landscape"] ?? devices["iPad Pro 11 landscape"], "ipad-android-ua", { stubPush: true });
await tab.setExtraHTTPHeaders({});
await login(tab, boss, "boss12345");
await tab.screenshot({ path: `${OUT}push-4-tablet.png` });

const { p: desk } = await page({ viewport: { width: 1366, height: 820 } }, "desktop");
await login(desk, boss, "boss12345");
await desk.screenshot({ path: `${OUT}push-5-desktop.png` });

const { p: ios } = await page(devices["iPhone 13"], "iphone-safari", { stubPush: false });
await login(ios, boss, "boss12345");
check((await ios.textContent(".push-card strong")).includes("إضافة التطبيق"), "الآيفون من Safari: بيطلب إضافة للشاشة الرئيسية");
await ios.screenshot({ path: `${OUT}push-6-iphone-safari.png` });

await browser.close();
if (errors.length) { console.log("أخطاء بالمتصفح:"); errors.forEach((e) => console.log("  " + e)); }
console.log(fails.length ? `\n❌ ${fails.length} فشل` : "\n✅ كل فحوصات الإشعارات نجحت");
process.exit(fails.length ? 1 : 0);
