// صندوق الصادر: كل قراءة أو دفعة بتنحفظ بالجهاز أولاً بـ UUID، وبتتزامن أول ما يرجع النت.

let seqCounter = 0;

export class Outbox extends EventTarget {
  #api;
  #db;
  #items = [];
  #syncing = false;
  #userId = null;
  #timer = null;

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
    if (this.#syncing || !this.#userId) return;
    if (navigator.onLine === false) return;
    this.#syncing = true;
    this.#emit();
    try {
      for (const item of [...this.#items].sort((a, b) => a.seq - b.seq)) {
        if (item.status !== "pending") continue;
        try {
          const result = await this.#api.rpc(item.fn, item.args);
          await this.#db.outboxDel(item.id);
          this.#items = this.#items.filter((i) => i.id !== item.id);
          this.dispatchEvent(new CustomEvent("synced", { detail: { item, result } }));
        } catch (e) {
          if (e.network || e.code === "auth") break;
          item.status = "failed";
          item.error = e.message;
          await this.#db.outboxPut(item);
          this.dispatchEvent(new CustomEvent("failed", { detail: { item, error: e } }));
        }
        this.#emit();
      }
    } finally {
      this.#syncing = false;
      this.#emit();
    }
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
