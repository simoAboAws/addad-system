// لوحة المدير: الدورة الحالية، البطاقات المالية، المتأخرين، الرسم البياني، توزيع الدفعات، التنبيهات
import { h, icon, svgEl, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Modal, Toast, field, input, busy, METHODS, emptyState, sectionTitle, spinner } from "../ui/components.js";
import { openPaymentModal, sendReminders, finishOpening } from "./actions.js";

export class DashboardView {
  #app;
  #el;
  #stats = null;
  #notes = [];
  #onStore;

  constructor(app) {
    this.#app = app;
    this.#el = h("div", { class: "page dashboard" });
    this.#onStore = () => this.#draw();
    app.store.addEventListener("change", this.#onStore);
    this.#draw();
    // آخر أرقام من السيرفر محفوظة على الجهاز: بتظهر فوراً لحد ما توصل الجديدة
    app.db.get(this.#cacheKey).then((cached) => { if (cached && !this.#stats) { this.#stats = cached; this.#draw(); } }).catch(() => {});
    this.#load();
  }

  get #cacheKey() { return `dash:${this.#app.store.profile?.id}`; }

  get element() { return this.#el; }

  async #load() {
    const { api, store } = this.#app;
    try {
      const [stats, notes] = await Promise.all([
        api.rpc("dashboard_stats"),
        api.select("notifications", (q) => q.eq("company_id", store.profile.company_id).is("read_at", null).order("created_at", { ascending: false }).limit(6)),
      ]);
      this.#stats = stats;
      this.#notes = notes;
      this.#draw();
      this.#app.db.set(this.#cacheKey, stats).catch(() => {});
    } catch (e) {
      if (!e.network) Toast.error(e.message);
      this.#draw();
    }
  }

  /** بدون نت: أرقام تقريبية من البيانات المحلية */
  #localStats() {
    const { customers, cycle } = this.#app.store.state;
    const active = customers.filter((c) => c.status !== "archived");
    return {
      cycle, customers_total: active.length,
      readings_done: active.filter((c) => c.read_this_cycle).length,
      messages_sent: 0, messages_failed: 0,
      due_cycle: active.reduce((a, c) => a + Number(c.current_invoice ?? 0), 0),
      collected_cycle: null,
      total_debt: active.reduce((a, c) => a + Math.max(0, Number(c.balance)), 0),
      debtors: active.filter((c) => Number(c.balance) > 0).length,
      methods: {}, history: [], offline: navigator.onLine === false,
    };
  }

  #draw() {
    const st = this.#stats ?? this.#localStats();
    if (!st.cycle?.id) st.cycle = null;
    mount(this.#el,
      this.#cycleBar(st),
      this.#cards(st),
      h("div", { class: "dash-grid" },
        h("section", { class: "card dash-grid__late" }, this.#lateList()),
        h("section", { class: "card dash-grid__chart" }, sectionTitle("التحصيل خلال آخر 8 دورات"), this.#chart(st.history ?? [])),
        h("section", { class: "card dash-grid__methods" }, sectionTitle("توزيع الدفعات في الدورة الحالية"), this.#methods(st.methods ?? {})),
        h("section", { class: "card dash-grid__alerts" }, this.#alerts())));
  }

  #cycleBar(st) {
    const cy = st.cycle;
    const { store } = this.#app;
    if (store.state.settings?.opening_round) return this.#openingBar();
    if (!cy) {
      return h("section", { class: "cycle-bar cycle-bar--empty" },
        h("div", {}, h("h2", { text: "مرحباً بك في عدّاد" }), h("p", { text: "ابدأ بإضافة المشتركين، ثم افتح أول دورة قراءات." })),
        h("div", { class: "cycle-bar__actions" },
          h("a", { class: "btn btn--ghost-light", href: "#/customers", text: "المشتركون" }),
          store.writable && h("button", { class: "btn btn--amber", text: `بدء الدورة ${this.#nextNumber()}`, on: { click: () => this.#newCycle() } })));
    }
    const pct = st.customers_total ? Math.round((st.readings_done / st.customers_total) * 100) : 0;
    const collectedPct = st.due_cycle ? Math.round(((st.collected_cycle ?? 0) / st.due_cycle) * 100) : 0;
    return h("section", { class: "cycle-bar" },
      h("div", { class: "cycle-bar__head" },
        h("div", {},
          h("span", { class: "cycle-bar__kicker", text: { open: "الدورة الحالية", sent: "تم إرسال الرسائل", closed: "مغلقة" }[cy.status] }),
          h("h2", { class: "cycle-bar__title", text: `الدورة ${cy.number} – ${Fmt.dayDate(cy.scheduled_date)}` })),
        h("div", { class: "cycle-bar__actions" },
          this.#isReadingDay(cy) && h("a", { class: "btn btn--ghost-light", href: "#/cashbox" }, icon("wallet", 18), h("span", { text: "صندوق الدورة" })),
          h("a", { class: "btn btn--amber", href: "#/messages" }, icon("send", 18), h("span", { text: "إرسال الرسائل" })),
          store.writable && h("button", { class: "btn btn--ghost-light", on: { click: () => this.#newCycle() } }, icon("plus", 18), h("span", { text: "دورة جديدة" })))),
      h("div", { class: "cycle-bar__stats" },
        this.#progress("القراءات", `${st.readings_done}/${st.customers_total}`, pct),
        this.#progress("الرسائل المرسلة", `${st.messages_sent}`, st.readings_done ? Math.round((st.messages_sent / st.readings_done) * 100) : 0),
        this.#progress("التحصيل", st.collected_cycle === null ? "—" : `${collectedPct}%`, collectedPct)),
      st.offline && h("p", { class: "cycle-bar__note", text: "غير متصل: الأرقام المعروضة من آخر مزامنة" }));
  }

  /** الجولة الافتتاحية بعد إعادة الضبط: التقدّم + متابعة + إنهاء */
  #openingBar() {
    const { store } = this.#app;
    const list = store.state.customers.filter((c) => c.status !== "archived");
    const done = list.filter((c) => c.opening_read_at).length;
    const pct = list.length ? Math.round((done / list.length) * 100) : 0;
    return h("section", { class: "cycle-bar" },
      h("div", { class: "cycle-bar__head" },
        h("div", {},
          h("span", { class: "cycle-bar__kicker", text: "بعد إعادة الضبط" }),
          h("h2", { class: "cycle-bar__title", text: "الجولة الافتتاحية: تسجيل القراءات الحقيقية للعدادات" })),
        h("div", { class: "cycle-bar__actions" },
          h("a", { class: "btn btn--amber", href: "#/round" }, icon("gauge", 18), h("span", { text: "متابعة الجولة" })),
          store.writable && h("button", { class: "btn btn--ghost-light", on: { click: () => finishOpening(this.#app).then((ok) => ok && this.#load()) } },
            icon("check", 18), h("span", { text: "إنهاء الجولة الافتتاحية" })))),
      h("div", { class: "cycle-bar__stats" },
        this.#progress("القراءات الافتتاحية", `${done}/${list.length}`, pct)),
      h("p", { class: "cycle-bar__note", text: "تُسجَّل القراءة قراءةَ بداية دون فاتورة. أدخِل الديون السابقة من صفحة كل مشترك، ثم أنهِ الجولة وابدأ الدورة الأولى." }));
  }

  /** يوم القراءة: يوم الدورة المحدد، أو يوم القراءة المعتاد بالإعدادات */
  #isReadingDay(cy) {
    const today = Fmt.isoDate();
    const wd = this.#app.store.state.settings?.reading_weekday ?? 4;
    return cy.scheduled_date === today || new Date().getDay() === wd;
  }

  #progress(label, value, pct) {
    const bar = h("span", { class: "progress__fill" });
    bar.style.width = `${Math.min(100, pct)}%`;
    return h("div", { class: "cycle-stat" },
      h("div", { class: "cycle-stat__row" }, h("span", { text: label }), h("strong", { text: value })),
      h("div", { class: "progress" }, bar));
  }

  #cards(st) {
    const ratio = st.due_cycle ? Math.round(((st.collected_cycle ?? 0) / st.due_cycle) * 100) : 0;
    // href: المربع بيفتح القائمة المقصودة (مثلاً مين عليه مستحقات)
    const card = (label, value, sub, cls, ic, href) => h(href ? "a" : "div", { class: `stat-card stat-card--${cls}${href ? " stat-card--link" : ""}`, ...(href && { href }) },
      h("div", { class: "stat-card__icon" }, icon(ic, 20)),
      h("span", { class: "stat-card__label", text: label }),
      h("strong", { class: "stat-card__value", text: value }),
      sub && h("span", { class: "stat-card__sub", text: sub }));
    return h("section", { class: "stat-cards" },
      card("مستحقات الدورة", Fmt.money(st.due_cycle), `${st.readings_done} فاتورة`, "navy", "receipt"),
      card("المحصّل", st.collected_cycle === null ? "—" : Fmt.money(st.collected_cycle), "من بداية الدورة", "teal", "wallet"),
      card("مجموع الديون", Fmt.money(st.total_debt), `${st.debtors} مشترك عليه مستحقات`, "danger", "alert", st.debtors > 0 ? "#/customers?f=debt&s=debt" : null),
      card("نسبة التحصيل", st.collected_cycle === null ? "—" : `${ratio}%`, st.disconnected ? `${st.disconnected} مفصول` : null, "amber", "chart"));
  }

  #lateList() {
    const late = this.#app.store.state.customers
      .filter((c) => c.pay_status === "late" && c.status !== "archived")
      .sort((a, b) => b.balance - a.balance);
    const head = sectionTitle(`المتأخرون عن السداد (${late.length})`,
      late.length > 0 && h("button", { class: "btn btn--sm btn--ghost", on: { click: () => sendReminders(this.#app, late) } }, icon("send", 16), h("span", { text: "تذكير الجميع" })));
    // «متأخر» = تجاوز مهلة السداد بعد رسالة الفاتورة، وهو غير «عليه مستحقات» (أي رصيد مستحق)
    const grace = Number(this.#app.store.state.settings?.grace_hours ?? 48);
    const note = h("p", { class: "muted late-note", text: `يُعدّ المشترك متأخراً بعد مرور ${grace} ساعة على إرسال رسالة الفاتورة دون سداد.` });
    if (!late.length) return [head, note, emptyState("لا يوجد مشتركون تجاوزوا مهلة السداد", "checkCircle")];
    return [head, note, h("ul", { class: "late-list" }, late.slice(0, 8).map((c) => h("li", { class: "late-item" },
      h("a", { class: "late-item__info", href: `#/customer/${c.id}` },
        h("strong", { text: c.name }),
        h("span", { class: "muted", text: `#${c.account_no} · متأخر منذ ${c.late_days ?? 0} يوم${c.status === "disconnected" ? " · مفصول" : ""}` })),
      h("span", { class: "amount amount--debt", text: Fmt.money(c.balance) }),
      h("div", { class: "late-item__actions" },
        h("button", { class: "icon-btn", attrs: { title: "تذكير", "aria-label": "تذكير" }, on: { click: () => sendReminders(this.#app, [c]) } }, icon("send", 18)),
        h("button", { class: "icon-btn icon-btn--accent", attrs: { title: "تسجيل دفعة", "aria-label": "تسجيل دفعة" }, on: { click: () => openPaymentModal(this.#app, c) } }, icon("wallet", 18)))))),
    late.length > 8 && h("a", { class: "link-more", href: "#/customers?f=late", text: `عرض الكل (${late.length})` })];
  }

  #chart(history) {
    if (!history.length) return this.#stats ? emptyState("لا توجد دورات بعد", "chart") : h("div", { class: "center-pad" }, spinner());
    const W = 480, H = 200, pad = 28, n = history.length;
    const max = Math.max(1, ...history.map((x) => Math.max(Number(x.invoiced), Number(x.collected))));
    const slot = (W - pad) / n, bw = Math.min(18, slot / 3);
    const y = (v) => H - pad - (Number(v) / max) * (H - pad - 10);
    const g = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": "رسم التحصيل" });
    for (let i = 0; i <= 3; i++) {
      const yy = 10 + ((H - pad - 10) * i) / 3;
      g.append(svgEl("line", { x1: pad, x2: W, y1: yy, y2: yy, class: "chart__grid" }));
    }
    history.forEach((x, i) => {
      // من اليمين لليسار: أقدم دورة باليمين
      const cx = W - (i + 0.5) * slot;
      const inv = svgEl("rect", { x: cx + 1, y: y(x.invoiced), width: bw, height: H - pad - y(x.invoiced), rx: 3, class: "chart__bar chart__bar--due" });
      inv.append(svgEl("title", {}, `مستحق ${Fmt.money(x.invoiced)}`));
      const col = svgEl("rect", { x: cx - bw - 1, y: y(x.collected), width: bw, height: H - pad - y(x.collected), rx: 3, class: "chart__bar chart__bar--paid" });
      col.append(svgEl("title", {}, `محصّل ${Fmt.money(x.collected)}`));
      g.append(inv, col, svgEl("text", { x: cx, y: H - 8, class: "chart__label", "text-anchor": "middle" }, String(x.number)));
    });
    return h("div", {}, g, h("div", { class: "legend" },
      h("span", { class: "legend__item legend__item--due", text: "المستحق" }),
      h("span", { class: "legend__item legend__item--paid", text: "المحصّل" })));
  }

  #methods(m) {
    const total = Object.values(m).reduce((a, b) => a + Number(b), 0);
    if (!total) return emptyState("لا توجد دفعات في الدورة الحالية", "wallet");
    const bar = h("div", { class: "stack-bar" });
    const rows = [];
    for (const [k, label] of Object.entries(METHODS)) {
      const v = Number(m[k] ?? 0);
      const seg = h("span", { class: `stack-bar__seg stack-bar__seg--${k}` });
      seg.style.width = `${(v / total) * 100}%`;
      bar.append(seg);
      rows.push(h("li", { class: `method-row method-row--${k}` }, h("span", { class: "method-row__dot" }), h("span", { text: label }),
        h("strong", { text: Fmt.money(v) }), h("span", { class: "muted", text: Fmt.percent(v, total) })));
    }
    return h("div", {}, bar, h("ul", { class: "method-list" }, rows));
  }

  #alerts() {
    const head = sectionTitle("التنبيهات", h("a", { class: "link-more", href: "#/notifications", text: "عرض الكل" }));
    if (!this.#notes.length) return [head, emptyState("لا توجد تنبيهات جديدة", "bell")];
    return [head, h("ul", { class: "alert-list" }, this.#notes.map((n) => h("li", { class: `alert-item alert-item--${n.kind}` },
      h("strong", { text: n.title }), n.body && h("span", { class: "muted", text: n.body }), h("time", { class: "muted", text: Fmt.ago(n.created_at) }))))];
  }

  /** رقم الدورة الجاية: بعد الحالية، أو بعد الرقم الأساسي من الإعدادات (مثلاً 5 من كشف قديم ← 6) */
  #nextNumber() {
    const { cycle, settings } = this.#app.store.state;
    return Math.max(cycle?.number ?? 0, Number(settings?.cycle_base ?? 0)) + 1;
  }

  async #newCycle() {
    const { store, api } = this.#app;
    const wd = store.state.settings?.reading_weekday ?? 4;
    const today = new Date();
    const next = new Date(today);
    next.setDate(today.getDate() + ((wd - today.getDay() + 7) % 7));
    const date = input({ name: "date", type: "date", value: Fmt.isoDate(next) });
    const cy = store.state.cycle;
    let modal;
    const go = h("button", { class: "btn btn--primary", text: `بدء الدورة ${this.#nextNumber()}` });
    go.addEventListener("click", () => busy(go, async () => {
      try {
        await api.rpc("open_cycle", { p_date: date.value || null });
        await store.refresh();
        await this.#load();
        modal.close(true);
        Toast.ok("تم بدء دورة جديدة");
      } catch (e) { Toast.error(e.message); }
    }));
    modal = new Modal({
      title: "دورة قراءات جديدة", size: "sm",
      body: h("div", { class: "stack" },
        cy && h("p", { class: "muted", text: `سيتم إغلاق الدورة ${cy.number}، ولن يكون بالإمكان إضافة القراءات المتبقية فيها.` }),
        field(`يوم القراءة (الافتراضي: ${Fmt.DAYS[wd]})`, date, { hint: "ينطبق تغيير اليوم على هذه الدورة فقط، ثم يعود إلى اليوم المعتاد." })),
      footer: [h("button", { class: "btn btn--ghost", text: "إلغاء", on: { click: () => modal.close() } }), go],
    });
    modal.open();
  }

  destroy() {
    this.#app.store.removeEventListener("change", this.#onStore);
  }
}
