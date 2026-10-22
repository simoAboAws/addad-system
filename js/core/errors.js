// سجل أخطاء الأجهزة: أي خطأ غير متوقع بالتطبيق بينحفظ على الجهاز (حتى بدون نت)،
// وبيترفع لقاعدة البيانات لما يكون في نت وجلسة. مطوّر المنصة بيشوفه من لوحته.
const QUEUE_KEY = "addad.errq";
const MAX_QUEUE = 30;
// أخطاء مالها علاقة بالتطبيق (إضافات المتصفح، انقطاع النت...) ما بنسجّلها
const NOISE = /ResizeObserver loop|^Script error\.?$|Failed to fetch|NetworkError|Load failed|لا يوجد اتصال|ما في اتصال|chrome-extension:|moz-extension:|safari-extension:/i;

class ErrorReporter {
  #api = null;
  #seen = new Map(); // نفس الخطأ بنفس الجلسة: بيزيد العدّاد بدل ما يتكرر
  #flushing = false;

  constructor() {
    window.addEventListener("error", (e) => this.report(e.error ?? e.message, { kind: "error", where: e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : "" }));
    window.addEventListener("unhandledrejection", (e) => this.report(e.reason, { kind: "promise" }));
    window.addEventListener("online", () => this.flush());
  }

  /** بعد الدخول: من هون بيقدر يرفع */
  attach(api) {
    this.#api = api;
    this.flush();
  }

  report(err, { kind = "error", where = "" } = {}) {
    const message = String(err?.message ?? err ?? "").slice(0, 500);
    const stack = String(err?.stack ?? where ?? "").slice(0, 3000);
    if (!message || NOISE.test(message) || NOISE.test(stack) || err?.network) return;
    const key = `${message}|${stack.slice(0, 200)}`;
    const q = ErrorReporter.#read();
    const seen = this.#seen.get(key);
    if (seen) {
      const item = q.find((x) => x.id === seen);
      if (item) { item.hits++; ErrorReporter.#write(q); }
      return;
    }
    const item = {
      id: crypto.randomUUID?.() ?? String(Date.now() + Math.random()), kind, message, stack, hits: 1,
      route: location.hash.slice(0, 200), ua: navigator.userAgent.slice(0, 300),
      version: document.querySelector('meta[name="app-version"]')?.content ?? "", at: new Date().toISOString(),
    };
    this.#seen.set(key, item.id);
    q.push(item);
    ErrorReporter.#write(q.slice(-MAX_QUEUE));
    setTimeout(() => this.flush(), 2000);
  }

  async flush() {
    if (!this.#api || this.#flushing || navigator.onLine === false) return;
    const q = ErrorReporter.#read();
    if (!q.length) return;
    this.#flushing = true;
    try {
      const batch = q.slice(0, 20);
      await this.#api.rpc("log_client_errors", { p_items: batch.map(({ id: _id, ...rest }) => rest) });
      const sent = new Set(batch.map((x) => x.id));
      ErrorReporter.#write(ErrorReporter.#read().filter((x) => !sent.has(x.id)));
    } catch {
      // بنحاول مرة ثانية لما يرجع النت أو بالخطأ الجاي (الدالة ممكن تكون مش منشورة لسا)
    } finally {
      this.#flushing = false;
    }
  }

  static #read() {
    try { return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]"); } catch { return []; }
  }

  static #write(q) {
    try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); } catch { /* التخزين ممتلئ */ }
  }
}

export const errors = new ErrorReporter();
