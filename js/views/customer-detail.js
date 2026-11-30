// تفاصيل الزبون: الرصيد، الالتزام، العمليات، الحركات (الدفتر)، القراءات وتعديلاتها
import { h, icon, mount, starMark } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Toast, Modal, statusBadge, balanceText, complianceMark, METHODS, emptyState, spinner, badge, errorState, busy } from "../ui/components.js";
import { openPaymentModal, openCustomerForm, openEditReading, toggleConnection, sendReminders, discardTempCustomer, openInitialReading, openOpeningBalance } from "./actions.js";
import { StatementPdf } from "../core/pdf.js";
import { Billing } from "../core/billing.js";
import { isCreate } from "../core/effects.js";

const KIND = {
  invoice: "فاتورة", payment: "دفعة", new_sub_fee: "رسوم اشتراك جديد", adjustment: "تسوية تعديل قراءة",
  opening_balance: "رصيد افتتاحي", reversal: "إلغاء دفعة",
};

export class CustomerDetail {
  #app;
  #id;
  #el;
  #onBack;
  #tab = "ledger";
  #data = null;
  #loading = false;

  constructor(app, id, { onBack, heading = () => "h2" }) {
    this.#heading = heading;
    this.#app = app;
    this.#id = id;
    this.#onBack = onBack;
    this.#el = h("div", { class: "detail" });
    // بعد ما تتزامن عملية لهالزبون، نعيد تحميل الحركات
    this.#onSynced = (e) => { if (e.detail.item.customer_id === this.#id) setTimeout(() => this.#load(), 300); };
    app.outbox.addEventListener("synced", this.#onSynced);
    // مشترك جديد لسا ما تزامن: حركاته من صندوق الصادر، فبتتحدّث مع كل عملية جديدة عليه
    this.#onOutbox = () => { if (this.#c?._temp) { this.#data = this.#localData(); this.update(); } };
    app.outbox.addEventListener("change", this.#onOutbox);
    this.update();
    this.#load();
  }

  #onSynced;
  #onOutbox;
  #heading;
  #titleEl = null;

  focusTarget() { return this.#titleEl; }

  get element() { return this.#el; }
  get #c() { return this.#app.store.customer(this.#id); }

  /** حركات وقراءات مشترك جديد لسا ما تزامن، من العمليات المحفوظة على الجهاز (نفس شكل بيانات السيرفر) */
  #localData() {
    const { outbox, store } = this.#app;
    const s = store.state.settings ?? {};
    const c = this.#c;
    const ledger = [], readings = [], payments = [];
    for (const it of outbox.pendingFor(this.#id).sort((a, b) => a.seq - b.seq)) {
      const a = it.args ?? {};
      if (isCreate(it)) {
        const p = a.p ?? {};
        if (p.charge_fee !== false && Number(s.new_sub_fee) > 0) ledger.push({ id: `${it.id}:fee`, kind: "new_sub_fee", amount: Number(s.new_sub_fee), note: KIND.new_sub_fee, created_at: it.created_at });
        if (Number(p.opening_balance)) ledger.push({ id: `${it.id}:open`, kind: "opening_balance", amount: Number(p.opening_balance), note: KIND.opening_balance, created_at: it.created_at });
      } else if (it.fn === "submit_reading") {
        const prev = Number(c?.initial_reading ?? 0);
        const price = Billing.priceFor(c ?? {}, s);
        const b = Billing.preview({ value: Number(a.p_value), previous: prev, meterChange: !!a.p_meter_change, price, ...Billing.minArgs(s) });
        const n = store.state.cycle?.number;
        readings.unshift({ id: it.id, value: a.p_value, previous_value: prev, consumption: b.consumption, price, final_amount: b.final,
          min_applied: b.minApplied, meter_change: !!a.p_meter_change, created_at: it.created_at, cycles: { number: n }, _local: true });
        ledger.push({ id: `${it.id}:inv`, kind: "invoice", amount: b.final, note: `فاتورة الدورة ${n}`, created_at: it.created_at });
      } else if (it.fn === "record_payment") {
        payments.unshift({ id: it.id, method: a.p_method, amount: Number(a.p_amount), reference: a.p_reference, reversed: false });
        ledger.push({ id: `${it.id}:pay`, kind: "payment", amount: -Number(a.p_amount), ref_id: it.id, note: KIND.payment, created_at: it.created_at });
      }
    }
    return { ledger, readings, edits: [], payments, disc: [], local: true };
  }

  async #load() {
    const { api } = this.#app;
    if (this.#c?._temp) { this.#data = this.#localData(); this.update(); return; }
    this.#loading = true;
    try {
      const [ledger, readings, edits, payments, disc] = await Promise.all([
        api.select("ledger", (q) => q.eq("customer_id", this.#id).order("created_at", { ascending: true })),
        api.select("readings", (q) => q.eq("customer_id", this.#id).order("created_at", { ascending: false }).limit(30), "*, cycles(number, scheduled_date)"),
        api.select("reading_edits", (q) => q.eq("customer_id", this.#id).order("created_at", { ascending: false })),
        api.select("payments", (q) => q.eq("customer_id", this.#id).order("created_at", { ascending: false }).limit(50)),
        api.select("disconnections", (q) => q.eq("customer_id", this.#id).order("created_at", { ascending: false }).limit(10)),
      ]);
      this.#data = { ledger, readings, edits, payments, disc };
      this.#app.custHistory.put(this.#id, this.#data);
    } catch (e) {
      // بدون نت: التفاصيل المحفوظة على الجهاز من آخر مزامنة
      const saved = e.network ? await this.#app.custHistory.get(this.#id) : null;
      this.#data = saved ? { ...saved, offline: true } : { failure: e, error: e.network ? "لم تُحفظ تفاصيل هذا المشترك على الجهاز بعد. يُرجى فتحها مرة واحدة أثناء الاتصال بالإنترنت" : e.message };
    }
    this.#loading = false;
    this.update();
  }

  update() {
    const c = this.#c;
    if (!c) { mount(this.#el, emptyState("المشترك غير موجود", "users")); return; }
    const { store } = this.#app;
    const canPay = store.can("payments") && store.writable;
    const head = h("div", { class: "detail__head" },
      h("button", { class: "icon-btn detail__back", attrs: { "aria-label": "رجوع" }, on: { click: this.#onBack } }, icon("chevronRight", 22)),
      h("div", { class: "detail__title" },
        this.#titleEl = h(this.#heading(), { attrs: { tabindex: "-1" } }, c.name, Billing.isSpecial(c) && starMark(Billing.tierName(c, store.state.settings))),
        h("p", { class: "muted" }, `رقم الحساب ${Fmt.account(c)}`, c.national_id ? ` · رقم الهوية ${c.national_id}` : "", c.meter_no ? ` · رقم العداد ${c.meter_no}` : "", c.address ? ` · ${c.address}` : "")),
      statusBadge(c));

    const balance = h("div", { class: "balance-card" },
      h("div", {}, h("span", { class: "muted", text: "الرصيد الحالي" }), h("div", { class: "balance-card__value" }, balanceText(c.balance))),
      h("div", { class: "balance-card__meta" },
        complianceMark(c.compliance),
        c.late_days > 0 && h("span", { class: "text-danger", text: `متأخر منذ ${c.late_days} يوم` }),
        c._temp ? h("span", { class: "text-warn", text: "مشترك جديد بانتظار المزامنة: رقم الحساب مؤقت حتى يصل إلى الخادم" })
          : c._pending && h("span", { class: "text-warn", text: "توجد عمليات بانتظار المزامنة" })));

    const actions = h("div", { class: "detail__actions" },
      canPay && h("button", { class: "btn btn--primary", on: { click: () => openPaymentModal(this.#app, c) } }, icon("wallet", 18), h("span", { text: "تسجيل دفعة" })),
      store.can("readings") && c.status !== "archived" && h("a", { class: "btn btn--ghost", href: `#/round/${c.id}` }, icon("gauge", 18), h("span", { text: store.state.settings?.opening_round ? (c.opening_read_at ? "عرض القراءة الافتتاحية" : "القراءة الافتتاحية") : c.read_this_cycle ? "عرض القراءة" : "إدخال قراءة" })),
      h("button", { class: "btn btn--ghost", on: { click: () => this.#statement() } }, icon("share", 18), h("span", { text: "كشف حساب PDF" })),
      c.phone && h("a", { class: "btn btn--ghost", href: `tel:${c.phone}` }, icon("phone", 18), h("span", { text: "اتصال" })),
      store.isAdmin && !c._temp && c.balance > 0 && c.phone && h("button", { class: "btn btn--ghost", on: { click: () => sendReminders(this.#app, [c]) } }, icon("send", 18), h("span", { text: "تذكير بالسداد" })),
      store.can("customers") && store.writable && h("button", { class: "btn btn--ghost", on: { click: () => openCustomerForm(this.#app, c) } }, icon("edit", 18), h("span", { text: "تعديل" })),
      store.isAdmin && store.writable && !c._temp && h("button", { class: "btn btn--ghost", on: { click: () => openOpeningBalance(this.#app, c).then((ok) => ok && this.#load()) } }, icon("receipt", 18), h("span", { text: "إضافة دين سابق" })),
      store.isAdmin && store.writable && !c._temp && c.last_value == null && h("button", { class: "btn btn--ghost", on: { click: () => openInitialReading(this.#app, c).then((ok) => ok && this.#load()) } }, icon("gauge", 18), h("span", { text: "تعديل قراءة البداية" })),
      store.isAdmin && store.writable && !c._temp && c.status !== "archived" && h("button", { class: `btn ${c.status === "disconnected" ? "btn--ok" : "btn--danger-ghost"}`, on: { click: () => toggleConnection(this.#app, c).then(() => this.#load()) } },
        icon("power", 18), h("span", { text: c.status === "disconnected" ? "إعادة توصيل" : "فصل" })),
      store.isAdmin && store.writable && !c._temp && h("button", { class: "btn btn--ghost btn--sm", on: { click: () => this.#archive(c) } }, h("span", { text: c.status === "archived" ? "إلغاء الأرشفة" : "أرشفة" })),
      c._temp && store.can("customers") && h("button", { class: "btn btn--danger-ghost btn--sm", on: { click: async () => { if (await discardTempCustomer(this.#app, c.id)) this.#onBack(); } } },
        icon("trash", 16), h("span", { text: "حذف المشترك الجديد" })),
      store.isAdmin && store.writable && !c._temp && h("button", { class: "btn btn--danger-ghost btn--sm", on: { click: () => this.#purge(c) } },
        icon("trash", 16), h("span", { text: "حذف نهائي" })));

    const tabs = h("div", { class: "tabs", attrs: { role: "tablist" } },
      [["ledger", "الحركات"], ["readings", "القراءات"], ["info", "البيانات"]].map(([id, label]) =>
        h("button", { class: `tabs__btn ${this.#tab === id ? "is-active" : ""}`, text: label, attrs: { role: "tab" }, on: { click: () => { this.#tab = id; this.update(); } } })));

    mount(this.#el, head, balance, actions, tabs, h("div", { class: "detail__body" }, this.#body(c)));
  }

  #body(c) {
    if (this.#tab === "info") return this.#info(c);
    if (!this.#data) return h("div", { class: "center-pad" }, spinner());
    if (this.#data.error) return errorState(this.#data.failure, () => { this.#data = null; this.update(); this.#load(); }, "لم تُحفظ تفاصيل هذا المشترك على الجهاز بعد، ويلزم فتحها مرة واحدة أثناء الاتصال بالإنترنت");
    const note = this.#data.local ? h("p", { class: "offline-note", text: "مشترك جديد بانتظار المزامنة: الحركات المعروضة مسجّلة على هذا الجهاز" })
      : this.#data.offline && h("p", { class: "offline-note", text: "غير متصل: البيانات من آخر مزامنة على هذا الجهاز" });
    return [note, this.#tab === "ledger" ? this.#ledger() : this.#readings(c)];
  }

  #ledger() {
    const rows = this.#data.ledger;
    if (!rows.length) return emptyState("لا توجد حركات", "receipt");
    let run = 0;
    const withBal = rows.map((r) => { run += Number(r.amount); return { ...r, run }; }).reverse();
    const pay = Object.fromEntries(this.#data.payments.map((p) => [p.id, p]));
    return h("ul", { class: "ledger" }, withBal.map((r) => {
      const p = r.kind === "payment" ? pay[r.ref_id] : null;
      return h("li", { class: `ledger__row ledger__row--${r.kind}` },
        h("div", { class: "ledger__info" },
          h("strong", { text: r.kind === "invoice" || r.kind === "adjustment" ? r.note : KIND[r.kind] }),
          h("span", { class: "muted", text: [Fmt.dateTime(r.created_at), p && METHODS[p.method], p?.reference, p?.reversed && "ملغاة", r.kind !== "invoice" && r.kind !== "adjustment" && r.note !== KIND[r.kind] ? r.note : null].filter(Boolean).join(" · ") })),
        h("span", { class: `ledger__amt ${r.amount < 0 ? "amount--credit" : "amount--debt"}`, text: Fmt.money(r.amount, true) }),
        h("span", { class: "ledger__bal muted", text: Fmt.money(r.run) }),
        p && !p.reversed && !this.#data.local && this.#app.store.isAdmin && this.#app.store.writable && h("button", {
          class: "icon-btn icon-btn--sm", attrs: { title: "إلغاء الدفعة", "aria-label": "إلغاء الدفعة" },
          on: { click: () => this.#reversePayment(p) },
        }, icon("x", 16)));
    }));
  }

  #readings(c) {
    const { readings, edits } = this.#data;
    if (!readings.length) return emptyState("لا توجد قراءات بعد", "gauge");
    const { store } = this.#app;
    const latestId = readings[0]?.id;
    return h("ul", { class: "readings" }, readings.map((r) => {
      const rEdits = edits.filter((e) => e.reading_id === r.id);
      const canEdit = !r._local && r.id === latestId && store.can("readings") && store.writable && (store.isAdmin || !c.current_locked || r.cycle_id !== c.current_cycle_id);
      return h("li", { class: "readings__row" },
        h("div", { class: "readings__main" },
          h("strong", { text: `الدورة ${r.cycles?.number ?? "?"}` }),
          h("span", { class: "muted", text: Fmt.dayDate(r.created_at) })),
        h("div", { class: "readings__vals" },
          h("span", { text: `${Fmt.num(r.previous_value)} ← ${Fmt.num(r.value)}` }),
          h("span", { class: "muted", text: `استهلاك ${Fmt.num(r.consumption)} × ${Fmt.num(r.price)}` })),
        h("div", { class: "readings__bill" },
          h("strong", { text: Fmt.money(r.final_amount) }),
          r.min_applied && badge("حد أدنى", "info"), r.abnormal && badge("استهلاك غير معتاد", "warn"), r.meter_change && badge("استبدال عداد", "muted"), r.edited && badge("معدّلة", "warn")),
        canEdit && h("button", { class: "icon-btn", attrs: { "aria-label": "تعديل القراءة", title: "تعديل" }, on: { click: () => openEditReading(this.#app, c, r) } }, icon("edit", 18)),
        rEdits.length > 0 && h("ul", { class: "readings__edits" }, rEdits.map((e) => h("li", { class: "muted",
          text: `${Fmt.dateTime(e.created_at)}: ${Fmt.num(e.old_value)} ← ${Fmt.num(e.new_value)} (${Fmt.money(e.old_final)} ← ${Fmt.money(e.new_final)}). السبب: ${e.reason}` }))));
    }));
  }

  #info(c) {
    const row = (k, v) => v || v === 0 ? h("div", { class: "kv" }, h("span", { class: "muted", text: k }), h("span", { text: String(v) })) : null;
    const disc = this.#data?.disc ?? [];
    return h("div", { class: "stack" },
      row("رقم الهوية", c.national_id), row("الجوال", c.phone), row("رقم العداد", c.meter_no), row("العنوان", c.address),
      row("ترتيب الجولة", c.route_order), row("رقم الطبلون", c.panel), row("القراءة الأولى", Fmt.num(c.initial_reading)),
      row("فئة السعر", `${Billing.tierName(c, this.#app.store.state.settings) ?? "السعر العام"} (${Fmt.num(Billing.priceFor(c, this.#app.store.state.settings ?? {}))} ₪ للكيلو)`),
      row("متوسط الاستهلاك", c.avg_consumption ? `${Fmt.num(Math.round(c.avg_consumption * 10) / 10)} كيلو` : null),
      row("تاريخ الإضافة", Fmt.date(c.created_at)), row("ملاحظات", c.notes),
      disc.length > 0 && h("div", {}, h("h4", { text: "سجل الفصل وإعادة التوصيل" }),
        h("ul", { class: "simple-list" }, disc.map((d) => h("li", { text: `${Fmt.dateTime(d.created_at)} · ${d.action === "disconnect" ? "فصل" : "إعادة توصيل"}${d.note ? " · " + d.note : ""}` })))));
  }

  async #statement() {
    const c = this.#c;
    if (!this.#data?.ledger) {
      Toast.error(this.#data?.error ?? "يُرجى الانتظار حتى اكتمال تحميل الحركات");
      return;
    }
    try {
      const pdf = new StatementPdf(this.#app.store.state.company, this.#app.store.state.settings);
      const file = await pdf.build(c, this.#data.ledger, this.#data.payments);
      await StatementPdf.share(file, `كشف حساب ${c.name}`);
    } catch (e) {
      if (e?.name !== "AbortError") Toast.error(`تعذّر إنشاء الكشف: ${e.message}`);
    }
  }

  async #reversePayment(p) {
    const reason = await Modal.prompt({ title: `إلغاء دفعة ${Fmt.money(p.amount)}`, label: "سبب الإلغاء (مطلوب)", confirmText: "إلغاء الدفعة" });
    if (!reason) return;
    try {
      await this.#app.api.rpc("reverse_payment", { p_payment: p.id, p_reason: reason });
      await this.#app.store.refreshCustomer(this.#id);
      await this.#load();
      Toast.ok("تم إلغاء الدفعة بقيد عكسي");
    } catch (e) { Toast.error(e.message); }
  }

  /** حذف نهائي (المدير): تأكيد بكتابة اسم المشترك، وما في تراجع */
  async #purge(c) {
    const { api, store, outbox } = this.#app;
    let m;
    const nameIn = h("input", { class: "input", attrs: { type: "text", autocomplete: "off", "aria-label": "اسم المشترك للتأكيد" } });
    const err = h("p", { class: "field__error" });
    const go = h("button", { class: "btn btn--danger", type: "button", disabled: true }, icon("trash", 18), h("span", { text: "حذف نهائي" }));
    nameIn.addEventListener("input", () => { go.disabled = nameIn.value.trim() !== c.name.trim(); err.textContent = ""; });
    go.addEventListener("click", () => busy(go, async () => {
      try {
        const r = await api.rpc("delete_customer", { p_customer: c.id, p_confirm_name: nameIn.value.trim() });
        for (const it of outbox.pendingFor(c.id)) await outbox.discard(it.id);
        store.removeCustomer(c.id);
        m.close(true);
        Toast.ok(`تم حذف المشترك «${r.name}» نهائياً`);
        this.#onBack();
      } catch (e) {
        err.textContent = e.network ? "يتطلب الحذف اتصالاً بالإنترنت" : e.message;
      }
    }));
    m = new Modal({
      title: "حذف المشترك نهائياً", size: "sm",
      body: h("div", { class: "stack" },
        h("div", { class: "alert alert--danger alert--icon" }, icon("alert", 18),
          h("span", { text: `سيُحذف «${c.name}» (رقم الحساب ${Fmt.account(c)}) مع جميع قراءاته ودفعاته وحركاته ورسائله، ولا يمكن التراجع عن ذلك. يبقى سجل بالحذف في «سجل التدقيق».` })),
        Number(c.balance) !== 0 && h("p", { class: "small", text: `الرصيد الحالي للمشترك: ${Fmt.money(c.balance)}` }),
        h("p", { class: "muted small", text: "إذا كنت تريد إخفاء المشترك مع الاحتفاظ بسجله، استخدم «أرشفة» بدلاً من الحذف." }),
        h("label", { class: "field" }, h("span", { class: "field__label" }, "للتأكيد، اكتب اسم المشترك: ", h("strong", { text: c.name })), nameIn),
        err),
      footer: [h("button", { class: "btn btn--ghost", type: "button", text: "إلغاء", on: { click: () => m.close(false) } }), go],
    });
    m.open();
  }

  async #archive(c) {
    const archiving = c.status !== "archived";
    if (archiving && !(await Modal.confirm({ title: "أرشفة المشترك", text: "لن يظهر المشترك المؤرشف في الجولة والقوائم، مع الاحتفاظ بحسابه كاملاً، ولا يُحتسب ضمن حد الباقة.", confirmText: "أرشفة" }))) return;
    try {
      await this.#app.api.rpc("set_customer_status", { p_customer: c.id, p_action: archiving ? "archive" : "unarchive" });
      await this.#app.store.refreshCustomer(c.id);
    } catch (e) { Toast.error(e.message); }
  }

  destroy() {
    this.#app.outbox.removeEventListener("synced", this.#onSynced);
    this.#app.outbox.removeEventListener("change", this.#onOutbox);
  }
}
