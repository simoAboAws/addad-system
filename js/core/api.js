// الاتصال بـ Supabase. كل العمليات الحساسة عبر دوال RPC على السيرفر.
import { CONFIG } from "../config.js";

export const USER_DOMAIN = "addad.local";
const STORAGE_KEY = "addad.auth";

export class ApiError extends Error {
  constructor(message, { code = null, network = false, status = 0 } = {}) {
    super(message);
    this.code = code;
    this.network = network;
    this.status = status;
  }
}

const NETWORK_RE = /fetch|network|load failed|timeout|ECONN|Failed to fetch|NetworkError/i;

export class Api {
  #sb;

  constructor() {
    if (!window.supabase?.createClient) throw new Error("مكتبة Supabase غير محمّلة");
    this.#sb = window.supabase.createClient(CONFIG.url, CONFIG.key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: STORAGE_KEY },
      realtime: { params: { eventsPerSecond: 5 } },
    });
  }

  get client() { return this.#sb; }

  static usernameToEmail(username) {
    return `${String(username).trim().toLowerCase()}@${USER_DOMAIN}`;
  }

  static #wrap(error, status = 0) {
    if (!error) return null;
    const msg = error.message ?? String(error);
    const network = NETWORK_RE.test(msg) || (typeof navigator !== "undefined" && navigator.onLine === false);
    if (network) return new ApiError("لا يوجد اتصال بالإنترنت", { network: true });
    if (/JWT|jwt expired|refresh token/i.test(msg) || status === 401) {
      return new ApiError("انتهت الجلسة. يُرجى تسجيل الدخول مجدداً", { code: "auth", status: 401 });
    }
    if (error.code === "42501" || /permission denied/i.test(msg)) {
      return new ApiError("ليس لديك صلاحية لتنفيذ هذه العملية", { code: "forbidden", status });
    }
    return new ApiError(msg, { code: error.hint || error.code || null, status });
  }

  /** بدون نت: فشل فوري بدل ما الطلب يعلق (supabase-js بيستنّى تجديد التوكن) */
  static #offline() {
    if (typeof navigator !== "undefined" && navigator.onLine === false) throw new ApiError("لا يوجد اتصال بالإنترنت", { network: true });
  }

  // ---------- الدخول ----------
  async signIn(username, password) {
    const { data, error } = await this.#sb.auth.signInWithPassword({ email: Api.usernameToEmail(username), password });
    if (error) {
      if (NETWORK_RE.test(error.message)) throw new ApiError("لا يوجد اتصال بالإنترنت", { network: true });
      throw new ApiError("اسم المستخدم أو كلمة المرور غير صحيحة", { code: "invalid_credentials" });
    }
    return data.session;
  }

  async signOut() {
    try { await this.#sb.auth.signOut({ scope: "local" }); } catch { /* حتى بدون نت */ }
  }

  async session() {
    // بدون نت: ما بنستنّى supabase-js (لما التوكن منتهي بيضل يحاول يجدّده حوالي 30 ثانية)
    if (navigator.onLine !== false) {
      try {
        const res = await Promise.race([this.#sb.auth.getSession(), new Promise((r) => setTimeout(() => r(null), 4000))]);
        if (res?.data?.session) return res.data.session;
        if (res && !res.error) return null; // ما في جلسة أصلاً (أو انلغت)
      } catch { /* الشبكة */ }
    }
    // بدون نت والتوكن انتهى: الجلسة المحفوظة بتضل صالحة على الجهاز، وبتتجدد لحالها أول ما يرجع النت.
    // (لو الجلسة انلغت فعلاً، supabase-js بيمسحها وبيطلع شاشة الدخول.)
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
      if (saved?.user?.id && saved.refresh_token) return { ...saved, offline: true };
    } catch { /* ما في جلسة */ }
    return null;
  }

  /** بعد خطأ «جلسة منتهية»: بنحاول نجدّدها. "ok" | "offline" | "invalid" */
  async recoverSession() {
    try {
      const { data, error } = await this.#sb.auth.refreshSession();
      if (data?.session) return "ok";
      if (error && (NETWORK_RE.test(error.message) || error.status === 0 || navigator.onLine === false)) return "offline";
      return "invalid";
    } catch (e) {
      return NETWORK_RE.test(String(e?.message)) ? "offline" : "invalid";
    }
  }

  onAuthChange(cb) {
    return this.#sb.auth.onAuthStateChange((event, session) => cb(event, session));
  }

  // ---------- البيانات ----------
  async rpc(fn, args = {}) {
    Api.#offline();
    let res;
    try {
      res = await this.#sb.rpc(fn, args);
    } catch (e) {
      throw Api.#wrap(e);
    }
    if (res.error) throw Api.#wrap(res.error, res.status);
    return res.data;
  }

  /** select مع دالة بناء: api.select("customers", q => q.eq("id", x)) */
  async select(table, build = (q) => q, columns = "*") {
    Api.#offline();
    let res;
    try {
      res = await build(this.#sb.from(table).select(columns));
    } catch (e) {
      throw Api.#wrap(e);
    }
    if (res.error) throw Api.#wrap(res.error, res.status);
    return res.data;
  }

  /** كل الصفوف حتى لو أكثر من حد الألف */
  async selectAll(table, build = (q) => q, columns = "*", page = 1000) {
    const out = [];
    for (let from = 0; ; from += page) {
      const rows = await this.select(table, (q) => build(q).range(from, from + page - 1), columns);
      out.push(...rows);
      if (rows.length < page) return out;
    }
  }

  async insert(table, row) {
    Api.#offline();
    const res = await this.#sb.from(table).insert(row).select().single();
    if (res.error) throw Api.#wrap(res.error, res.status);
    return res.data;
  }

  async remove(table, id) {
    Api.#offline();
    const res = await this.#sb.from(table).delete().eq("id", id);
    if (res.error) throw Api.#wrap(res.error, res.status);
  }

  async invoke(fn, body) {
    Api.#offline();
    let res;
    try {
      res = await this.#sb.functions.invoke(fn, { body });
    } catch (e) {
      throw Api.#wrap(e);
    }
    if (res.error) {
      let msg = res.error.message;
      try {
        const j = await res.error.context?.json?.();
        if (j?.error) msg = j.error;
      } catch { /* الرد مش JSON */ }
      if (/Failed to send a request|fetch/i.test(msg)) throw new ApiError("لا يوجد اتصال بالإنترنت، أو أن الخدمة غير متاحة حالياً", { network: true });
      throw new ApiError(msg, { status: res.error.context?.status ?? 0 });
    }
    return res.data;
  }

  // ---------- Realtime ----------
  subscribeNotifications(companyId, onInsert) {
    const ch = this.#sb.channel(`notif-${companyId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `company_id=eq.${companyId}` },
        (p) => onInsert(p.new))
      .subscribe();
    return () => this.#sb.removeChannel(ch);
  }
}
