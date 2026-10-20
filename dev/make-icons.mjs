// يولّد أيقونات PNG من icons/favicon.svg (تشغيل: node dev/make-icons.mjs)
import { chromium } from "playwright";
import fs from "node:fs";
const svg = fs.readFileSync(new URL("../icons/favicon.svg", import.meta.url), "utf8");
const inner = svg.replace(/<rect[^>]*\/>/, ""); // بدون الخلفية المدوّرة
const b = await chromium.launch({ executablePath: process.env.CHROMIUM ?? undefined });
const p = await b.newPage();
async function shot(size, file, { maskable = false, rounded = true } = {}) {
  const body = maskable
    ? `<div style="width:${size}px;height:${size}px;background:#0B1F3A;display:grid;place-items:center"><div style="width:${size * 0.72}px;height:${size * 0.72}px">${inner.replace("<svg ", '<svg width="100%" height="100%" ')}</div></div>`
    : rounded ? svg.replace("<svg ", `<svg width="${size}" height="${size}" `)
    : `<div style="width:${size}px;height:${size}px;background:#0B1F3A">${inner.replace("<svg ", '<svg width="100%" height="100%" ')}</div>`;
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<html><body style="margin:0;background:transparent">${body}</body></html>`);
  await p.screenshot({ path: new URL(`../icons/${file}`, import.meta.url).pathname, omitBackground: true });
}
await shot(192, "icon-192.png");
await shot(512, "icon-512.png");
await shot(512, "icon-maskable-512.png", { maskable: true });
await shot(180, "apple-touch-icon.png", { rounded: false });
await b.close();
console.log("icons done");
