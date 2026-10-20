// تخزين محلي بـ IndexedDB: نسخة من بيانات الشركة + صندوق الصادر (Outbox)

const DB_NAME = "addad";
const DB_VERSION = 1;

export class LocalDb {
  #dbp = null;

  #open() {
    if (this.#dbp) return this.#dbp;
    this.#dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
        if (!db.objectStoreNames.contains("outbox")) db.createObjectStore("outbox", { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.#dbp;
  }

  async #tx(store, mode, fn) {
    const db = await this.#open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const st = tx.objectStore(store);
      let result;
      Promise.resolve(fn(st)).then((r) => { result = r; });
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  static #req(r) {
    return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  }

  get(key) { return this.#tx("kv", "readonly", (s) => LocalDb.#req(s.get(key))); }
  set(key, value) { return this.#tx("kv", "readwrite", (s) => { s.put(value, key); }); }
  del(key) { return this.#tx("kv", "readwrite", (s) => { s.delete(key); }); }
  clearKv() { return this.#tx("kv", "readwrite", (s) => { s.clear(); }); }

  outboxAll() {
    return this.#tx("outbox", "readonly", (s) => LocalDb.#req(s.getAll()))
      .then((rows) => rows.sort((a, b) => a.seq - b.seq));
  }
  outboxPut(item) { return this.#tx("outbox", "readwrite", (s) => { s.put(item); }); }
  outboxDel(id) { return this.#tx("outbox", "readwrite", (s) => { s.delete(id); }); }
}
