// صندوق الصادر: كل قراءة أو دفعة أو مشترك جديد بينحفظ بالجهاز أولاً بـ UUID، وبيتزامن أول ما يرجع النت.
// الترتيب محفوظ: المشترك الجديد بيرتفع قبل قراءاته ودفعاته، وإذا فشل بتستنّاه عملياته.
import { isCreate } from "./effects.js";

let seqCounter = 0;

export class Outbox extends EventTarget {
  #api;
  #db;
  #items = [];
  #syncing = false;
  #userId = null;
  #timer = null;
  #again = false;

  constructor(api, db) {
    super();
    this.#api = api;
    this.#db = db;
    window.addEventListener("online", () => this.sync());
  }

  async load(userId) {
    this.#userId = userId;
    this.#items = (await this.#db.outboxAll()).filter((i) => i.user_id === userId);
    this.#emit();
    clearInterval(this.#timer);
    this.#timer = setInterval(() => { if (this.pendingCount) this.sync(); }, 30000);
  }

  get items() { return [...this.#items]; }
  get pendingCount() { return this.#items.filter((i) => i.status === "pending").length; }
  get failedCount() { return this.#items.filter((i) => i.status === "failed").length; }
  get syncing() { return this.#syncing; }

  /** عملية إنشاء المشترك اللي لسا ما تزامنت (لو المشترك جديد على هالجهاز) */
  createOf(customerId) {
    return this.#items.find((i) => isCreate(i) && i.customer_id === customerId) ?? null;
  }

  /** العملية بتستنّى إنشاء مشتركها (اللي فشل أو لسا ما ارتفع) */
  waitsForCustomer(item) {
    if (isCreate(item)) return false;
    const c = this.createOf(item.customer_id);
    return !!c && c.seq < item.seq;
  }

  pendingFor(customerId) {
    return this.#items.filter((i) => i.customer_id === customerId);
  }

  /** @param {{id, kind, fn, args, label, customer_id}} item */
  async add(item, { sync = true } = {}) {
    const full = { ...item, user_id: this.#userId, seq: Date.now() * 1000 + (seqCounter++ % 1000), status: "pending", error: null, created_at: item.created_at ?? new Date().toISOString() };
    await this.#db.outboxPut(full);
    this.#items.push(full);
    this.#emit();
    if (sync) this.sync();
    return full;
  }

  /** بينتظر نتيجة عملية معيّنة (لو في نت) */
  waitFor(id, timeout = 10000) {
    return new Promise((resolve) => {
      const done = (e) => {
        if (e.detail.item.id !== id) return;
        cleanup();
        resolve(e.detail);
      };
      const t = setTimeout(() => { cleanup(); resolve({ timeout: true }); }, timeout);
      const cleanup = () => {
        clearTimeout(t);
        this.removeEventListener("synced", done);
        this.removeEventListener("failed", done);
      };
      this.addEventListener("synced", done);
      this.addEventListener("failed", done);
    });
  }

  async sync() {
    if (this.#syncing) { this.#again = true; return; }
    if (!this.#userId || navigator.onLine === false) return;
    this.#syncing = true;
    this.#again = false;
    this.#emit();
    // مشتركين جدد ما ارتفعوا (فشلوا أو لسا): عملياتهم بتستنّى
    const blocked = new Set();
    try {
      for (const item of [...this.#items].sort((a, b) => a.seq - b.seq)) {
        if (item.status !== "pending" || blocked.has(item.customer_id)) {
          if (isCreate(item)) blocked.add(item.customer_id);
          continue;
        }
        try {
          const result = await this.#send(item);
          await this.#db.outboxDel(item.id);
          this.#items = this.#items.filter((i) => i.id !== item.id);
          this.dispatchEvent(new CustomEvent("synced", { detail: { item, result } }));
        } catch (e) {
          if (e.network || e.code === "auth") break;
          item.status = "failed";
          item.error = e.message;
          if (isCreate(item)) blocked.add(item.customer_id);
          await this.#db.outboxPut(item);
          this.dispatchEvent(new CustomEvent("failed", { detail: { item, error: e } }));
        }
        this.#emit();
      }
    } finally {
      this.#syncing = false;
      this.#emit();
    }
    // عمليات انضافت أثناء المزامنة
    if (this.#again) this.sync();
  }

  /** إرسال عملية: إذا الجلسة انتهت (بعد ما رجع النت مثلاً) بتتجدد مرة وحدة والعملية بتنعاد فوراً بدل ما تستنّى */
  async #send(item) {
    try {
      return await this.#api.rpc(item.fn, item.args);
    } catch (e) {
      if (e.code !== "auth" || (await this.#api.recoverSession()) !== "ok") throw e;
      return this.#api.rpc(item.fn, item.args);
    }
  }

  /** تعديل عملية محفوظة (مثلاً تصحيح بيانات مشترك جديد رفضه السيرفر) وإعادة إرسالها */
  async update(id, patch) {
    const item = this.#items.find((i) => i.id === id);
    if (!item) return null;
    Object.assign(item, patch, { status: "pending", error: null });
    await this.#db.outboxPut(item);
    this.#emit();
    this.sync();
    return item;
  }

  async retry(id) {
    const item = this.#items.find((i) => i.id === id);
    if (!item) return;
    item.status = "pending";
    item.error = null;
    await this.#db.outboxPut(item);
    this.#emit();
    this.sync();
  }

  async discard(id) {
    await this.#db.outboxDel(id);
    this.#items = this.#items.filter((i) => i.id !== id);
    this.#emit();
  }

  #emit() {
    this.dispatchEvent(new CustomEvent("change"));
  }
}
