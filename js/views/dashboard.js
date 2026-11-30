// الرئيسية للمدير (G3 2-ب، G4 §5): سطر الدورة، ثم «عمل اليوم» أولاً (البنود اللي عددها > 0 فقط وإرسال الفواتير)،
// ثم مؤشرات الدورة (رقم بطل واحد على تدريج)، والتحليل مطوي على الجوال. العريض: عمل اليوم عمود 400 مع أول 5 أسماء.
import { h, icon, svgEl, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Modal, Toast, field, input, busy, METHODS, spinner } from "../ui/components.js";
import { finishOpening } from "./actions.js";

const WIDE = "(min-width: 1024px) and (min-height: 500px)";

export class DashboardView {
  #app;
  #el;
  #stats = null;
  #onStore;
  #onOutbox;
  #analysisOpen = null;

  constructor(app) {
    this.#app = app;
    this.#el = h("div", { class: "page dashboard" });
    this.#onStore = () => this.#draw();
    this.#onOutbox = () => this.#draw();
    app.store.addEventListener("change", this.#onStore);
    app.outbox.addEventListener("change", this.#onOutbox);
    this.#draw();
    // آخر أرقام من السيرفر محفوظة على الجهاز: بتظهر فوراً لحد ما توصل الجديدة
    app.db.get(this.#cacheKey).then((cached) => { if (cached && !this.#stats) { this.#stats = cached; this.#draw(); } }).catch(() => {});
    this.#load();
  }

  get #cacheKey() { return `dash:${this.#app.store.profile?.id}`; }

  get element() { return this.#el; }
  get viewName() { return "home"; }

  async #load() {
    const { api } = this.#app;
    try {
      const stats = await api.rpc("dashboard_stats");
      this.#stats = stats;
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
    // المفتوح بيضل مفتوح بعد إعادة الرسم؛ أول مرة: مفتوح على العريض ومطوي على الجوال
    const was = this.#el.querySelector("details.analysis");
    if (was) this.#analysisOpen = was.open;
    const opening = !!this.#app.store.state.settings?.opening_round;
    const showWork = st.cycle && !opening;
    mount(this.#el,
      this.#cycleBar(st),
      // بلا دورة: الترحيب وحده (لا مؤشرات أصفار)
      showWork && h("div", { class: "dash" },
        h("section", { class: "dash__work", attrs: { "aria-labelledby": "dash-work" } }, this.#todo(st)),
        h("section", { class: "dash__kpis", attrs: { "aria-labelledby": "dash-kpis" } }, this.#kpis(st), this.#analysis(st))));
  }

  #cycleBar(st) {
    const cy = st.cycle;
    const { store } = this.#app;
    if (store.state.settings?.opening_round) return this.#openingBar();
    if (!cy) {
      return h("section", { class: "cycle-bar cycle-bar--empty" },
        h("h2", { class: "cycle-bar__heading", text: "لا توجد دورة قراءات مفتوحة" }),
        h("p", { text: "أضف المشتركين، ثم ابدأ أول دورة لتسجيل القراءات وإصدار الفواتير." }),
        h("div", { class: "cycle-bar__actions" },
          store.writable && h("button", { class: "btn btn--primary", type: "button", text: `بدء الدورة ${this.#nextNumber()}`, on: { click: () => this.#newCycle() } }),
          h("a", { class: "btn btn--ghost", href: "#/customers", text: "المشتركون" })));
    }
    const status = { open: "", sent: "أُرسلت الفواتير", closed: "مغلقة" }[cy.status];
    return h("section", { class: "cycle-bar", attrs: { "aria-label": "الدورة الحالية" } },
      h("p", { class: "cycle-bar__title" },
        "الدورة ", h("span", { class: "num", text: String(cy.number) }), " · ", ...this.#day(cy.scheduled_date),
        status && ` · ${status}`),
      h("div", { class: "cycle-bar__actions" },
        this.#isReadingDay(cy) && h("a", { class: "btn btn--text btn--sm", href: "#/cashbox", text: "صندوق الدورة" }),
        store.writable && h("button", { class: "btn btn--text btn--sm", type: "button", text: "دورة جديدة", on: { click: () => this.#newCycle() } })),
      st.offline && h("p", { class: "cycle-bar__note", text: "غير متصل: الأرقام المعروضة من آخر مزامنة على هذا الجهاز." }));
  }

  /** «الخميس 3/12»: اسم اليوم، والتاريخ بأرقام معزولة */
  #day(iso) {
    if (!iso) return ["—"];
    const d = new Date(`${iso}T12:00:00`);
    return [`${Fmt.DAYS[d.getDay()]} `, h("span", { class: "num", text: Fmt.shortDate(d) })];
  }

  /** الجولة الافتتاحية بعد إعادة الضبط: التقدّم + متابعة + إنهاء */
  #openingBar() {
    const { store } = this.#app;
    const list = store.state.customers.filter((c) => c.status !== "archived");
    const done = list.filter((c) => c.opening_read_at).length;
    return h("section", { class: "cycle-bar cycle-bar--opening" },
      h("h2", { class: "cycle-bar__heading", text: "الجولة الافتتاحية: تسجيل القراءات الحقيقية للعدادات" }),
      h("p", { class: "cycle-bar__progress" }, "القراءات الافتتاحية ", h("span", { class: "num", text: `${done} / ${list.length}` })),
      this.#scale(done, list.length, `القراءات الافتتاحية ${done} من ${list.length}`),
      h("p", { class: "cycle-bar__note", text: "تُسجَّل القراءة قراءةَ بداية دون فاتورة. أدخِل الديون السابقة من صفحة كل مشترك، ثم أنهِ الجولة وابدأ الدورة الأولى." }),
      h("div", { class: "cycle-bar__actions" },
        h("a", { class: "btn btn--primary", href: "#/round", text: "متابعة الجولة" }),
        store.writable && h("button", { class: "btn btn--ghost", type: "button", text: "إنهاء الجولة الافتتاحية",
          on: { click: () => finishOpening(this.#app).then((ok) => ok && this.#load()) } })));
  }

  /** «عمل اليوم»: بنود بعدد > 0 فقط، بالترتيب المعتمد، ثم إرسال الفواتير إجراءً أساسياً */
  #todo(st) {
    const { store, outbox } = this.#app;
    const active = store.state.customers.filter((c) => c.status !== "archived");
    const unread = active.filter((c) => !c.read_this_cycle);
    const late = active.filter((c) => c.pay_status === "late").sort((a, b) => b.balance - a.balance);
    const failed = Number(st.messages_failed ?? 0);
    const sync = outbox.pendingCount + outbox.failedCount;
    const wide = window.matchMedia(WIDE).matches;
    const names = (list, extra) => wide && list.length > 0 && h("ul", { class: "todo__names" },
      list.slice(0, 5).map((c) => h("li", {}, h("a", { href: `#/customer/${c.id}`, text: c.name }), extra(c))),
      list.length > 5 && h("li", { class: "todo__all" }, h("a", { href: list === late ? "#/customers?f=late" : "#/customers?f=unread" }, "عرض الكل (", h("span", { class: "num", text: String(list.length) }), ")")));
    const items = [
      unread.length > 0 && [unread.length, "لم تُقرأ عداداتهم", "#/customers?f=unread", names(unread, (c) => h("span", { class: "num", text: String(Fmt.account(c)) }))],
      late.length > 0 && [late.length, "متأخرون عن السداد", "#/customers?f=late", names(late, (c) => h("span", { class: "num", text: Fmt.money(c.balance) }))],
      failed > 0 && [failed, "رسائل فشل إرسالها", "#/messages"],
      sync > 0 && [sync, "عمليات بانتظار المزامنة", "#/outbox"],
    ].filter(Boolean);
    // الفواتير الجاهزة: قراءات الدورة اللي ما انبعتت رسائلها
    const ready = Math.max(0, Number(st.readings_done ?? 0) - Number(st.messages_sent ?? 0));
    const offline = navigator.onLine === false;
    const send = ready > 0 && store.writable && (offline
      ? h("div", { class: "todo__send" },
        h("button", { class: "btn btn--primary todo__send-btn", type: "button", disabled: true }, h("span", {}, "إرسال فواتير الدورة ", h("span", { class: "num", text: String(st.cycle.number) }))),
        h("p", { class: "todo__why", text: "يتطلب اتصالاً بالإنترنت" }))
      : h("a", { class: "btn btn--primary todo__send-btn", href: "#/messages" },
        h("span", {}, "إرسال فواتير الدورة ", h("span", { class: "num", text: String(st.cycle.number) })),
        h("small", {}, h("span", { class: "num", text: String(ready) }), " فاتورة جاهزة للإرسال")));
    return [
      h("h2", { class: "dash__h", attrs: { id: "dash-work" }, text: "عمل اليوم" }),
      items.length
        ? h("ul", { class: "todo" }, items.map(([n, label, href, sub]) => h("li", {},
          h("a", { class: "todo__item", href }, h("b", { class: "todo__count num", text: String(n) }), h("span", { class: "todo__label", text: label }), icon("g-chev", 20, "todo__chev")),
          sub)))
        : h("p", { class: "todo__empty" }, "لا عمل معلّق اليوم.", st.offline ? null : h("span", { class: "todo__synced", text: " البيانات محدّثة." })),
      send,
    ];
  }

  /** تدريج بعلامة: مثل مؤشر العداد (role=img مع نص) */
  #scale(value, total, label) {
    const pct = total > 0 ? Math.min(100, Math.max(0, (value / total) * 100)) : 0;
    const mark = h("i", { class: "scale__mark" });
    mark.style.insetInlineStart = `${pct}%`;
    return h("div", { class: "scale", attrs: { role: "img", "aria-label": label } }, mark);
  }

  #kpis(st) {
    const collected = st.collected_cycle;
    const due = Number(st.due_cycle ?? 0);
    const pctRead = st.customers_total ? Math.round((st.readings_done / st.customers_total) * 100) : 0;
    const grace = Number(this.#app.store.state.settings?.grace_hours ?? 48);
    return [
      h("h2", { class: "dash__h", attrs: { id: "dash-kpis" }, text: "مؤشرات الدورة" }),
      h("div", { class: "hero" },
        h("p", { class: "hero__label", text: "المحصّل" }),
        h("p", { class: "hero__big num", text: collected === null || collected === undefined ? "—" : Fmt.money(collected) }),
        collected != null && due > 0 && this.#scale(collected, due, `المحصّل ${Fmt.percent(collected, due)} من المستحقات`),
        h("p", { class: "hero__line" },
          "من المستحقات ", h("b", { class: "num", text: Fmt.money(due) }),
          " · نسبة القراءة ", h("b", { class: "num", text: `${pctRead}%` }),
          " (", h("span", { class: "num", text: String(st.readings_done ?? 0) }), " من ", h("span", { class: "num", text: String(st.customers_total ?? 0) }), ")")),
      h("a", { class: "kpi-link", href: st.debtors > 0 ? "#/customers?f=debt&s=debt" : "#/customers" },
        h("span", { class: "kpi-link__label", text: "مجموع الديون" }),
        h("b", { class: "kpi-link__value num", text: Fmt.money(st.total_debt) }),
        h("span", { class: "kpi-link__sub" }, h("span", { class: "num", text: String(st.debtors ?? 0) }), " مشترك عليه مستحقات",
          st.disconnected ? [" · ", h("span", { class: "num", text: String(st.disconnected) }), " مفصول"] : null),
        icon("g-chev", 20, "kpi-link__chev")),
      h("p", { class: "late-note", text: `«متأخر عن السداد»: مرّت ${grace} ساعة على رسالة الفاتورة دون سداد.` }),
    ];
  }

  /** التحليل: مطوي على الجوال خلف «عرض التحليل» (إفصاح تدريجي)، مفتوح على العريض */
  #analysis(st) {
    const open = window.matchMedia(WIDE).matches || (this.#analysisOpen ?? false);
    return h("details", { class: "analysis", open },
      h("summary", { class: "analysis__sum" }, h("span", { text: "عرض التحليل" }), icon("g-chev", 20, "analysis__chev")),
      h("h3", { class: "dash__h", text: "التحصيل خلال آخر 8 دورات" }), this.#chart(st.history ?? []),
      h("h3", { class: "dash__h", text: "توزيع الدفعات في الدورة الحالية" }), this.#methods(st.methods ?? {}));
  }

  /** يوم القراءة: يوم الدورة المحدد، أو يوم القراءة المعتاد بالإعدادات */
  #isReadingDay(cy) {
    const today = Fmt.isoDate();
    const wd = this.#app.store.state.settings?.reading_weekday ?? 4;
    return cy.scheduled_date === today || new Date().getDay() === wd;
  }

  #chart(history) {
    if (!history.length) return this.#stats ? h("p", { class: "analysis__empty", text: "لا توجد دورات سابقة بعد." }) : spinner();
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
      const inv = svgEl("rect", { x: cx + 1, y: y(x.invoiced), width: bw, height: H - pad - y(x.invoiced), class: "chart__bar chart__bar--due" });
      inv.append(svgEl("title", {}, `مستحق ${Fmt.money(x.invoiced)}`));
      const col = svgEl("rect", { x: cx - bw - 1, y: y(x.collected), width: bw, height: H - pad - y(x.collected), class: "chart__bar chart__bar--paid" });
      col.append(svgEl("title", {}, `محصّل ${Fmt.money(x.collected)}`));
      g.append(inv, col, svgEl("text", { x: cx, y: H - 8, class: "chart__label", "text-anchor": "middle" }, String(x.number)));
    });
    return h("div", {}, g, h("div", { class: "legend" },
      h("span", { class: "legend__item legend__item--due", text: "المستحق" }),
      h("span", { class: "legend__item legend__item--paid", text: "المحصّل" })));
  }

  #methods(m) {
    const total = Object.values(m).reduce((a, b) => a + Number(b), 0);
    if (!total) return h("p", { class: "analysis__empty", text: "لا توجد دفعات في الدورة الحالية بعد." });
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
    this.#app.outbox.removeEventListener("change", this.#onOutbox);
  }
}
