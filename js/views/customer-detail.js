// تفاصيل الزبون: الرصيد، الالتزام، العمليات، الحركات (الدفتر)، القراءات وتعديلاتها
import { h, icon, mount, starMark } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Toast, Modal, customerStatus, dueText, COMPLIANCE, METHODS, emptyState, spinner, badge, errorState } from "../ui/components.js";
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
    // إعادة الرسم (مع كل تغيير بالبيانات) ما بتضيّع التركيز: كل زر إله مفتاح ثابت
    const keep = this.#el.contains(document.activeElement) ? document.activeElement.dataset.focusKey : null;
    const writable = store.writable;
    const canPay = store.can("payments") && writable;
    const admin = store.isAdmin && writable && !c._temp;
    const k = (name) => ({ focusKey: `${name}:${c.id}` });

    // 1) الرأس: الاسم، الحساب، الطبلون، الشارة (و«إعادة توصيل» بجوار «مفصول»)
    const back = h("button", { class: "detail__back", type: "button", on: { click: this.#onBack } }, icon("g-chev", 20, "icon--flip"), h("span", { text: "المشتركون" }));
    const meta = [
      [h("span", { text: "حساب " }), h("span", { class: "num", text: String(Fmt.account(c)) })],
      c.panel && [h("span", { text: "الطبلون " }), h("span", { class: "num", text: c.panel })],
      c.address && [h("span", { text: c.address })],
    ].filter(Boolean);
    const head = h("header", { class: "detail__head" },
      this.#titleEl = h(this.#heading(), { class: "detail__name", attrs: { tabindex: "-1" } }, c.name, Billing.isSpecial(c) && starMark(Billing.tierName(c, store.state.settings))),
      h("p", { class: "detail__meta" }, meta.flatMap((m, i) => (i ? [" · ", ...m] : m))),
      h("div", { class: "detail__status" }, customerStatus(c, !!store.state.cycle?.id),
        admin && c.status === "disconnected" && h("button", { class: "btn btn--ghost btn--sm", type: "button", dataset: k("reconnect"), text: "إعادة توصيل",
          on: { click: () => toggleConnection(this.#app, c).then(() => this.#load()) } })));

    // 2) الرصيد
    const balance = h("section", { class: "balance-card", attrs: { "aria-label": "المستحقات" } },
      h("p", { class: "balance-card__label", text: Number(c.balance) < 0 ? "الرصيد" : "المستحقات" }),
      dueText(c.balance, "balance-card__value"),
      h("p", { class: "balance-card__meta" },
        c.late_days > 0 && h("span", { class: "text-danger" }, "متأخر منذ ", h("span", { class: "num", text: String(c.late_days) }), " يوم"),
        COMPLIANCE[c.compliance] && h("span", { text: COMPLIANCE[c.compliance].label })),
      c._temp ? h("p", { class: "detail__note", text: "مشترك جديد بانتظار المزامنة: رقم الحساب مؤقت حتى يصل إلى الخادم" })
        : c._pending && h("p", { class: "detail__note", text: "توجد عمليات بانتظار المزامنة" }));

    // 3) الأساسي: زران متجاوران بأعلى وزن
    const readLabel = store.state.settings?.opening_round ? (c.opening_read_at ? "عرض القراءة الافتتاحية" : "القراءة الافتتاحية") : c.read_this_cycle ? "عرض القراءة" : "إدخال قراءة";
    const primary = [
      canPay && h("button", { class: "btn btn--primary", type: "button", dataset: k("dpay"), text: "تسجيل دفعة", on: { click: () => openPaymentModal(this.#app, this.#c) } }),
      store.can("readings") && c.status !== "archived" && h("a", { class: "btn btn--primary", href: `#/round/${c.id}`, dataset: k("read"), text: readLabel }),
    ].filter(Boolean);

    // 4) الثانوي: صف واحد بأيقونة واسم
    const secondary = [
      c.phone && h("a", { class: "detail__sec", href: `tel:${c.phone}`, dataset: k("tel") }, icon("g-tel", 22), h("span", { text: "اتصال" })),
      h("button", { class: "detail__sec", type: "button", dataset: k("pdf"), on: { click: () => this.#statement() } }, icon("g-doc", 22), h("span", { text: "كشف حساب PDF" })),
      store.isAdmin && !c._temp && c.balance > 0 && c.phone && h("button", { class: "detail__sec", type: "button", dataset: k("remind"), on: { click: () => sendReminders(this.#app, [c]) } }, icon("g-clk", 22), h("span", { text: "تذكير بالسداد" })),
    ].filter(Boolean);

    // 5) خيارات أخرى: قائمة بتنفتح تحت الزر (حالتها بتضل بعد إعادة الرسم)
    const more = [
      store.can("customers") && writable && h("button", { class: "menu-item", type: "button", dataset: k("edit"), on: { click: () => openCustomerForm(this.#app, c) } }, icon("edit", 20), h("span", { text: "تعديل البيانات" })),
      admin && h("button", { class: "menu-item", type: "button", dataset: k("debt"), on: { click: () => openOpeningBalance(this.#app, c).then((ok) => ok && this.#load()) } }, icon("receipt", 20), h("span", { text: "إضافة دين سابق" })),
      admin && c.last_value == null && h("button", { class: "menu-item", type: "button", dataset: k("init"), on: { click: () => openInitialReading(this.#app, c).then((ok) => ok && this.#load()) } }, icon("gauge", 20), h("span", { text: "تعديل قراءة البداية" })),
      admin && h("button", { class: "menu-item", type: "button", dataset: k("archive"), on: { click: () => this.#archive(c) } }, icon("g-box", 20), h("span", { text: c.status === "archived" ? "إلغاء الأرشفة" : "أرشفة" })),
    ].filter(Boolean);
    const menuId = `more-${c.id}`;
    const moreBtn = more.length > 0 && h("button", {
      class: "btn btn--ghost detail__more", type: "button", dataset: k("more"),
      attrs: { "aria-expanded": String(this.#moreOpen), "aria-controls": menuId },
      on: { click: () => { this.#moreOpen = !this.#moreOpen; this.update(); } },
    }, icon("g-dots", 20), h("span", { text: "خيارات أخرى" }));
    const menu = more.length > 0 && h("ul", { class: "menu detail__menu", attrs: { id: menuId }, hidden: !this.#moreOpen }, more.map((b) => h("li", {}, b)));

    // 6) التبويبات (role=tablist، الأسهم بتنقّل بينها)
    const TABS = [["ledger", "الحركات"], ["readings", "القراءات"], ["info", "البيانات"]];
    const panelId = `tabpanel-${c.id}`;
    const tabs = h("div", { class: "tabs", attrs: { role: "tablist", "aria-label": "تفاصيل المشترك" } },
      TABS.map(([id, label]) => h("button", {
        class: `tabs__btn ${this.#tab === id ? "is-active" : ""}`, type: "button", text: label, dataset: k(`tab-${id}`),
        attrs: { role: "tab", id: `tab-${id}-${c.id}`, "aria-selected": String(this.#tab === id), "aria-controls": panelId, tabindex: this.#tab === id ? "0" : "-1" },
        on: { click: () => { this.#tab = id; this.update(); } },
      })));
    tabs.addEventListener("keydown", (e) => {
      const d = { ArrowLeft: 1, ArrowRight: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const i = TABS.findIndex(([id]) => id === this.#tab);
      this.#tab = TABS[(i + d + TABS.length) % TABS.length][0];
      this.update();
      this.#el.querySelector(`[data-focus-key="tab-${this.#tab}:${c.id}"]`)?.focus();
    });

    mount(this.#el,
      back, head, balance,
      primary.length > 0 && h("div", { class: `detail__primary ${primary.length === 1 ? "is-single" : ""}` }, primary),
      h("div", { class: "detail__secondary" }, secondary),
      moreBtn, menu,
      tabs,
      h("div", { class: "detail__body", attrs: { role: "tabpanel", id: panelId, "aria-labelledby": `tab-${this.#tab}-${c.id}` } }, this.#body(c)));
    if (keep) this.#el.querySelector(`[data-focus-key="${CSS.escape(keep)}"]`)?.focus({ preventScroll: true });
  }

  #moreOpen = false;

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
        h("span", { class: `ledger__amt num ${r.amount < 0 ? "amount--credit" : ""}`, text: Fmt.money(r.amount, true) }),
        h("span", { class: "ledger__bal num", attrs: { "aria-label": `الرصيد بعدها ${Fmt.money(r.run)}` }, text: Fmt.money(r.run) }),
        p && !p.reversed && !this.#data.local && this.#app.store.isAdmin && this.#app.store.writable && this.#rowMenu(r.id, [
          h("button", { class: "btn btn--danger-outline btn--sm", type: "button", text: "إلغاء الدفعة", dataset: { focusKey: `rev:${r.id}` }, on: { click: () => this.#reversePayment(p) } }),
        ]));
    }));
  }

  /** قائمة الصف (⋯): الإجراء ما بيكون أيقونة × مكشوفة (G3 2-هـ) */
  #rowMenu(id, items) {
    const open = this.#openRow === id;
    const wrap = h("div", { class: "row-menu" },
      h("button", {
        class: "icon-btn row-menu__btn", type: "button", dataset: { focusKey: `rowmenu:${id}` },
        attrs: { "aria-label": "خيارات الحركة", "aria-expanded": String(open) },
        on: { click: () => { this.#openRow = open ? null : id; this.update(); } },
      }, icon("g-dots", 20)),
      open && h("div", { class: "row-menu__items" }, items));
    return wrap;
  }

  #openRow = null;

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
    const { store } = this.#app;
    const s = store.state.settings ?? {};
    const row = (k, v, num = false) => v || v === 0 ? h("div", {}, h("dt", { text: k }), h("dd", { class: num ? "num" : "", text: String(v) })) : null;
    const disc = this.#data?.disc ?? [];
    return [
      h("dl", { class: "kv-list" },
        row("رقم الحساب", Fmt.account(c), true), row("الجوال", c.phone, true), row("رقم الهوية", c.national_id, true), row("رقم العداد", c.meter_no, true),
        row("العنوان", c.address), row("الطبلون", c.panel, true), row("ترتيب الجولة", c.route_order, true), row("قراءة البداية", Fmt.num(c.initial_reading), true),
        row("فئة السعر", `${Billing.tierName(c, s) ?? "السعر العام"} (${Fmt.num(Billing.priceFor(c, s))} ₪ للكيلو)`),
        row("متوسط الاستهلاك", c.avg_consumption ? `${Fmt.num(Math.round(c.avg_consumption * 10) / 10)} كيلو` : null),
        row("تاريخ الإضافة", Fmt.date(c.created_at), true), row("ملاحظات", c.notes)),
      disc.length > 0 && h("section", { class: "detail__log" }, h("h3", { text: "سجل الفصل وإعادة التوصيل" }),
        h("ul", { class: "simple-list" }, disc.map((d) => h("li", { text: `${Fmt.dateTime(d.created_at)} · ${d.action === "disconnect" ? "فصل" : "إعادة توصيل"}${d.note ? " · " + d.note : ""}` })))),
      this.#dangerZone(c),
    ];
  }

  /** منطقة الخطر: آخر تبويب «البيانات» فقط، كل إجراء بتأكيد (G3 2-هـ و3-ب) */
  #dangerZone(c) {
    const { store } = this.#app;
    const admin = store.isAdmin && store.writable && !c._temp;
    const rows = [
      admin && c.status !== "archived" && c.status !== "disconnected" && ["فصل", "يوقف الخدمة حتى «إعادة توصيل».", "فصل", () => toggleConnection(this.#app, c).then(() => this.#load())],
      admin && ["حذف نهائي", "يحذف المشترك وكل حركاته وقراءاته.", "حذف نهائي", () => this.#purge(c)],
      c._temp && store.can("customers") && ["حذف المشترك الجديد", "لم يصل إلى الخادم بعد؛ يُحذف من هذا الجهاز مع عملياته.", "حذف المشترك الجديد",
        async () => { if (await discardTempCustomer(this.#app, c.id)) this.#onBack(); }],
    ].filter(Boolean);
    if (!rows.length) return null;
    const id = `dz-${c.id}`;
    return h("section", { class: "danger-zone", attrs: { "aria-labelledby": id } },
      h("h3", { attrs: { id } }, icon("st-lt", 16), h("span", { text: "منطقة الخطر" })),
      h("p", { text: "إجراءات تغيّر حالة المشترك أو تحذفه. كلٌّ منها يطلب تأكيداً." }),
      rows.map(([title, desc, label, run]) => h("div", { class: "danger-zone__row" },
        h("div", {}, h("b", { text: title }), h("span", { text: desc })),
        h("button", { class: "btn btn--danger-outline btn--sm", type: "button", text: label, dataset: { focusKey: `dz:${label}:${c.id}` }, on: { click: run } }))));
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

  /** حذف نهائي (المدير): يتفعّل الزر بكتابة رقم الحساب (G3 3-ب)، والتركيز الأولي على «إلغاء» */
  async #purge(c) {
    const { api, store, outbox } = this.#app;
    const nLedger = this.#data?.ledger?.length, nRead = this.#data?.readings?.length;
    const done = await Modal.typeToConfirm({
      title: `حذف ${c.name} نهائياً؟`,
      lines: [
        nLedger != null ? ["سيُحذف مع كل حركاته (", h("span", { class: "num", text: String(nLedger) }), ") وقراءاته (", h("span", { class: "num", text: String(nRead) }), ") ودفعاته ورسائله."] : "سيُحذف مع كل حركاته وقراءاته ودفعاته ورسائله.",
        Number(c.balance) !== 0 && ["الرصيد الحالي: ", h("span", { class: "num", text: Fmt.money(c.balance) }), "."],
        "لا يمكن التراجع عن هذا. يبقى سجل بالحذف في «سجل التدقيق».",
        "لإخفائه مع الاحتفاظ بسجله استخدم «أرشفة» من «خيارات أخرى».",
      ],
      expect: String(c.account_no),
      label: ["اكتب رقم الحساب ", h("span", { class: "num", text: String(c.account_no) }), " للتأكيد"],
      inputLabel: "رقم الحساب للتأكيد",
      why: "يتفعّل الزر عند كتابة رقم الحساب كما هو.",
      confirmText: `حذف ${c.name} نهائياً`,
      run: async () => {
        try {
          // الخادم بيتحقق من الاسم كمان (حماية إضافية)
          const r = await api.rpc("delete_customer", { p_customer: c.id, p_confirm_name: c.name.trim() });
          for (const it of outbox.pendingFor(c.id)) await outbox.discard(it.id);
          store.removeCustomer(c.id);
          return { ok: true, name: r.name };
        } catch (e) {
          return { error: e.network ? "يتطلب الحذف اتصالاً بالإنترنت" : e.message };
        }
      },
    });
    if (!done?.ok) return;
    Toast.ok(`حُذف المشترك «${done.name}» نهائياً`);
    this.#onBack();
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
