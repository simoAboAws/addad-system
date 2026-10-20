// فحص سريع: يفتح الصفحة ويسجّل الأخطاء ومخالفات CSP
import { chromium, devices } from "playwright";
const b = await chromium.launch({ executablePath: process.env.CHROMIUM });
const ctx = await b.newContext({ ...devices["iPhone 13"], locale: "ar" });
const p = await ctx.newPage();
const errors = [];
p.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errors.push(`[${m.type()}] ${m.text()}`); });
p.on("pageerror", (e) => errors.push(`[pageerror] ${e.message}`));
await p.goto("http://localhost:8080/");
await p.waitForTimeout(1500);
await p.screenshot({ path: "out/login.png" });
const user = process.argv[2], pass = process.argv[3];
if (user && await p.$("input[name=username]")) {
  await p.fill('input[name="username"]', user);
  await p.fill('input[name="password"]', pass);
  await p.click('button[type="submit"]');
  await p.waitForTimeout(3500);
  await p.screenshot({ path: "out/after-login.png" });
}
console.log(errors.join("\n") || "no errors");
await b.close();
