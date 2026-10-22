// المزامنة بدون إنترنت بين أجهزة نفس الشركة (زي «شحنة»): QR متحرك، أو ملف، أو رسالة SMS.
// بتنقل العمليات المعلّقة (مشتركين جدد وقراءات ودفعات) من جهاز لجهاز. الدمج حسب رقم العملية (UUID):
// الموجود ما بيتكرر، والسيرفر كمان بيتجاهل التكرار، فما في خطر إنها تنحسب مرتين.
import { applyEffect, isCreate } from "./effects.js";

const PREFIX = "AD1";
const ALLOWED = new Set(["submit_reading", "record_payment", "save_customer"]); // تعديل القراءة ما بينتقل (للمدير وعنده نت)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const enc = new TextEncoder();
const dec = new TextDecoder();

const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (t) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((t.length + 3) % 4)), (c) => c.charCodeAt(0));

async function zip(bytes, inflate = false) {
  const cs = inflate ? new DecompressionStream("deflate-raw") : new CompressionStream("deflate-raw");
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer());
}

/** تحميل مكتبة من vendor/ عند الحاجة بس */
export function loadScript(src, globalName) {
  if (window[globalName]) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error("تعذّر تحميل المكتبة"));
    document.head.append(s);
  });
}

export class OffSync {
  #app;
  #incoming = null; // { id, n, parts: {} }

  constructor(app) {
    this.#app = app;
  }

  get #companyId() { return this.#app.store.profile?.company_id; }

  // بصمة HMAC بمفتاح الشركة: بتتأكد إنه الرمز كامل ومن نفس الشركة (السيرفر بيتحقق من الصلاحيات كمان)
  async #sign(bytes) {
    const key = await crypto.subtle.importKey("raw", enc.encode(`addad:${this.#companyId}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes)).slice(0, 8);
  }

  /** العمليات اللي بتنبعت: المعلّقة بهالجهاز (مشتركين جدد، قراءات، دفعات) بترتيبها */
  collect() {
    return this.#app.outbox.items.filter((i) => ALLOWED.has(i.fn) && (i.fn !== "save_customer" || isCreate(i)) && i.status !== "done")
      .sort((a, b) => a.seq - b.seq)
      .map(({ id, kind, fn, args, label, customer_id, created_at }) => ({ id, kind, fn, args, label, customer_id, created_at }));
  }

  // شكل مختصر للنقل (عشان رمز الـ QR يكون أقصر): رقم العملية والزبون بيتشالوا من args لأنهم مكررين
  static #pack(it) {
    if (isCreate(it)) return [it.id, "c", it.customer_id, it.created_at, it.args.p];
    const { p_client_uuid: _u, p_customer: _c, ...rest } = it.args;
    return [it.id, it.fn === "submit_reading" ? "r" : "p", it.customer_id, it.created_at, rest];
  }

  #unpack([id, f, customerId, createdAt, rest], names) {
    if (f === "c") {
      names[customerId] = rest?.name;
      return { id, fn: "save_customer", kind: "customer", customer_id: customerId, created_at: createdAt, label: `مشترك جديد: ${rest?.name ?? ""}`, args: { p: rest } };
    }
    const fn = f === "r" ? "submit_reading" : f === "p" ? "record_payment" : String(f);
    const name = this.#app.store.customer(customerId)?.name ?? names[customerId] ?? "مشترك";
    const label = fn === "submit_reading" ? `قراءة ${name}` : `دفعة ${Number(rest?.p_amount ?? 0)} ₪ من ${name}`;
    return { id, fn, kind: fn === "submit_reading" ? "reading" : "payment", customer_id: customerId, created_at: createdAt, label,
      args: { ...rest, p_client_uuid: id, p_customer: customerId } };
  }

  static summary(items) {
    const c = items.filter((i) => i.fn === "save_customer").length;
    const r = items.filter((i) => i.fn === "submit_reading").length;
    const p = items.filter((i) => i.fn === "record_payment").length;
    return [c && `مشتركون جدد ${c}`, r && `قراءات ${r}`, p && `دفعات ${p}`].filter(Boolean).join("، ") || "لا توجد عمليات";
  }

  async encode(items) {
    if (!items.length) throw new Error("لا توجد عمليات معلّقة على هذا الجهاز، فجميع العمليات مُزامَنة أو لا يوجد جديد");
    const s = this.#app.store;
    const payload = { v: 2, cid: this.#companyId, by: s.profile.full_name || s.profile.username, at: new Date().toISOString(), i: items.map(OffSync.#pack) };
    const raw = enc.encode(JSON.stringify(payload));
    const zipped = window.CompressionStream ? await zip(raw) : null;
    const body = zipped ?? raw;
    const sig = await this.#sign(body);
    const all = new Uint8Array(sig.length + body.length);
    all.set(sig);
    all.set(body, sig.length);
    return (zipped ? "Z" : "R") + b64u(all);
  }

  static chunks(data, size) {
    const id = Math.random().toString(36).slice(2, 6).padEnd(4, "0");
    const n = Math.max(1, Math.ceil(data.length / size));
    return Array.from({ length: n }, (_, i) => `${PREFIX}.${id}.${i + 1}.${n}.${data.slice(i * size, (i + 1) * size)}`);
  }

  // ---------- الاستقبال ----------
  resetIncoming() { this.#incoming = null; }
  get progress() { const R = this.#incoming; return R ? { got: Object.keys(R.parts).length, of: R.n } : null; }
  get complete() { const R = this.#incoming; return !!R?.n && Object.keys(R.parts).length === R.n; }

  /** أي نص فيه رموز (من الكاميرا أو ملف أو رسالة ملصوقة). بيرجع عدد الأجزاء الجديدة */
  feed(text) {
    const re = /AD1\.([0-9a-z]{4})\.(\d+)\.(\d+)\.([A-Za-z0-9_-]+)/g;
    let m;
    let got = 0;
    this.#incoming ??= { id: "", n: 0, parts: {} };
    const R = this.#incoming;
    while ((m = re.exec(String(text ?? "")))) {
      if (R.id && R.id !== m[1]) { R.parts = {}; } // رمز جديد غير اللي كنا عم نستقبله
      R.id = m[1];
      R.n = Number(m[3]);
      if (!R.parts[m[2]]) { R.parts[m[2]] = m[4]; got++; }
    }
    return got;
  }

  async decode() {
    const R = this.#incoming;
    let data = "";
    for (let i = 1; i <= R.n; i++) data += R.parts[i];
    const flag = data[0];
    const all = unb64u(data.slice(1));
    const sig = all.slice(0, 8);
    const body = all.slice(8);
    const want = await this.#sign(body);
    if (want.some((b, i) => b !== sig[i])) throw new Error("الرمز غير صالح: إما أنه لا يخص شركتك أو أنه غير مكتمل");
    if (flag === "Z" && !window.DecompressionStream) throw new Error("لا يستطيع هذا الجهاز قراءة الرمز (يلزم تحديث نظام التشغيل)");
    const p = JSON.parse(dec.decode(flag === "Z" ? await zip(body, true) : body));
    if (p.cid !== this.#companyId) throw new Error("هذا الرمز يخص شركة أخرى");
    const names = {};
    if (p.v === 2) p.items = (p.i ?? []).map((x) => this.#unpack(x, names));
    return p;
  }

  /** شو رح يصير قبل الدمج */
  plan(payload) {
    const { outbox, store } = this.#app;
    const mine = new Set(outbox.items.map((i) => i.id));
    const res = { add: [], same: 0, skipped: [], warn: [] };
    const fresh = new Set(); // مشتركين جدد جايين بنفس الرمز
    for (const it of payload.items ?? []) {
      const valid = it.fn === "save_customer"
        ? UUID_RE.test(String(it.id)) && it.customer_id === it.id && it.args?.p?.new_id === it.id && !!String(it.args.p.name ?? "").trim()
        : ALLOWED.has(it.fn) && UUID_RE.test(String(it.id)) && it.args?.p_client_uuid === it.id;
      if (!valid) { res.skipped.push("عملية غير معروفة"); continue; }
      if (mine.has(it.id)) { res.same++; continue; }
      if (it.fn === "save_customer") {
        // موجود على هالجهاز (تزامن مع الخادم أو وصل من قبل)
        if (store.customer(it.customer_id)) { res.same++; continue; }
        fresh.add(it.customer_id);
        res.add.push(it);
        continue;
      }
      const c = store.customer(it.customer_id);
      if (!c && !fresh.has(it.customer_id)) { res.skipped.push(`${it.label}: المشترك غير موجود على هذا الجهاز (يُرجى المزامنة عبر الإنترنت أولاً)`); continue; }
      if (it.fn === "submit_reading") {
        if (it.args.p_cycle !== store.state.cycle?.id) { res.skipped.push(`${it.label}: تابعة لدورة أخرى`); continue; }
        const dupe = outbox.items.find((o) => o.fn === "submit_reading" && o.customer_id === it.customer_id && o.args?.p_cycle === it.args.p_cycle);
        if (dupe || c?.read_this_cycle) {
          const here = dupe ? Number(dupe.args.p_value) : Number(c.current_value);
          if (here !== Number(it.args.p_value)) {
            res.warn.push(`${c?.name ?? it.label}: سُجّلت قراءتان مختلفتان على الجهازين (هنا ${here}، وهناك ${it.args.p_value}). تُعتمد القراءة التي تصل إلى الخادم أولاً، وتُحال الأخرى إلى المدير لمراجعتها.`);
          }
        }
      }
      res.add.push(it);
    }
    return res;
  }

  /** الدمج: العمليات بتنضاف لصندوق الصادر وبتبيّن بالشاشات فوراً، وبتوصل للسيرفر أول ما يرجع النت */
  async merge(plan, from) {
    const { outbox, store, db } = this.#app;
    await db.set(`offsync-undo:${store.profile.id}`, { at: new Date().toISOString(), from, ids: plan.add.map((i) => i.id), customers: store.state.customers });
    for (const it of plan.add) {
      await outbox.add({ ...it, label: `${it.label} (من ${from})`, imported: true }, { sync: false });
      applyEffect(store, it);
    }
    outbox.sync();
  }

  async undoInfo() {
    return this.#app.db.get(`offsync-undo:${this.#app.store.profile.id}`).catch(() => null);
  }

  /** تراجع عن آخر دمج: بتنشال العمليات اللي لسا ما وصلت للسيرفر، والبيانات بترجع زي ما كانت */
  async undo() {
    const { outbox, store, db } = this.#app;
    const info = await this.undoInfo();
    if (!info) return { removed: 0 };
    const ids = new Set(info.ids);
    let removed = 0;
    for (const it of outbox.items) {
      if (ids.has(it.id)) { await outbox.discard(it.id); removed++; }
    }
    await store.setState({ customers: info.customers });
    // العمليات اللي انعملت على هالجهاز بعد الدمج بتضل (اللي قبله موجودة أصلاً بالنسخة المحفوظة)
    for (const it of outbox.items) if (it.created_at > info.at) applyEffect(store, it);
    await db.set(`offsync-undo:${store.profile.id}`, null);
    return { removed, synced: info.ids.length - removed };
  }
}
