// Service Worker: الموقع بيشتغل بالكامل بدون نت.
// الطلبات: من الشبكة أولاً (عشان التحديثات توصل فوراً)، وإذا ما في نت أو الشبكة بطيئة، من الكاش.
// ⚠️ لما تضيف ملف جديد للموقع، ضيفه لـ SHELL تحت وزيد VERSION.
const VERSION = "addad-v4";
const SHELL = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "css/app.css",
  "css/fonts.css",
  "js/config.js",
  "js/main.js",
  "js/theme-boot.js",
  "js/core/api.js",
  "js/core/billing.js",
  "js/core/dom.js",
  "js/core/exporter.js",
  "js/core/format.js",
  "js/core/localdb.js",
  "js/core/logo.js",
  "js/core/outbox.js",
  "js/core/pdf.js",
  "js/core/push.js",
  "js/core/router.js",
  "js/core/store.js",
  "js/ui/components.js",
  "js/ui/shell.js",
  "js/views/actions.js",
  "js/views/customer-detail.js",
  "js/views/cashbox.js",
  "js/views/customers.js",
  "js/views/dashboard.js",
  "js/views/expenses.js",
  "js/views/login.js",
  "js/views/loss.js",
  "js/views/messages.js",
  "js/views/more.js",
  "js/views/notifications.js",
  "js/views/outbox.js",
  "js/views/platform.js",
  "js/views/reports.js",
  "js/views/round.js",
  "js/views/settings.js",
  "js/views/staff.js",
  "vendor/jspdf.umd.min.js",
  "vendor/supabase.js",
  "vendor/xlsx.full.min.js",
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
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function fromNetwork(request, timeout) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), timeout);
    fetch(request).then((res) => { clearTimeout(t); resolve(res); }, (err) => { clearTimeout(t); reject(err); });
  });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  // Supabase وأي موقع خارجي: بدون تدخل
  if (req.method !== "GET" || url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const cacheKey = req.mode === "navigate" ? "index.html" : req;
    try {
      const res = await fromNetwork(req, 4000);
      if (res.ok && res.type === "basic") cache.put(cacheKey, res.clone());
      return res;
    } catch {
      const hit = await cache.match(cacheKey, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === "navigate") return (await cache.match("index.html")) ?? Response.error();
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
