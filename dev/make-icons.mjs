// يولّد أيقونات PNG من رمز «عدّاد» (G4 §6). تشغيل:  CHROMIUM=... node dev/make-icons.mjs
//   icons/mark.svg     الرمز الكامل (البلاطة + النافذة)  ← 192 و512 بزاويتها
//   icons/favicon.svg  الرمز المبسّط (تحت 24px)          ← favicon-32.png
// maskable 512: بلاطة مربعة ممتدة، والنافذة 85% من المركز (داخل دائرة الأمان).
// apple-touch-icon 180: مربع بلا زاوية (iOS بيدوّرها)، والنافذة 90%.
import { chromium } from "playwright";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL(`../icons/${f}`, import.meta.url), "utf8");
const mark = read("mark.svg");
const fav = read("favicon.svg");
const defs = mark.match(/<defs>[\s\S]*?<\/defs>/)[0];
const win = mark.match(/<g id="win">[\s\S]*?\n  <\/g>/)[0];
const square = (scale) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${defs}<rect width="64" height="64" fill="#111214"/>` +
  `<g transform="translate(32 32) scale(${scale}) translate(-32 -32)">${win}</g></svg>`;
const sized = (svg, n) => svg.replace(/<svg ([^>]*?)(?: width="\d+" height="\d+")?>/, `<svg $1 width="${n}" height="${n}">`);

const b = await chromium.launch({ executablePath: process.env.CHROMIUM ?? undefined });
const p = await b.newPage();
async function shot(svg, size, file) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<html><body style="margin:0;background:transparent">${sized(svg, size)}</body></html>`);
  await p.screenshot({ path: new URL(`../icons/${file}`, import.meta.url).pathname, omitBackground: true });
}
await shot(mark, 192, "icon-192.png");
await shot(mark, 512, "icon-512.png");
await shot(square(0.85), 512, "icon-maskable-512.png");
await shot(square(0.9), 180, "apple-touch-icon.png");
await shot(fav, 32, "favicon-32.png");
await b.close();
console.log("icons done");
