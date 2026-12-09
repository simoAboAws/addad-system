// تفاصيل كل الزبائن (كشف الحساب، القراءات، الدفعات) محفوظة على الجهاز عشان تفتح بدون نت.
// بتتحدّث بالخلفية مع النت (مرة كل 6 ساعات بالكثير، عشان ما نستهلك من حصة Supabase المجانية)،
// وكل ما ينفتح زبون مع نت بيتحدّث هو لحاله.
const EVERY_MS = 6 * 3600 * 1000;
const SINCE_DAYS = 400; // القراءات والدفعات من آخر سنة تقريباً (الدفتر كامل عشان الرصيد)

export class CustomerHistory {
  #app;
  #cache = null; // { at, by: { [customerId]: {ledger, readings, edits, payments, disc} } }
  #running = null;

  constructor(app) {
    this.#app = app;
  }

  get #key() { return `hist:${this.#app.store.profile?.company_id}`; }

  async #load() {
    if (!this.#cache) this.#cache = (await this.#app.db.get(this.#key).catch(() => null)) ?? { at: null, by: {} };
    return this.#cache;
  }

  async get(customerId) {
    return (await this.#load()).by[customerId] ?? null;
  }

  get lastAt() { return this.#cache?.at ?? null; }

  async put(customerId, data) {
    const c = await this.#load();
    c.by[customerId] = data;
    await this.#app.db.set(this.#key, c).catch(() => {});
  }

  /** تنزيل تفاصيل كل الزبائن (للمدير ومين معه صلاحية الزبائن أو الدفعات) */
  prefetch({ force = false } = {}) {
    const s = this.#app.store;
    if (!s.profile?.company_id || !(s.isAdmin || s.can("customers") || s.can("payments"))) return Promise.resolve(false);
    this.#running ??= this.#run(force).finally(() => { this.#running = null; });
    return this.#running;
  }

  async #run(force) {
    const c = await this.#load();
    if (!force && c.at && Date.now() - new Date(c.at).getTime() < EVERY_MS) return false;
    if (navigator.onLine === false) return false;
    const { api, store } = this.#app;
    const cid = store.profile.company_id;
    const since = new Date(Date.now() - SINCE_DAYS * 864e5).toISOString();
    try {
      const [ledger, readings, edits, payments, disc, meters] = await Promise.all([
        api.selectAll("ledger", (q) => q.eq("company_id", cid).order("created_at", { ascending: true })),
        api.selectAll("readings", (q) => q.eq("company_id", cid).gte("created_at", since).order("created_at", { ascending: false }), "*, cycles(number, scheduled_date)"),
        api.selectAll("reading_edits", (q) => q.eq("company_id", cid).order("created_at", { ascending: false })),
        api.selectAll("payments", (q) => q.eq("company_id", cid).gte("created_at", since).order("created_at", { ascending: false })),
        api.selectAll("disconnections", (q) => q.eq("company_id", cid).order("created_at", { ascending: false })),
        api.selectAll("meter_changes", (q) => q.eq("company_id", cid).order("created_at", { ascending: false })).catch((e) => { if (e.network) throw e; return []; }),
      ]);
      const by = {};
      const slot = (id) => (by[id] ??= { ledger: [], readings: [], edits: [], payments: [], disc: [], meters: [] });
      for (const r of ledger) slot(r.customer_id).ledger.push(r);
      for (const r of readings) { const x = slot(r.customer_id); if (x.readings.length < 30) x.readings.push(r); }
      for (const r of edits) slot(r.customer_id).edits.push(r);
      for (const r of payments) { const x = slot(r.customer_id); if (x.payments.length < 50) x.payments.push(r); }
      for (const r of disc) { const x = slot(r.customer_id); if (x.disc.length < 10) x.disc.push(r); }
      for (const r of meters) { const x = slot(r.customer_id); if (x.meters.length < 20) x.meters.push(r); }
      this.#cache = { at: new Date().toISOString(), by };
      await this.#app.db.set(this.#key, this.#cache);
      return true;
    } catch {
      return false; // المرة الجاية
    }
  }
}
