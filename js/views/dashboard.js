// لوحة المدير (ترتيب 2/12): بطاقة الدورة بخطوات (القراءات ← الرسائل ← التحصيل) وزر واحد للخطوة الحالية،
// ثم لوحة فلوس وحدة، والمتأخرون والتنبيهات بطاقات بس إذا فيها إشي (وإلا سطر صغير). الرسم وتوزيع الدفعات بالتقارير.
import { h, icon, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Modal, Toast, field, input, busy, emptyState, sectionTitle } from "../ui/components.js";
import { openPaymentModal, sendReminders, finishOpening } from "./actions.js";

/** تمييز العدد بالعربي: 1 فاتورة واحدة، 2 فاتورتان، 3-10 فواتير، 11+ فاتورةً (الواحد والاثنان بدون رقم) */
const count = (n, [one, two, few, many]) => (n === 1 ? [one] : n === 2 ? [two]
  : [h("bdi", { text: String(n) }), ` ${n % 100 >= 3 && n % 100 <= 10 ? few : many}`]);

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
        api.select("notifications", (q) => q.eq("company_id", store.profile.company_id).is("read_at", null).order("created_at", { ascending: false }).limit(3)),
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
    const late = this.#app.store.state.customers.filter((c) => c.pay_status === "late" && c.status !== "archived");
    const opening = !!this.#app.store.state.settings?.opening_round;
    // الفاضي ما بياخد بطاقة: سطر صغير بس (قرار 2/12)
    const quiet = [
      !late.length && "لا يوجد متأخرون عن السداد",
      !this.#notes.length && "لا توجد تنبيهات جديدة",
    ].filter(Boolean);
    mount(this.#el,
      this.#cycleBar(st),
      st.cycle && !opening && this.#money(st),
      quiet.length > 0 && h("ul", { class: "dash-quiet" }, quiet.map((t) => h("li", {}, icon("check", 18), h("span", { text: t })))),
      h("div", { class: "dash-grid" },
        late.length > 0 && h("section", { class: "card dash-grid__late" }, this.#lateList()),
        this.#notes.length > 0 && h("section", { class: "card dash-grid__alerts" }, this.#alerts())));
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
    const total = Number(st.customers_total ?? 0);
    const done = Number(st.readings_done ?? 0);
    const sent = Number(st.messages_sent ?? 0);
    const ready = Math.max(0, done - sent);
    const due = Number(st.due_cycle ?? 0);
    const left = Math.max(0, total - done);
    const collectedPct = due ? Math.round(((st.collected_cycle ?? 0) / due) * 100) : 0;
    // الخطوة الحالية: قراءات ناقصة وما انبعت إشي ← القراءات، فواتير جاهزة ← الرسائل، غير هيك ← التحصيل
    const now = left > 0 && sent === 0 ? 0 : ready > 0 ? 1 : 2;
    const steps = [
      ["القراءات", `${done}/${total}`, total ? (done / total) * 100 : 0, "#/round"],
      ["الرسائل", `${sent}/${done}`, done ? (sent / done) * 100 : 0, "#/messages"],
      ["التحصيل", st.collected_cycle === null ? "—" : `${collectedPct}%`, collectedPct, "#/customers?f=debt&s=debt"],
    ];
    const offline = navigator.onLine === false;
    const cta = [
      h("a", { class: "btn btn--amber cycle-bar__cta", href: "#/round" }, icon("gauge", 18),
        h("span", {}, "متابعة القراءات · ", ...count(left, ["عداد واحد متبقٍّ", "عدادان متبقيان", "عدادات متبقية", "عداداً متبقياً"]))),
      store.writable && h("a", { class: `btn btn--amber cycle-bar__cta${offline ? " is-disabled" : ""}`, href: offline ? null : "#/messages", attrs: offline ? { "aria-disabled": "true" } : {} }, icon("send", 18),
        h("span", {}, offline ? "يتطلب إرسال الرسائل اتصالاً بالإنترنت" : ["إرسال الرسائل · ", ...count(ready, ["فاتورة واحدة جاهزة", "فاتورتان جاهزتان", "فواتير جاهزة", "فاتورةً جاهزة"])])),
      h("a", { class: "btn btn--amber cycle-bar__cta", href: "#/customers?f=debt&s=debt" }, icon("wallet", 18), h("span", { text: "تحصيل المستحقات" })),
    ][now];
    return h("section", { class: "cycle-bar" },
      h("div", { class: "cycle-bar__head" },
        h("div", {},
          h("span", { class: "cycle-bar__kicker", text: { open: "الدورة الحالية", sent: "تم إرسال الرسائل", closed: "مغلقة" }[cy.status] }),
          h("h2", { class: "cycle-bar__title", text: `الدورة ${cy.number} – ${Fmt.dayDate(cy.scheduled_date)}` })),
        store.writable && h("button", { class: "btn btn--sm btn--ghost-light", on: { click: () => this.#newCycle() } }, icon("plus", 16), h("span", { text: "دورة جديدة" }))),
      h("ol", { class: "cycle-steps" }, steps.map(([label, value, pct, href], i) => {
        const bar = h("span", { class: "progress__fill" });
        bar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
        return h("li", { class: `cycle-steps__item${i === now ? " is-now" : ""}${i < now ? " is-done" : ""}` },
          h("a", { class: "cycle-steps__link", href, attrs: i === now ? { "aria-current": "step" } : {} },
            h("span", { class: "cycle-steps__label" }, h("span", { class: "cycle-steps__no", text: String(i + 1) }), h("span", { text: label })),
            h("strong", { class: "cycle-steps__val", text: value }),
            h("span", { class: "progress" }, bar)));
      })),
      cta || null,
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

  #progress(label, value, pct) {
    const bar = h("span", { class: "progress__fill" });
    bar.style.width = `${Math.min(100, pct)}%`;
    return h("div", { class: "cycle-stat" },
      h("div", { class: "cycle-stat__row" }, h("span", { text: label }), h("strong", { text: value })),
      h("div", { class: "progress" }, bar));
  }

  /** لوحة الفلوس (بدل 4 مربعات): المحصّل من المستحق برقم كبير، وتحته سطر المتبقي والديون */
  #money(st) {
    const has = st.collected_cycle !== null && st.collected_cycle !== undefined;
    const due = Number(st.due_cycle ?? 0);
    const got = Number(st.collected_cycle ?? 0);
    const bar = h("span", { class: "progress__fill" });
    bar.style.width = `${due ? Math.min(100, (got / due) * 100) : 0}%`;
    return h("section", { class: "card money" },
      h("span", { class: "money__label" }, "تحصيل الدورة ", h("bdi", { text: String(st.cycle.number) }), has && due ? [" · ", h("bdi", { text: Fmt.percent(got, due) })] : null),
      h("p", { class: "money__big" }, h("strong", { class: "money__value", text: has ? Fmt.money(got) : "—" }), h("span", { class: "money__of", text: ` من ${Fmt.money(due)}` })),
      h("div", { class: "progress progress--teal" }, bar),
      h("a", { class: "money__line stat-card--link", href: st.debtors > 0 ? "#/customers?f=debt&s=debt" : "#/customers" }, h("span", { class: "money__parts" },
        h("span", {}, "المتبقي ", h("b", { text: has ? Fmt.money(Math.max(0, due - got)) : "—" })),
        h("span", {}, "الديون ", h("b", { class: "money__debt", text: Fmt.money(st.total_debt) }), " على ", ...count(Number(st.debtors ?? 0), ["مشترك واحد", "مشتركَين", "مشتركين", "مشتركاً"]))),
        icon("chevronLeft", 18)));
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

  #alerts() {
    const head = sectionTitle("التنبيهات", h("a", { class: "link-more", href: "#/notifications", text: "عرض الكل" }));
    if (!this.#notes.length) return [head, emptyState("لا توجد تنبيهات جديدة", "bell")];
    return [head, h("ul", { class: "alert-list" }, this.#notes.map((n) => h("li", { class: `alert-item alert-item--${n.kind}` },
      h("strong", { text: n.title }), h("time", { class: "muted", text: Fmt.ago(n.created_at) }))))];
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
