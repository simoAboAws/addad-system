// قياس سرعة الدخول على شبكة ضعيفة. شغّل الـ mock مع MOCK_LATENCY_MS=300 (تأخير لكل طلب).
//   CHROMIUM=... node perf.mjs [user] [pass]
// 1) أول زيارة لحد ما تظهر شاشة الدخول  2) من «دخول» لحد ما تظهر الرئيسية
// 3) فتح التطبيق مرة ثانية (مسجّل دخول، والـ Service Worker شغّال) لحد ما تظهر الرئيسية
import { chromium, devices } from "playwright";

const SITE = process.env.SITE ?? "http://localhost:8080/";
const [user = "ahmad", pass = "ahmad1234"] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const ctx = await browser.newContext({ ...devices["Pixel 7"], locale: "ar" });
const p = await ctx.newPage();
let requests = 0;
ctx.on("request", () => requests++);
const ms = (t) => `${(performance.now() - t).toFixed(0)}ms`;
const ready = () => p.waitForSelector(".shell .page", { timeout: 60000 });

let t = performance.now(); requests = 0;
await p.goto(SITE);
await p.waitForSelector('input[name="username"]', { timeout: 60000 });
const cold = ms(t), coldReq = requests;

await p.fill('input[name="username"]', user);
await p.fill('input[name="password"]', pass);
t = performance.now(); requests = 0;
await p.click('button[type="submit"]');
await ready();
const login = ms(t), loginReq = requests;

await p.waitForTimeout(2500); // الـ SW يخلّص التخزين
const warmRuns = [];
for (let i = 0; i < 3; i++) {
  t = performance.now(); requests = 0;
  await p.reload();
  await ready();
  warmRuns.push(`${ms(t)} (${requests} طلب)`);
  await p.waitForTimeout(1500);
}
console.log(JSON.stringify({ "أول زيارة ← شاشة الدخول": `${cold} (${coldReq} طلب)`, "دخول ← الرئيسية": `${login} (${loginReq} طلب)`, "فتح من جديد ← الرئيسية": warmRuns }, null, 2));
await browser.close();
