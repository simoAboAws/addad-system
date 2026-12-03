// Service Worker: الموقع بيشتغل بالكامل بدون نت، وبيفتح فوراً من الكاش.
// ⚠️ VERSION و SHELL بيتولّدوا تلقائياً: بعد أي تعديل على ملفات الموقع شغّل `node dev/sw-manifest.mjs`
//    (بيحدّث كمان روابط modulepreload بـ index.html).
const VERSION = "addad-fcf389c17e";
const SHELL = [
  "./",
  "manifest.webmanifest",
  "css/app.css",
  "css/fonts.css",
  "js/config.js",
  "js/core/api.js",
  "js/core/billing.js",
  "js/core/dom.js",
  "js/core/effects.js",
  "js/core/errors.js",
  "js/core/exporter.js",
  "js/core/format.js",
  "js/core/history.js",
  "js/core/install.js",
  "js/core/localdb.js",
  "js/core/logo.js",
  "js/core/offsync.js",
  "js/core/outbox.js",
  "js/core/pdf.js",
  "js/core/push.js",
  "js/core/router.js",
  "js/core/store.js",
  "js/main.js",
  "js/theme-boot.js",
  "js/ui/components.js",
  "js/ui/shell.js",
  "js/views/actions.js",
  "js/views/analysis.js",
  "js/views/cashbox.js",
  "js/views/customer-detail.js",
  "js/views/customers.js",
  "js/views/dashboard.js",
  "js/views/expenses.js",
  "js/views/importer.js",
  "js/views/login.js",
  "js/views/loss.js",
  "js/views/messages.js",
  "js/views/more.js",
  "js/views/notifications.js",
  "js/views/offsync.js",
  "js/views/outbox.js",
  "js/views/platform.js",
  "js/views/rating.js",
  "js/views/reports.js",
  "js/views/round.js",
  "js/views/settings.js",
  "js/views/staff.js",
  "js/views/whatsnew.js",
  "vendor/jsQR.min.js",
  "vendor/jspdf.umd.min.js",
  "vendor/qrcode.min.js",
  "vendor/supabase.js",
  "vendor/xlsx.full.min.js",
  "fonts/alexandria-arabic-700.woff2",
  "fonts/alexandria-latin-700.woff2",
  "fonts/plex-arabic-arabic-400.woff2",
  "fonts/plex-arabic-arabic-500.woff2",
  "fonts/plex-arabic-arabic-600.woff2",
  "fonts/plex-arabic-arabic-700.woff2",
  "fonts/plex-arabic-latin-400.woff2",
  "fonts/plex-arabic-latin-500.woff2",
  "fonts/plex-arabic-latin-600.woff2",
  "fonts/plex-arabic-latin-700.woff2",
  "icons/apple-touch-icon.png",
  "icons/favicon.svg",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
];

self.addEventListener("install", (event) => {
  // cache: "reload" عشان ما ياخد نسخة قديمة من كاش المتصفح العادي
  event.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await Promise.all(SHELL.map(async (u) => {
      const res = await fetch(new Request(u, { cache: "reload" }));
      if (!res.ok) throw new Error(`تعذّر تحميل ${u}: ${res.status}`);
      await c.put(new URL(u, self.location).href, clean(res));
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const ROOT = new URL("./", self.location).href;

// رد مرّ بتحويل (redirect): بننسخه برد عادي، لأن Safari بيرفض يعرض رد محفوظ من SW فيه تحويل
function clean(res) {
  if (!res.redirected) return res;
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

// ملفات الموقع: من الكاش فوراً (cache-first). التحديث بيوصل لما يتغيّر VERSION:
// المتصفح بيفحص sw.js عند كل فتح، والنسخة الجديدة بتنزّل كل الملفات وبيطلع «في نسخة جديدة».
self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  // Supabase وأي موقع خارجي: بدون تدخل
  if (req.method !== "GET" || url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    // الصفحة دايماً من "./" (Cloudflare بيحوّل index.html لـ / ، والآيفون بيرفض صفحة محفوظة فيها تحويل)
    const cacheKey = req.mode === "navigate" ? ROOT : req;
    const hit = await cache.match(cacheKey, { ignoreSearch: true });
    if (hit) return clean(hit);
    try {
      const res = await fetch(req);
      if (res.ok && res.type === "basic") {
        const ok = clean(res);
        cache.put(cacheKey, ok.clone());
        return ok;
      }
      return res;
    } catch {
      if (req.mode === "navigate") return (await cache.match(ROOT).then((r) => r && clean(r))) ?? Response.error();
      return Response.error();
    }
  })());
});

// ---------- إشعارات الجوال (Web Push) ----------
self.addEventListener("push", (event) => {
  let p = {};
  try { p = event.data?.json() ?? {}; } catch { p = { title: "عدّاد", body: event.data?.text() ?? "" }; }
  event.waitUntil(self.registration.showNotification(p.title || "عدّاد", {
    body: p.body || "",
    tag: p.tag || undefined,
    dir: "rtl",
    lang: "ar",
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    data: { url: typeof p.url === "string" && p.url.startsWith("#/") ? p.url : "#/notifications" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL("./" + event.notification.data.url, self.registration.scope).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const win = wins.find((w) => w.url.startsWith(self.registration.scope));
    if (win) {
      await win.focus();
      return win.navigate(target).catch(() => win.postMessage({ type: "navigate", url: event.notification.data.url }));
    }
    return self.clients.openWindow(target);
  })());
});
