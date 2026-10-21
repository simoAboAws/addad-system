// بيولّد قائمة ملفات الموقع (SHELL) ورقم النسخة (VERSION) بـ sw.js، وروابط modulepreload بـ index.html.
// شغّله بعد أي تعديل على ملفات الموقع وقبل الـ commit:   node dev/sw-manifest.mjs
// VERSION = بصمة محتوى كل الملفات، فأي تعديل = نسخة جديدة بتوصل للأجهزة لحالها.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const rel = (f) => path.relative(ROOT, f).split(path.sep).join("/");
const walk = (dir, ok) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
  const f = path.join(ROOT, dir, e.name);
  return e.isDirectory() ? walk(rel(f), ok) : ok(e.name) ? [rel(f)] : [];
});

const js = walk("js", (n) => n.endsWith(".js")).sort();
const files = [
  "index.html", "manifest.webmanifest",
  ...walk("css", (n) => n.endsWith(".css")).sort(),
  ...js,
  ...walk("vendor", (n) => n.endsWith(".js")).sort(),
  ...walk("fonts", (n) => n.endsWith(".woff2")).sort(),
  ...walk("icons", (n) => /\.(png|svg)$/.test(n)).sort(),
];

// 1) modulepreload: كل وحدات JS بتنطلب سوا من أول لحظة (بدل ما تنكشف وحدة ورا وحدة)
const START = "  <!-- modulepreload:start (تلقائي من dev/sw-manifest.mjs) -->";
const END = "  <!-- modulepreload:end -->";
const indexPath = path.join(ROOT, "index.html");
let index = fs.readFileSync(indexPath, "utf8");
const block = [START, ...js.filter((f) => f !== "js/theme-boot.js").map((f) => `  <link rel="modulepreload" href="${f}">`), END].join("\n");
if (index.includes(START)) index = index.replace(new RegExp(`${START}[\\s\\S]*?${END}`), block);
else index = index.replace('  <script src="js/main.js" type="module"></script>', `${block}\n  <script src="js/main.js" type="module"></script>`);
fs.writeFileSync(indexPath, index);

// 2) VERSION + SHELL (رقم النسخة بـ <meta name="app-version"> كمان، بينحسب بدونه عشان ما يأثر على نفسه)
const META_RE = /<meta name="app-version" content="[^"]*">/;
if (!META_RE.test(index)) index = index.replace('<meta name="theme-color"', '<meta name="app-version" content="">\n  <meta name="theme-color"');
const hash = crypto.createHash("sha256");
for (const f of files) {
  const data = f === "index.html" ? index.replace(META_RE, '<meta name="app-version" content="">') : fs.readFileSync(path.join(ROOT, f));
  hash.update(f).update(data);
}
// كود sw.js نفسه (بدون VERSION و SHELL) كمان بيدخل بالبصمة: أي تعديل عليه = نسخة جديدة
hash.update(fs.readFileSync(path.join(ROOT, "sw.js"), "utf8").replace(/const VERSION = "[^"]*";/, "").replace(/const SHELL = \[[\s\S]*?\n\];/, ""));
const version = `addad-${hash.digest("hex").slice(0, 10)}`;
fs.writeFileSync(indexPath, index.replace(META_RE, `<meta name="app-version" content="${version}">`));
const swPath = path.join(ROOT, "sw.js");
let sw = fs.readFileSync(swPath, "utf8");
sw = sw.replace(/const VERSION = "[^"]*";/, `const VERSION = "${version}";`)
  .replace(/const SHELL = \[[\s\S]*?\n\];/, `const SHELL = [\n  "./",\n${files.filter((f) => f !== "index.html").map((f) => `  "${f}",`).join("\n")}\n];`);
fs.writeFileSync(swPath, sw);
console.log(`${version}: ${files.length} ملف، ${js.length - 1} وحدة modulepreload`);
