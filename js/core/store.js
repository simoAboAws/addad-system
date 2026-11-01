// حالة التطبيق: بيانات الشركة مخزّنة محلياً (تشتغل بدون نت) وبتتحدّث من السيرفر

export class Store extends EventTarget {
  #api;
  #db;
  #cacheKey = null;
  state = {
    user: null, profile: null, company: null, settings: null, cycle: null,
    customers: [], smsStatus: null, unread: 0, lastSync: null, online: navigator.onLine,
  };

  constructor(api, db) {
    super();
    this.#api = api;
    this.#db = db;
    window.addEventListener("online", () => this.#set({ online: true }));
    window.addEventListener("offline", () => this.#set({ online: false }));
  }

  // ---------- صلاحيات ----------
  get profile() { return this.state.profile; }
  get isPlatform() { return this.state.profile?.role === "platform_admin"; }
  get isAdmin() { return this.state.profile?.role === "company_admin"; }
  can(perm) {
    const p = this.state.profile;
    if (!p) return false;
    if (p.role === "company_admin") return true;
    return p.role === "staff" && !!p.permissions?.[perm];
  }
  get writable() {
    const c = this.state.company;
    if (!c) return false;
    return c.status === "active" && (!c.expires_at || c.expires_at >= new Date().toISOString().slice(0, 10));
  }
  get features() { return this.state.settings?.features ?? {}; }

  customer(id) { return this.state.customers.find((c) => c.id === id) ?? null; }

  // ---------- تحميل ----------
  async init(user) {
    this.#cacheKey = `cache:${user.id}`;
    const cached = await this.#db.get(this.#cacheKey).catch(() => null);
    const last = await this.#db.get("lastUser").catch(() => null);
    if (last && last !== user.id) await this.#db.clearKv().catch(() => {});
    await this.#db.set("lastUser", user.id).catch(() => {});
    this.state.user = user;
    if (cached) Object.assign(this.state, cached, { user });
    this.#emit("all");
    return !!cached?.profile;
  }

  /** بيرجّع أثر العمليات المعلّقة على الجهاز بعد كل تحديث من السيرفر (main.js بيعطيه) */
  afterRefresh = null;

  async refresh() {
    const patch = await this.#bootstrap() ?? await this.#refreshSlow();
    patch.lastSync = new Date().toISOString();
    this.#set(patch);
    this.afterRefresh?.();
    await this.#save();
    return this.state;
  }

  /** كل بيانات الحساب بطلب واحد (app_bootstrap). null = الدالة مش منشورة لسا، فبنرجع للطريقة القديمة */
  async #bootstrap() {
    let data;
    try {
      data = await this.#api.rpc("app_bootstrap");
    } catch (e) {
      if (/app_bootstrap|PGRST202|Could not find the function/i.test(`${e.message} ${e.code}`)) return null;
      throw e;
    }
    if (!data?.profile) throw new Error("لا يوجد ملف تعريف لهذا الحساب. يُرجى تشغيل schema.sql ثم إنشاء الحساب مجدداً");
    const patch = { profile: data.profile };
    if (data.profile.company_id) {
      Object.assign(patch, { company: data.company ?? null, settings: data.settings ?? null, cycle: data.cycle ?? null, customers: data.customers ?? [] });
      if (data.profile.role === "company_admin") Object.assign(patch, { smsStatus: data.smsStatus ?? null, unread: data.unread ?? 0 });
    }
    return patch;
  }

  async #refreshSlow() {
    const uid = this.state.user.id;
    const [profile] = await this.#api.select("profiles", (q) => q.eq("id", uid));
    if (!profile) throw new Error("لا يوجد ملف تعريف لهذا الحساب. يُرجى تشغيل schema.sql ثم إنشاء الحساب مجدداً");
    const patch = { profile };
    if (profile.company_id) {
      const cid = profile.company_id;
      const [company, settings, cycles, customers] = await Promise.all([
        this.#api.select("companies", (q) => q.eq("id", cid)).then((r) => r[0] ?? null),
        this.#api.select("company_settings", (q) => q.eq("company_id", cid)).then((r) => r[0] ?? null),
        this.#api.select("cycles", (q) => q.eq("company_id", cid).order("number", { ascending: false }).limit(1)),
        this.#api.selectAll("customer_overview", (q) => q.eq("company_id", cid).order("route_order").order("account_no")),
      ]);
      const tiers = await this.#api.rpc("price_tiers_json", { p_company: cid }).catch(() => []);
      Object.assign(patch, { company, settings: settings && { ...settings, price_tiers: tiers ?? [] }, cycle: cycles[0] ?? null, customers });
      if (profile.role === "company_admin") {
        const [sms, unread] = await Promise.all([
          this.#api.rpc("sms_status").catch(() => null),
          this.#api.client.from("notifications").select("id", { count: "exact", head: true })
            .eq("company_id", cid).is("read_at", null).then((r) => r.count ?? 0),
        ]);
        patch.smsStatus = sms;
        patch.unread = unread;
      }
    }
    return patch;
  }

  async refreshCustomer(id) {
    const [row] = await this.#api.select("customer_overview", (q) => q.eq("id", id));
    if (!row) return null;
    this.upsertCustomer(row);
    return row;
  }

  async refreshCycle() {
    const cid = this.state.profile.company_id;
    const cycles = await this.#api.select("cycles", (q) => q.eq("company_id", cid).order("number", { ascending: false }).limit(1));
    this.#set({ cycle: cycles[0] ?? null });
    await this.#save();
  }

  upsertCustomer(row) {
    const list = [...this.state.customers];
    const i = list.findIndex((c) => c.id === row.id);
    if (i >= 0) list[i] = row; else list.push(row);
    this.#set({ customers: list });
    this.#save();
  }

  /** شيل مشترك من القائمة المحلية (مشترك جديد رفضه السيرفر أو انحذفت عمليته) */
  removeCustomer(id) {
    this.#set({ customers: this.state.customers.filter((c) => c.id !== id) });
    this.#save();
  }

  /** تعديل محلي مؤقت (قبل التزامن) */
  patchCustomer(id, patch) {
    const c = this.customer(id);
    if (!c) return;
    this.upsertCustomer({ ...c, ...patch, _pending: true });
  }

  setState(patch) { this.#set(patch); return this.#save(); }

  async clear() {
    this.state = { user: null, profile: null, company: null, settings: null, cycle: null, customers: [], smsStatus: null, unread: 0, lastSync: null, online: navigator.onLine };
    await this.#db.clearKv().catch(() => {});
  }

  #set(patch) {
    Object.assign(this.state, patch);
    this.#emit(Object.keys(patch));
  }

  #saveTimer = null;
  #save() {
    if (!this.#cacheKey) return Promise.resolve();
    clearTimeout(this.#saveTimer);
    return new Promise((resolve) => {
      this.#saveTimer = setTimeout(async () => {
        const { user, online, ...rest } = this.state;
        await this.#db.set(this.#cacheKey, rest).catch(() => {});
        resolve();
      }, 150);
    });
  }

  #emit(keys) {
    this.dispatchEvent(new CustomEvent("change", { detail: { keys: Array.isArray(keys) ? keys : [keys] } }));
  }
}
