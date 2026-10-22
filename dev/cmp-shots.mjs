// صور قبل/بعد: node cmp-shots.mjs <base-url> <tag>   (DARK=1 للوضع الداكن، DESKTOP=1 للكمبيوتر)
import { chromium, devices } from "playwright";
const [base, tag] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: process.env.CHROMIUM });
const dark = !!process.env.DARK, desk = !!process.env.DESKTOP;
const ctx = await b.newContext({ ...(desk ? { viewport: { width: 1440, height: 900 } } : devices["iPhone 13"]), serviceWorkers: "block", colorScheme: dark ? "dark" : "light" });
const p = await ctx.newPage();
p.on("pageerror", (e) => console.log("pageerror", e.message));
await p.goto(base + "/");
await p.fill('input[name="username"]', "ahmad"); await p.fill('input[name="password"]', "ahmad1234");
await p.click('button[type="submit"]'); await p.waitForSelector(".shell");
await p.goto(base + "/#/customers"); await p.click("text=خالد عيسى"); await p.waitForTimeout(500);
const kid = p.url().split("/customer/")[1];
const pages = { dashboard: "/", customers: "/customers", detail: `/customer/${kid}`, round: "/round", notifications: "/notifications", messages: "/messages", outbox: "/outbox" };
for (const [name, path] of Object.entries(pages)) {
  await p.goto(base + "/#" + path); await p.waitForTimeout(1800);
  await p.screenshot({ path: `out/cmp-${name}${dark ? "-dark" : ""}${desk ? "-desk" : ""}-${tag}.png` });
  console.log(name, tag);
}
await b.close();
