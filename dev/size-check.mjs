// ميزانية الحجم (G5 §6): مجموع ملفات SHELL بـ sw.js (مضغوطة gzip، والخطوط والصور كما هي)
// ما بيتجاوز خط الأساس قبل إعادة التصميم + 60KB. ثابت وما بيتذبذب، فبيشتغل بـ ci.sh.
import fs from "node:fs";
import zlib from "node:zlib";
import path from "node:path";

const BASELINE = 1014784; // 63 ملفاً قبل إعادة التصميم (commit 4fea958)، مقيس بنفس الطريقة
const BUDGET = 60 * 1024;
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
const files = ["index.html", ...[...sw.match(/const SHELL = \[([\s\S]*?)\n\];/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).filter((f) => f !== "./")];
let total = 0;
for (const f of files) {
  const d = fs.readFileSync(path.join(ROOT, f));
  total += /\.(woff2|png)$/.test(f) ? d.length : zlib.gzipSync(d, { level: 9 }).length;
}
const diff = total - BASELINE;
const kb = (n) => `${(n / 1024).toFixed(1)}KB`;
console.log(`${files.length} ملف، ${kb(total)} (${diff >= 0 ? "+" : "−"}${kb(Math.abs(diff))} عن الأساس، الحد +${kb(BUDGET)})`);
if (diff > BUDGET) { console.log("❌ تجاوز ميزانية الحجم"); process.exit(1); }
