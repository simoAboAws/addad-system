// شاشات المزامنة بدون إنترنت بين الأجهزة: إرسال (QR / ملف / SMS) واستقبال (كاميرا / ملف / لصق) ودمج وتراجع
import { h, icon, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { OffSync, loadScript } from "../core/offsync.js";
import { Modal, Toast, busy } from "../ui/components.js";

const btn = (label, ic, onClick, cls = "btn btn--primary btn--block") =>
  h("button", { class: cls, type: "button", on: { click: onClick } }, icon(ic, 20), h("span", { text: label }));

export async function openOffSync(app) {
  const undo = await app.offsync.undoInfo();
  let m;
  const body = h("div", { class: "stack" },
    h("p", { class: "muted", text: "تتيح نقل العمليات بين أجهزة الشركة دون اتصال بالإنترنت: يرسل الموظف قراءاته ودفعاته إلى جهاز المدير (أو العكس) عبر رمز QR أو ملف أو رسالة نصية. لا يكرّر الدمج أي عملية ولا يحذف شيئاً، وتصل جميع العمليات إلى الخادم فور عودة الاتصال على أي جهاز." }),
    h("div", { class: "offsync-pair" },
      btn("إرسال", "send", () => { m.close(); openSend(app); }),
      btn("استقبال", "download", () => { m.close(); openReceive(app); }, "btn btn--ghost btn--block")),
    undo && btn(`تراجع عن آخر دمج (${Fmt.dateTime(undo.at)})`, "refresh", async () => {
      const ok = await Modal.confirm({ title: "تراجع عن آخر دمج", text: `ستُزال من هذا الجهاز العمليات الواردة من ${undo.from} التي لم تُرفع إلى الخادم بعد، مع الإبقاء على العمليات التي أجريتها أنت.`, confirmText: "تراجع" });
      if (!ok) return;
      const r = await app.offsync.undo();
      m.close();
      Toast.ok(`تم التراجع: أُزيلت ${r.removed} عملية${r.synced ? `، وكانت ${r.synced} منها قد رُفعت إلى الخادم مسبقاً` : ""}`);
    }, "btn btn--ghost btn--block"));
  m = new Modal({ title: "المزامنة دون اتصال بالإنترنت", body });
  return m.open();
}

// ---------- الإرسال ----------
function openSend(app) {
  const items = app.offsync.collect();
  const err = h("p", { class: "field__error" });
  let m;
  const make = async () => app.offsync.encode(items);
  const fail = (e) => { err.textContent = e.message; };
  const body = h("div", { class: "stack" },
    h("div", { class: "offsync-count" }, h("strong", { text: `${items.length} عملية` }), h("span", { class: "muted", text: OffSync.summary(items) })),
    !items.length && h("p", { class: "muted small", text: "لا توجد عمليات معلّقة على هذا الجهاز. عند تسجيل قراءات أو دفعات دون اتصال بالإنترنت، يمكنك إرسالها من هنا." }),
    err,
    items.length > 0 && [
      btn("عرض رمز QR", "zap", (e) => busy(e.currentTarget, async () => { try { const d = await make(); m.close(); showQR(d); } catch (x) { fail(x); } })),
      btn("ملف مزامنة (واتساب، بلوتوث…)", "share", (e) => busy(e.currentTarget, async () => { try { await shareFile(await make()); } catch (x) { fail(x); } }), "btn btn--ghost btn--block"),
      btn("رسالة نصية SMS", "message", (e) => busy(e.currentTarget, async () => { try { const d = await make(); m.close(); showSms(d); } catch (x) { fail(x); } }), "btn btn--ghost btn--block"),
    ]);
  m = new Modal({ title: "إرسال العمليات", body });
  return m.open();
}

async function showQR(data) {
  await loadScript("vendor/qrcode.min.js", "qrcode");
  const parts = OffSync.chunks(data, 600);
  const box = h("div", { class: "offsync-qr", attrs: { "aria-label": "رمز المزامنة" } });
  const count = h("p", { class: "muted center" });
  let i = 0;
  const draw = () => {
    const q = window.qrcode(0, "L");
    q.addData(parts[i]);
    q.make();
    // SVG من مكتبة qrcode نفسها (مش من بيانات المستخدم)
    box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    count.textContent = parts.length > 1 ? `الجزء ${i + 1} من ${parts.length}` : "";
    i = (i + 1) % parts.length;
  };
  draw();
  const timer = parts.length > 1 ? setInterval(draw, 700) : null;
  const m = new Modal({ title: "امسح الرمز من الجهاز الآخر", onClose: () => clearInterval(timer),
    body: h("div", { class: "stack" }, box, count,
      parts.length > 1 && h("p", { class: "muted small center", text: `يتغيّر الرمز تلقائياً (${parts.length} أجزاء). أبقِ الكاميرا موجّهة إليه حتى اكتمال المسح.` })) });
  return m.open();
}

async function shareFile(data) {
  const name = `addad-sync-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.txt`;
  const text = OffSync.chunks(data, 1e9)[0];
  const blob = new Blob([text], { type: "text/plain" });
  let file = null;
  try { file = new File([blob], name, { type: "text/plain" }); } catch { /* متصفح قديم */ }
  if (file && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: "مزامنة عدّاد" }); } catch { /* سكّر نافذة المشاركة */ }
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = h("a", { attrs: { href: url, download: name } });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  Toast.ok("تم حفظ ملف المزامنة. يُرجى إرساله إلى الجهاز الآخر");
}

function showSms(data) {
  const parts = OffSync.chunks(data, 1300);
  const copy = async (t) => {
    try { await navigator.clipboard.writeText(t); Toast.ok("تم النسخ"); } catch { Toast.error("تعذّر النسخ"); }
  };
  const m = new Modal({ title: "الإرسال برسالة نصية", body: h("div", { class: "stack" },
    h("p", { class: "muted", text: `${parts.length > 1 ? `قُسّمت العمليات على ${parts.length} رسائل، يُرجى إرسالها جميعاً إلى الرقم نفسه.` : "أرسل الرسالة إلى الجهاز الآخر."} ينسخها المستلم ويلصقها في «استقبال».` }),
    parts.map((p, i) => h("div", { class: "card offsync-sms" },
      h("strong", { text: `رسالة ${i + 1} من ${parts.length}` }), h("span", { class: "muted small", text: ` (${p.length} حرف)` }),
      h("div", { class: "offsync-pair" },
        h("a", { class: "btn btn--primary", attrs: { href: `sms:?&body=${encodeURIComponent(`عداد ${i + 1}/${parts.length}\n${p}`)}` } }, icon("message", 18), h("span", { text: "إرسال" })),
        h("button", { class: "btn btn--ghost", type: "button", text: "نسخ", on: { click: () => copy(p) } }))))) });
  return m.open();
}

// ---------- الاستقبال ----------
function openReceive(app) {
  const sync = app.offsync;
  sync.resetIncoming();
  const status = h("p", { class: "offsync-progress", attrs: { "aria-live": "polite" } });
  const err = h("p", { class: "field__error" });
  const cam = h("div", { class: "offsync-cam" });
  const paste = h("textarea", { class: "input", attrs: { rows: 3, dir: "ltr", placeholder: "AD1...." } });
  let stream = null;
  let m;
  const stopCam = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; };
  const showProgress = () => {
    const p = sync.progress;
    status.textContent = p && p.of > 1 ? `تم استلام ${p.got} من ${p.of} أجزاء${p.got < p.of ? "، يُرجى استكمال الباقي" : ""}` : "";
  };
  const got = async (text) => {
    err.textContent = "";
    const n = sync.feed(text);
    if (!n && !sync.complete) { err.textContent = "لم يُعثر على رمز مزامنة"; return; }
    showProgress();
    if (sync.complete) { stopCam(); m.close(); await preview(app); }
  };
  const file = h("input", { type: "file", attrs: { accept: ".txt,text/plain", hidden: true }, on: { change: async () => { const f = file.files[0]; if (f) await got(await f.text()); } } });
  const startCam = async () => {
    err.textContent = "";
    if (!navigator.mediaDevices?.getUserMedia) { err.textContent = "الكاميرا غير مدعومة هنا. يُرجى استخدام الملف أو الرسالة النصية"; return; }
    try {
      await loadScript("vendor/jsQR.min.js", "jsQR");
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    } catch (e) {
      err.textContent = /Permission|NotAllowed/i.test(String(e?.name ?? e)) ? "يُرجى السماح للتطبيق باستخدام الكاميرا من إعدادات الجهاز" : "تعذّر تشغيل الكاميرا";
      return;
    }
    const video = h("video", { muted: true, playsInline: true, attrs: { playsinline: true, muted: true } });
    const hint = h("p", { class: "muted small center", text: "وجّه الكاميرا نحو الرمز" });
    mount(cam, video, hint);
    video.srcObject = stream;
    video.play().catch(() => {});
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const tick = async () => {
      if (!stream || !video.isConnected) return;
      if (video.readyState >= 2 && video.videoWidth) {
        const w = Math.min(640, video.videoWidth);
        const hh = Math.round((video.videoHeight * w) / video.videoWidth);
        canvas.width = w; canvas.height = hh;
        ctx.drawImage(video, 0, 0, w, hh);
        const q = window.jsQR(ctx.getImageData(0, 0, w, hh).data, w, hh, { inversionAttempts: "dontInvert" });
        if (q?.data && sync.feed(q.data)) {
          showProgress();
          if (sync.complete) { stopCam(); m.close(); await preview(app); return; }
          hint.textContent = "أبقِ الكاميرا موجّهة نحو الرمز حتى اكتمال المسح";
        }
      }
      requestAnimationFrame(tick);
    };
    tick();
  };
  const body = h("div", { class: "stack" },
    status, err,
    btn("مسح رمز QR", "zap", startCam), cam,
    btn("فتح ملف مزامنة", "file", () => file.click(), "btn btn--ghost btn--block"), file,
    h("label", { class: "field" }, h("span", { class: "field__label", text: "أو الصق نص الرسالة" }), paste),
    h("button", { class: "btn btn--ghost btn--block", type: "button", text: "قراءة الرسالة", on: { click: () => got(paste.value) } }));
  m = new Modal({ title: "استقبال العمليات", body, onClose: stopCam });
  return m.open();
}

async function preview(app) {
  let payload;
  try {
    payload = await app.offsync.decode();
  } catch (e) {
    app.offsync.resetIncoming();
    Toast.error(e.message);
    return openReceive(app);
  }
  const plan = app.offsync.plan(payload);
  let m;
  const stat = (n, label) => h("div", { class: "offsync-stat" }, h("strong", { text: String(n) }), h("span", { class: "muted small", text: label }));
  const body = h("div", { class: "stack" },
    h("div", { class: "kv-list" },
      h("div", {}, h("span", { class: "muted", text: "من: " }), h("strong", { text: payload.by ?? "" })),
      h("div", {}, h("span", { class: "muted", text: "وقت الإعداد: " }), h("span", { text: Fmt.dateTime(payload.at) })),
      h("div", {}, h("span", { class: "muted", text: "المحتوى: " }), h("span", { text: OffSync.summary(payload.items ?? []) }))),
    h("div", { class: "offsync-stats" }, stat(plan.add.length, "جديدة"), stat(plan.same, "موجودة مسبقاً"), stat(plan.skipped.length, "لم تُضَف")),
    plan.warn.map((w) => h("p", { class: "offsync-warn", text: w })),
    plan.skipped.length > 0 && h("details", {}, h("summary", { text: "أسباب عدم الإضافة" }), h("ul", {}, plan.skipped.map((s) => h("li", { class: "small", text: s })))),
    plan.add.length
      ? h("button", { class: "btn btn--primary btn--block", type: "button", on: { click: (e) => busy(e.currentTarget, async () => {
          await app.offsync.merge(plan, payload.by ?? "جهاز آخر");
          app.offsync.resetIncoming();
          m.close();
          Toast.ok(`تم الدمج: ${plan.add.length} عملية${navigator.onLine ? "، وجارٍ رفعها إلى الخادم" : "، وسيتم رفعها إلى الخادم فور عودة الاتصال"}`);
        }) } }, icon("check", 20), h("span", { text: "دمج" }))
      : h("p", { class: "offsync-ok" }, icon("checkCircle", 18), h("span", { text: "جميع هذه العمليات موجودة على هذا الجهاز مسبقاً" })));
  m = new Modal({ title: "دمج العمليات", body });
  return m.open();
}
