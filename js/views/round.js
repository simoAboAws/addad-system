// القراءات (G3 2-ج، G4 §4–§5): مشترك واحد بالشاشة، نافذة العدّاد، لوحة أرقام 48، وحفظ بصف مستقل تحت اللوحة.
// الشاشة شبكة صفوف ثابتة (بلا تمرير على أي جوال ≥ 320×568 كتطبيق مثبّت)، والنتيجة بتنعرض داخل الصفحة (بلا إشعار عائم).
// بتشتغل بدون نت: الحفظ بصندوق الصادر، والشارة بتعدّ المعلّق.
import { h, icon, mount, uuid, starMark } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Billing } from "../core/billing.js";
import { NumPad, Modal, Toast, toggle, emptyState, statusMark } from "../ui/components.js";
import { MeterWindow } from "../ui/meter-window.js";
import { openEditReading, panelsOf, openInitialReading, finishOpening } from "./actions.js";
import { smartFilter } from "./customers.js";

// أكثر من هيك بدورة وحدة لزبون ما إله سجل = غالباً خطأ إدخال
const HUGE_KWH = 1000;
// تحديث بالخلفية أثناء الجولة: يبيّن قراءات الموظفين الثانيين أول بأول
const LIVE_MS = 45000;
const PANEL_KEY = "addad.round.panel";
const savedPanel = () => { try { return localStorage.getItem(PANEL_KEY) ?? ""; } catch { return ""; } };

/** عدد خانات الجزء الصحيح: 1415.5 → 4 */
const intDigits = (x) => String(Math.trunc(Math.abs(Number(x)))).length;
/** رقم داخل جملة عربية: معزول الاتجاه وجدولي */
const n = (text, tag = "b") => h(tag, { class: "num", text });

export class RoundView {
  #app;
  #el;
  #pad;
  #index = 0;
  #order = [];
  #meterChange = false;
  #reason = "";
  #win = null;
  #bill;
  #warn;
  #note;
  #saveBtn;
  #backBtn;
  #onStore;
  #onlyUnread = true;
  #panel = savedPanel();
  #timer = null;
  #shownRead = null;
  #cycleId = null;
  #flash = null;   // تأكيد ضمني بعد الحفظ: { text } يظهر مكان المعاينة لحد أول ضغطة
  #rollFrom = "";  // أرقام القراءة المحفوظة لحركة الدوران
  #odd = null;     // استهلاك غير معتاد ظاهر: الحفظ = «تأكيد وحفظ»

  constructor(app, params) {
    this.#app = app;
    this.#el = h("div", { class: "page round" });
    this.#pad = new NumPad({ onChange: () => this.#update(), onEnter: () => this.#save(), maxDecimals: 3 });
    if (!panelsOf(app.store.state.customers).includes(this.#panel)) this.#panel = "";
    this.#buildOrder();
    if (params.id) {
      let i = this.#order.findIndex((c) => c.id === params.id);
      // المشترك المطلوب من طبلون ثاني: بنروح على طبلونه
      if (i < 0 && this.#panel) { this.#panel = app.store.customer(params.id)?.panel ?? ""; this.#buildOrder(); i = this.#order.findIndex((c) => c.id === params.id); }
      if (i >= 0) this.#index = i;
    } else {
      const i = this.#order.findIndex((c) => !this.#isRead(c));
      this.#index = i >= 0 ? i : 0;
    }
    this.#cycleId = this.#modeKey();
    this.#onStore = (e) => {
      // التحديث بالخلفية بيبعت «cycle» كل مرة: بنعيد الرسم بس إذا الدورة نفسها تغيّرت (عشان ما ينمسح رقم عم ينكتب)
      const cid = this.#modeKey();
      if (e.detail.keys.includes("all") || cid !== this.#cycleId) { this.#cycleId = cid; this.#render(); return; }
      // موظف ثاني قرأ المشترك اللي قدّامك (وصل بالتحديث): بتنقلب الشاشة لـ «تمت القراءة بواسطة…» إذا ما بلّشت تكتب
      const c = this.#c;
      if (c && this.#isRead(c) && this.#shownRead === false && !this.#pad.value) this.#render();
    };
    app.store.addEventListener("change", this.#onStore);
    this.#timer = setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine !== false && !document.querySelector(".modal")) app.store.refresh().catch(() => {});
    }, LIVE_MS);
    this.#render();
  }

  get element() { return this.#el; }
  get viewName() { return "round"; }
  /** الصفحة بترسم شريطها بنفسها (العنوان + التقدّم + البحث) */
  get ownHeader() { return true; }
  focusTarget() { return this.#win?.element ?? null; }

  /** مفتاح الوضع: الدورة الحالية أو الجولة الافتتاحية (تغيّره = إعادة رسم) */
  #modeKey() { return this.#opening ? "opening" : (this.#app.store.state.cycle?.id ?? null); }

  #buildOrder() {
    this.#order = this.#app.store.state.customers
      .filter((c) => c.status !== "archived" && (!this.#panel || (c.panel ?? "") === this.#panel))
      .sort((a, b) => a.route_order - b.route_order || (a.account_no ?? Infinity) - (b.account_no ?? Infinity));
  }

  /** الجولة الافتتاحية (بعد إعادة الضبط): القراءة بتصير قراءة بداية بدون فاتورة */
  get #opening() { return !!this.#app.store.state.settings?.opening_round; }

  #isRead(c) { return this.#opening ? !!c?.opening_read_at : !!c?.read_this_cycle; }

  get #c() {
    const c = this.#order[this.#index];
    return c ? this.#app.store.customer(c.id) ?? c : null;
  }

  /** شريط الجولة: العنوان (أو الطبلون) · التقدّم بتدريج · «بحث / القائمة» */
  #bar(done, total) {
    const { store } = this.#app;
    const opening = this.#opening;
    const panels = panelsOf(store.state.customers);
    const panelSel = panels.length > 0 && h("select", { class: "round__panel", attrs: { "aria-label": "الطبلون" },
      on: { change: (e) => this.#setPanel(e.target.value) } },
      h("option", { value: "", text: "جميع الطبلونات", selected: !this.#panel }),
      panels.map((p) => {
        const list = store.state.customers.filter((x) => x.status !== "archived" && (x.panel ?? "") === p);
        return h("option", { value: p, text: `طبلون ${p} (${list.filter((x) => this.#isRead(x)).length}/${list.length})`, selected: p === this.#panel });
      }));
    const fill = h("i", { class: "round__ticks-fill" });
    fill.style.setProperty("--done", total ? String(done / total) : "0");
    return h("div", { class: "round__bar round__progress-row" },
      h("h2", { class: `round__title ${panelSel ? "sr-only" : ""}`, text: opening ? "الجولة الافتتاحية" : "القراءات" }),
      panelSel,
      total > 0 && h("div", { class: "round__prog", attrs: { role: "img", "aria-label": `${done} من ${total} قراءة` } },
        h("span", { class: "num", attrs: { "aria-hidden": "true" }, text: `${done} / ${total}` }),
        h("span", { class: "round__ticks", attrs: { "aria-hidden": "true" } }, fill)),
      total > 0 && h("button", { class: "round__find", type: "button", on: { click: () => this.#openList() } },
        icon("g-search", 20), h("span", { text: "بحث / القائمة" })));
  }

  #render() {
    const { store } = this.#app;
    const cycle = store.state.cycle;
    const opening = this.#opening;
    const prevValue = this.#rollFrom;
    this.#rollFrom = "";
    this.#win = null;
    this.#el.className = `page round ${opening ? "round--opening" : ""}`;
    if (!cycle && !opening) {
      this.#el.classList.add("round--empty");
      mount(this.#el, this.#bar(0, 0), emptyState(store.isAdmin ? "لا توجد دورة مفتوحة. يمكنك بدء دورة جديدة من الصفحة الرئيسية." : "لم يبدأ المدير دورة القراءات بعد.", "gauge",
        store.isAdmin && h("a", { class: "btn btn--primary", href: "#/", text: "الرئيسية" })));
      return;
    }
    if (!this.#order.length) {
      this.#el.classList.add("round--empty");
      mount(this.#el, this.#bar(0, 0), emptyState("لا يوجد مشتركون بعد.", "users", store.can("customers") && h("a", { class: "btn btn--primary", href: "#/customers", text: "إضافة مشتركين" })));
      return;
    }
    const c = this.#c;
    const done = this.#order.filter((x) => this.#isRead(store.customer(x.id))).length;
    const total = this.#order.length;
    this.#meterChange = false;
    this.#reason = "";
    this.#odd = null;

    const already = this.#isRead(c);
    this.#shownRead = !!already;
    const prev = opening ? c.initial_reading : c.prev_value;
    const prevDate = opening ? "للمقارنة فقط" : c.prev_read_at ? Fmt.dayDate(c.prev_read_at) : "القراءة الأولى";
    const meta = [`حساب ${Fmt.account(c)}`, c.meter_no && `عداد ${c.meter_no}`, c.panel && `الطبلون ${c.panel}`, c.address].filter(Boolean).join(" · ");
    const status = c._pending ? "pending" : already ? "read" : c.status === "disconnected" ? "cut" : "unread";

    // بطاقة المشترك + السابقة (display: contents، كل سطر صف بالشبكة)
    const card = h("div", { class: "round__card" },
      h("div", { class: "round__who" },
        h("div", { class: "round__r1" },
          h("h3", { class: "round__name" }, h("span", { class: "round__name-text", text: c.name }), Billing.isSpecial(c) && starMark(Billing.tierName(c, store.state.settings))),
          statusMark(status),
          h("span", { class: "round__prev-inline" }, "السابقة ", n(Fmt.num(prev)))),
        h("p", { class: "round__meta", text: meta })),
      h("p", { class: "round__prev" },
        h("span", { text: opening ? "المسجّلة سابقاً" : "السابقة" }), " ", n(Fmt.num(prev)),
        h("span", { class: "round__prev-date", text: ` · ${prevDate}` })));

    // نافذة العدّاد
    this.#win = new MeterWindow({ label: already ? "القراءة المسجّلة" : opening ? "القراءة الافتتاحية" : "القراءة الحالية", editable: !already });
    const field = h("div", { class: "round__field" },
      h("span", { class: "round__label", attrs: { "aria-hidden": "true" } }, already ? "المسجّلة" : h("span", {}, "القراءة", h("span", { class: "round__label-2" }, " الحالية"))),
      this.#win.element);

    // صف المعاينة / التنبيه / التأكيد الضمني (واحد بس ظاهر)
    this.#warn = h("div", { class: "round__warn" });
    this.#bill = h("div", { class: "round__bill" });
    this.#note = h("div", { class: "round__note", attrs: { role: "status" } });
    const statusRow = h("div", { class: "round__status" }, this.#warn, this.#bill, this.#note);

    const spacer = h("div", { class: "round__spacer" },
      opening && h("p", { class: "round__intro" }, icon("g-meter", 16),
        h("span", { text: "الجولة الافتتاحية: سجّل الرقم الظاهر فعلياً على العداد. تُعتمد قراءةَ بداية دون فاتورة، وتُحتسب أول فاتورة منها في الدورة القادمة." })));

    // الإجراءات: «حفظ والتالي» (أعرض، في البداية تحت الإبهام) + «السابق»
    this.#saveBtn = h("button", { class: "btn btn--primary round__save", type: "button", on: { click: () => (already ? this.#next() : this.#save()) } });
    this.#backBtn = h("button", { class: "btn btn--outline round__back", type: "button", disabled: this.#index === 0, on: { click: () => (this.#odd ? this.#clear() : this.#go(this.#index - 1)) } });
    const nav = h("div", { class: "round__nav" },
      this.#saveBtn,
      already && (!opening || store.isAdmin) && h("button", { class: "btn btn--outline round__edit", type: "button", disabled: !store.writable, on: { click: () => this.#edit() } }, h("span", { text: "تعديل" })),
      this.#backBtn);
    this.#drawActions(already);

    mount(this.#el, this.#bar(done, total), card, field, statusRow, spacer,
      h("div", { class: "round__pad" }, already ? this.#readView(c) : this.#pad.element), nav);

    if (already) {
      this.#win.set(Fmt.plain(opening ? c.initial_reading : c.current_value));
      if (!opening) mount(this.#bill, h("span", {}, "الفاتورة ", n(Fmt.money(c.current_invoice))));
    } else {
      this.#pad.set("");
      this.#win.rollFrom(prevValue);
    }
    if (!store.writable && !already) mount(this.#warn, this.#alert("انتهى الاشتراك، ولا يمكن إضافة قراءات جديدة.", "danger"));
    this.#drawNote();
    // التركيز بيضل على خانة القراءة بعد الحفظ (G3 3-د)، إلا إذا المستخدم بمكان ثاني (حوار، قائمة)
    const a = document.activeElement;
    if (!already && (!a || a === document.body || this.#el.contains(a) || a.closest?.(".bottombar, .rail, .sidebar"))) {
      if (this.#el.isConnected) this.#win.element.focus({ preventScroll: true });
    }
  }

  #drawActions(already = this.#isRead(this.#c)) {
    const odd = !already && this.#odd;
    mount(this.#saveBtn, h("span", { text: already ? "التالي" : odd ? "تأكيد وحفظ" : "حفظ والتالي" }), !odd && icon("g-chev", 20));
    mount(this.#backBtn, odd ? h("span", { text: "تصحيح" }) : [icon("g-chev", 20, "icon--flip"), h("span", { text: "السابق" })]);
    this.#backBtn.disabled = !odd && this.#index === 0;
    this.#saveBtn.setAttribute("aria-disabled", String(!already && !this.#app.store.writable));
  }

  /** سطر التأكيد الضمني أو اكتمال الجولة (مكان المعاينة، لحد أول ضغطة) */
  #drawNote() {
    if (!this.#flash) { mount(this.#note); return; }
    mount(this.#note, icon("st-ok", 16, "round__ok"), h("span", { class: "round__note-text", text: this.#flash }));
  }

  #alert(text, kind) {
    return h("p", { class: `round__alert alert--${kind}`, attrs: { role: "alert" } }, icon(kind === "danger" ? "st-lt" : "alert", 16), h("span", {}, text));
  }

  #setPanel(p) {
    this.#panel = p;
    try { localStorage.setItem(PANEL_KEY, p); } catch { /* */ }
    this.#buildOrder();
    const i = this.#order.findIndex((c) => !this.#isRead(c));
    this.#index = i >= 0 ? i : 0;
    this.#flash = null;
    if (this.#order[this.#index]) history.replaceState(null, "", `#/round/${this.#order[this.#index].id}`);
    this.#render();
  }

  #readView(c) {
    if (this.#opening) {
      return h("div", { class: "round__done" },
        icon("st-ok", 28, "round__ok"),
        h("p", { class: "round__by" }, c.opening_read_by_name ? `سُجّلت القراءة الافتتاحية بواسطة ${c.opening_read_by_name}` : "سُجّلت القراءة الافتتاحية",
          c.opening_read_at && h("span", { class: "round__by-at num", text: Fmt.dateTime(c.opening_read_at) })),
        h("p", {}, "قراءة البداية: ", n(Fmt.num(c.initial_reading))),
        h("p", { class: "round__muted", text: "تُحتسب أول فاتورة من هذه القراءة في الدورة القادمة." }));
    }
    return h("div", { class: "round__done" },
      icon("st-ok", 28, "round__ok"),
      c.current_read_by && h("p", { class: "round__by" }, `تمت القراءة بواسطة ${c.current_read_by}`,
        c.current_read_at && h("span", { class: "round__by-at num", text: Fmt.dateTime(c.current_read_at) })),
      h("p", {}, "قراءة الدورة الحالية: ", n(Fmt.num(c.current_value))),
      h("p", {}, "الفاتورة: ", n(Fmt.money(c.current_invoice))),
      c.current_locked && h("p", { class: "round__muted", text: "أُرسلت الرسالة إلى المشترك، وأصبح التعديل متاحاً للمدير فقط." }));
  }

  #clear() {
    this.#pad.set("");
    this.#win?.element.focus({ preventScroll: true });
  }

  #update() {
    const c = this.#c;
    if (!c || this.#isRead(c) || !this.#win) return;
    const raw = this.#pad.value;
    if (raw && this.#flash) { this.#flash = null; this.#drawNote(); }
    this.#odd = null;
    let warn = false;
    mount(this.#bill);
    if (this.#app.store.writable) mount(this.#warn);
    const finish = () => { this.#win.set(raw, { warn }); this.#drawActions(false); };
    if (!raw || raw === ".") return finish();
    // الجولة الافتتاحية: بدون فاتورة ولا مقارنة بالقراءة القديمة (ممكن تكون غلط)
    if (this.#opening) {
      const diff = Number(raw) - Number(c.initial_reading);
      if (Number(c.initial_reading) > 0 && diff !== 0) {
        mount(this.#bill, h("span", {}, "الفرق عن المسجّلة سابقاً ", n(`${diff > 0 ? "+" : ""}${Fmt.num(Math.round(diff * 1000) / 1000)} kWh`)));
      }
      return finish();
    }
    const value = Number(raw);
    const s = this.#app.store.state.settings;
    const prev = Number(c.prev_value);
    // أثناء الكتابة: «8» من قراءة سابقة 74 لسا رقم ناقص، مش قراءة أقل. التحذير بيطلع لما يكتمل عدد الخانات
    // (الحفظ نفسه بيرفض الأقل من السابقة إلا بسبب)
    if (value < prev && intDigits(raw) < intDigits(prev)) return finish();
    const price = Billing.priceFor(c, s);
    const b = Billing.preview({ value, previous: prev, meterChange: false, price, ...Billing.minArgs(s) });
    if (value < prev) {
      // التنبيه بيحلّ محل المعاينة (G3)، والسبب بينطلب بحوار عند الحفظ
      warn = true;
      mount(this.#warn, this.#alert(`أقل من السابقة (${Fmt.num(prev)}). يُطلب السبب عند الحفظ.`, "danger"));
      return finish();
    }
    const odd = this.#oddConsumption(c, b.consumption);
    if (odd) {
      warn = true;
      this.#odd = odd;
      mount(this.#warn, this.#alert(odd.short, "warn"));
      return finish();
    }
    // المعاينة: الاستهلاك (× سعر الكيلو) والمبلغ
    mount(this.#bill,
      h("span", { class: "round__use" }, "الاستهلاك ", h("bdi", { class: "num" }, h("b", { text: Fmt.num(b.consumption) }), ` kWh × ${Fmt.num(price)} ₪`)),
      h("span", { class: "round__amount" }, b.minApplied ? "الحد الأدنى " : "المبلغ ", n(Fmt.money(b.final))));
    finish();
  }

  /** استهلاك غريب: أكثر من X أضعاف المعدّل، أو رقم كبير جداً لزبون بدون سجل */
  #oddConsumption(c, consumption) {
    const s = this.#app.store.state.settings;
    const avg = Number(c.avg_consumption);
    if (avg > 0 && consumption > avg * Number(s.abnormal_factor ?? 3)) {
      return { short: `استهلاك غير معتاد: ${Fmt.num(consumption)} kWh (المتوسط ${Fmt.num(Math.round(avg * 10) / 10)})` };
    }
    if (!(avg > 0) && consumption > HUGE_KWH) {
      return { short: `استهلاك مرتفع جداً: ${Fmt.num(consumption)} kWh. تحقّق من الرقم` };
    }
    return null;
  }

  /** القراءة أقل من السابقة: حوار يطلب السبب (إلزامي) ويبيّن الفاتورة على عداد جديد */
  async #askReason(c, value) {
    const s = this.#app.store.state.settings;
    const b = Billing.preview({ value, previous: Number(c.prev_value), meterChange: true, price: Billing.priceFor(c, s), ...Billing.minArgs(s) });
    let m;
    const reason = h("textarea", { class: "input", name: "reason", attrs: { rows: 2, placeholder: "مثال: استبدال العداد" } });
    const err = h("p", { class: "field__error", attrs: { role: "alert" } });
    const ok = () => { const v = reason.value.trim(); if (!v) { err.textContent = "يُرجى كتابة السبب"; reason.focus(); return; } m.close(v); };
    m = new Modal({ title: "القراءة أقل من السابقة", size: "sm",
      body: h("div", { class: "stack" },
        h("p", {}, "القراءة ", n(Fmt.num(value)), " أقل من السابقة ", n(Fmt.num(c.prev_value)), ". لا تُقبل إلا عند استبدال العداد أو تصحيح القراءة."),
        h("p", { class: "muted" }, "تُحتسب على عداد جديد: ", n(`${Fmt.num(b.consumption)} kWh`), "، والمبلغ ", n(Fmt.money(b.final)), "."),
        h("label", { class: "field" }, h("span", { class: "field__label", text: "السبب (مطلوب)" }), reason, err)),
      footer: [
        h("button", { class: "btn btn--ghost", type: "button", text: "إلغاء", on: { click: () => m.close(null) } }),
        h("button", { class: "btn btn--primary", type: "button", text: "حفظ مع السبب", on: { click: ok } }),
      ] });
    return m.open();
  }

  async #save() {
    const { store, outbox } = this.#app;
    const c = this.#c;
    if (!c || this.#isRead(c) || !store.writable) return;
    const raw = this.#pad.value;
    if (!raw || raw === ".") {
      mount(this.#warn, this.#alert("يُرجى إدخال القراءة", "danger"));
      this.#win.set(raw, { warn: true });
      this.#win.element.focus({ preventScroll: true });
      return;
    }
    const value = Number(raw);
    if (this.#opening) { await this.#saveOpening(c, value); return; }
    const prev = Number(c.prev_value);
    this.#meterChange = false;
    this.#reason = "";
    if (value < prev) {
      const why = await this.#askReason(c, value);
      if (!why) { this.#win.element.focus({ preventScroll: true }); return; }
      this.#meterChange = true;
      this.#reason = why;
    }
    const s = store.state.settings;
    const b = Billing.preview({ value, previous: prev, meterChange: this.#meterChange, price: Billing.priceFor(c, s), ...Billing.minArgs(s) });
    // استهلاك غير معتاد: التنبيه ظاهر داخل الصفحة وزر الحفظ صار «تأكيد وحفظ»، فالضغط هو التأكيد
    // قبل الحفظ (مع إنترنت): يمكن موظف ثاني قرأ نفس المشترك هلأ
    if (await this.#alreadyRead(c, value, store.state.cycle.id)) return;
    const id = uuid();
    await outbox.add({
      id, kind: "reading", fn: "submit_reading", customer_id: c.id, label: `قراءة ${c.name}`,
      args: { p_client_uuid: id, p_customer: c.id, p_cycle: store.state.cycle.id, p_value: value, p_meter_change: this.#meterChange, p_reason: this.#reason.trim() || null },
    });
    store.patchCustomer(c.id, { read_this_cycle: true, current_value: value, current_invoice: b.final, last_value: value, balance: Number(c.balance) + b.final });
    navigator.vibrate?.(20);
    this.#saved(c, raw);
  }

  /** قراءة افتتاحية: نفس فحص التكرار، وبتنحفظ بصندوق الصادر (بتشتغل بدون نت) */
  async #saveOpening(c, value) {
    const { store, outbox } = this.#app;
    if (await this.#alreadyRead(c, value, null)) return;
    const id = uuid();
    const by = store.profile?.full_name || store.profile?.username || null;
    await outbox.add({ id, kind: "reading", fn: "submit_opening_reading", customer_id: c.id, label: `قراءة افتتاحية ${c.name}`, by,
      args: { p_customer: c.id, p_value: value } });
    store.patchCustomer(c.id, { initial_reading: value, prev_value: value, opening_read_at: new Date().toISOString(), opening_read_by_name: by });
    navigator.vibrate?.(20);
    this.#saved(c, String(value));
  }

  /** التأكيد الضمني (G3 2-ج): التقدّم بيزيد، وسطر «حُفظت…» مكان المعاينة للمشترك الجديد، بلا إشعار عائم */
  #saved(c, raw) {
    const offline = navigator.onLine === false || this.#app.store.state.online === false;
    this.#flash = offline ? `حُفظت على الجهاز: ${c.name}` : `حُفظت قراءة: ${c.name}`;
    this.#rollFrom = raw;
    this.#next();
  }

  /** مع إنترنت: إذا موظف ثاني قرأ المشترك، بنعرض مين وما بنحفظ. بيرجع true إذا انقرا */
  async #alreadyRead(c, value, cycleId) {
    if (navigator.onLine === false || c._temp) return false;
    const other = await this.#app.api.rpc("reading_status", { p_customer: c.id, p_cycle: cycleId }).catch(() => null);
    if (!other?.read) return false;
    await this.#app.store.refreshCustomer(c.id).catch(() => {});
    let info;
    info = new Modal({ title: "تمت قراءة هذا المشترك", size: "sm",
      body: h("p", { class: "muted", text: `قرأ ${other.by ?? "موظف آخر"} عداد «${c.name}» ${other.at ? `في ${Fmt.dateTime(other.at)}` : ""}، والقراءة المسجّلة ${Fmt.num(other.value)}. لم تُحفظ قراءة ثانية.${Number(other.value) !== value ? " إذا كانت القراءة المسجّلة خاطئة، يمكن للمدير تعديلها." : ""}` }),
      footer: [h("button", { class: "btn btn--primary", type: "button", text: "حسناً", on: { click: () => info.close(true) } })] });
    await info.open();
    this.#render();
    return true;
  }

  #next() {
    const { store } = this.#app;
    // التالي اللي لسا ما انقرا (بالترتيب)، وإذا خلصوا الكل: التالي مباشرة
    const count = this.#order.length;
    for (let k = 1; k <= count; k++) {
      const i = (this.#index + k) % count;
      if (!this.#onlyUnread || !this.#isRead(store.customer(this.#order[i].id))) { this.#go(i, true); return; }
    }
    // اكتملت الجولة: السطر نفسه بيقول هيك (مع العدد)
    this.#flash = `${this.#opening ? "اكتملت جميع القراءات الافتتاحية" : "اكتملت جولة القراءات"} (${count} من ${count})`;
    this.#render();
  }

  #go(i, keepFlash = false) {
    if (i < 0 || i >= this.#order.length) return;
    if (!keepFlash) this.#flash = null;
    this.#index = i;
    history.replaceState(null, "", `#/round/${this.#order[i].id}`);
    this.#render();
  }

  async #edit() {
    const { api, store } = this.#app;
    const c = this.#c;
    if (this.#opening) { await openInitialReading(this.#app, c); this.#render(); return; }
    let reading = null;
    try {
      [reading] = await api.select("readings", (q) => q.eq("id", c.current_reading_id));
    } catch {
      // بدون نت: من البيانات المحلية
      reading = { id: c.current_reading_id, value: c.current_value, previous_value: c.prev_value, price: Billing.priceFor(c, store.state.settings), final_amount: c.current_invoice, meter_change: false };
    }
    if (!reading?.id) { Toast.error("لم تتم مزامنة القراءة بعد. يُرجى المحاولة بعد قليل"); return; }
    await openEditReading(this.#app, c, reading);
    this.#render();
  }

  #openList() {
    const { store } = this.#app;
    const list = h("ul", { class: "pick-list" });
    const search = h("input", { class: "input", attrs: { type: "search", placeholder: "الاسم أو رقم الهوية أو العداد", "aria-label": "بحث في المشتركين" } });
    const onlyUnread = toggle("only", this.#onlyUnread, "الانتقال بزر «التالي» إلى غير المقروءين فقط");
    let modal;
    const draw = () => {
      const rows = smartFilter(this.#order.map((x) => store.customer(x.id) ?? x), search.value);
      mount(list, rows.slice(0, 200).map((c) => h("li", {},
        h("button", { class: "pick-list__btn", type: "button", on: { click: () => { modal.close(); this.#go(this.#order.findIndex((o) => o.id === c.id)); } } },
          h("span", { class: "muted num", text: c.account_no ? `#${c.account_no}` : "مؤقت" }), h("strong", { text: c.name }),
          h("span", { class: this.#isRead(c) ? "text-ok" : "muted" }, this.#isRead(c) ? [h("span", { class: "num", text: Fmt.num(this.#opening ? c.initial_reading : c.current_value) }), icon("st-ok", 16)] : "لم تتم")))));
    };
    search.addEventListener("input", draw);
    onlyUnread.querySelector("input").addEventListener("change", (e) => { this.#onlyUnread = e.target.checked; });
    draw();
    const finish = this.#opening && store.isAdmin && h("button", { class: "btn btn--outline", type: "button", on: { click: () => { modal.close(); finishOpening(this.#app); } } },
      icon("check", 18), h("span", { text: "إنهاء الجولة الافتتاحية" }));
    modal = new Modal({ title: "المشتركون في الجولة", body: h("div", { class: "stack" }, search, onlyUnread, finish, list) });
    modal.open();
  }

  destroy() {
    clearInterval(this.#timer);
    this.#pad.destroy();
    this.#app.store.removeEventListener("change", this.#onStore);
  }
}
