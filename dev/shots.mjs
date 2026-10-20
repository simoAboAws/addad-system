// صور سريعة لشاشات معيّنة: node shots.mjs user pass device path1 path2 ...
import { chromium, devices } from "playwright";
const [user, pass, dev, ...paths] = process.argv.slice(2);
const device = dev === "desktop" ? { viewport: { width: 1440, height: 900 } } : dev === "ipad" ? devices["iPad (gen 7)"] : devices["iPhone 13"];
const b = await chromium.launch({ executablePath: process.env.CHROMIUM });
const ctx = await b.newContext({ ...device, serviceWorkers: "block", colorScheme: process.env.DARK ? "dark" : "light" });
const p = await ctx.newPage();
p.on("pageerror", (e) => console.log("pageerror", e.message));
await p.goto("http://localhost:8080/");
await p.fill('input[name="username"]', user); await p.fill('input[name="password"]', pass);
await p.click('button[type="submit"]'); await p.waitForSelector(".shell");
for (const path of paths) {
  await p.goto("http://localhost:8080/#" + path); await p.waitForTimeout(1500);
  const w = await p.evaluate(() => document.documentElement.scrollWidth);
  const name = `out/shot-${dev}-${path.replace(/[^a-z0-9]/gi, "_")}${process.env.DARK ? "-dark" : ""}.png`;
  await p.screenshot({ path: name, fullPage: !!process.env.FULL });
  console.log(name, "scrollWidth", w);
}
await b.close();
