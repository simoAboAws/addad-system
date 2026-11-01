// جولة القراءات: زبون واحد بالشاشة، لوحة أرقام كبيرة، الفاتورة بتنحسب أثناء الكتابة، بيشتغل بدون نت
import { h, icon, mount, uuid, starMark } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Billing } from "../core/billing.js";
import { NumPad, Modal, Toast, toggle, emptyState, badge } from "../ui/components.js";
import { openEditReading } from "./actions.js";
import { smartFilter } from "./customers.js";

// أكثر من هيك بدورة وحدة لزبون ما إله سجل = غالباً خطأ إدخال
const HUGE_KWH = 1000;

export class RoundView {
  #app;
  #el;
  #pad;
  #index = 0;
  #order = [];
  #meterChange = false;
  #reason = "";
  #display;
  #bill;
  #warn;
  #saveBtn;
  #onStore;
  #onlyUnread = true;

  constructor(app, params) {
    this.#app = app;
    this.#el = h("div", { class: "page round" });
    this.#pad = new NumPad({ onChange: () => this.#update(), onEnter: () => this.#save(), maxDecimals: 3 });
    this.#buildOrder();
    if (params.id) {
      const i = this.#order.findIndex((c) => c.id === params.id);
      if (i >= 0) this.#index = i;
    } else {
      const i = this.#order.findIndex((c) => !c.read_this_cycle);
      this.#index = i >= 0 ? i : 0;
    }
    this.#onStore = (e) => { if (e.detail.keys.includes("cycle") || e.detail.keys.includes("all")) this.#render(); };
    app.store.addEventListener("change", this.#onStore);
    this.#render();
  }

  get element() { return this.#el; }

  #buildOrder() {
    this.#order = this.#app.store.state.customers
      .filter((c) => c.status !== "archived")
      .sort((a, b) => a.route_order - b.route_order || (a.account_no ?? Infinity) - (b.account_no ?? Infinity));
  }

  get #c() {
    const c = this.#order[this.#index];
    return c ? this.#app.store.customer(c.id) ?? c : null;
  }

  #render() {
    const { store } = this.#app;
    const cycle = store.state.cycle;
    if (!cycle) {
      mount(this.#el, emptyState(store.isAdmin ? "لا توجد دورة مفتوحة. يمكنك بدء دورة جديدة من الصفحة الرئيسية." : "لم يبدأ المدير دورة القراءات بعد.", "gauge",
        store.isAdmin && h("a", { class: "btn btn--primary", href: "#/", text: "الرئيسية" })));
      return;
    }
    if (!this.#order.length) {
      mount(this.#el, emptyState("لا يوجد مشتركون بعد.", "users", store.can("customers") && h("a", { class: "btn btn--primary", href: "#/customers", text: "إضافة مشتركين" })));
      return;
    }
    const c = this.#c;
    const done = this.#order.filter((x) => store.customer(x.id)?.read_this_cycle).length;
    const total = this.#order.length;
    this.#meterChange = false;
    this.#reason = "";

    const progressFill = h("span", { class: "progress__fill" });
    progressFill.style.width = `${(done / total) * 100}%`;
    const top = h("div", { class: "round__top" },
      h("div", { class: "round__progress" },
        h("div", { class: "round__progress-row" },
          h("strong", { text: `الدورة ${cycle.number} · ${Fmt.dayDate(cycle.scheduled_date)}` }),
          h("span", { class: "muted", text: `${done}/${total} قراءة` })),
        h("div", { class: "progress progress--amber" }, progressFill)),
      h("button", { class: "btn btn--ghost btn--sm", on: { click: () => this.#openList() } }, icon("search", 18), h("span", { text: "بحث / القائمة" })));

    this.#display = h("div", { class: "round__display", attrs: { "aria-live": "polite" } });
    this.#bill = h("div", { class: "round__bill" });
    this.#warn = h("div", { class: "round__warn" });

    const already = c.read_this_cycle;
    const prevDate = c.prev_read_at ? Fmt.dayDate(c.prev_read_at) : "القراءة الأولى";
    const card = h("section", { class: "round__card" },
      h("div", { class: "round__who" },
        h("div", {},
          h("h2", { class: "round__name" }, c.name, Billing.isSpecial(c) && starMark(Billing.tierName(c, store.state.settings))),
          h("p", { class: "muted" }, `رقم الحساب ${Fmt.account(c)}`, c.meter_no ? ` · رقم العداد ${c.meter_no}` : "", c.address ? ` · ${c.address}` : "")),
        h("div", { class: "round__badges" },
          c.status === "disconnected" && badge("مفصول", "dark"),
          already && badge("تمت القراءة", "ok"),
          c._pending && badge("بانتظار المزامنة", "warn"))),
      h("div", { class: "round__prev" },
        h("span", { class: "muted", text: "القراءة السابقة للعداد" }),
        h("strong", { class: "round__prev-value", text: Fmt.num(c.prev_value) }),
        h("span", { class: "muted", text: prevDate })),
      !already && h("label", { class: "round__label", text: "أدخل القراءة الحالية الظاهرة على العداد" }),
      this.#display, this.#bill, this.#warn);

    const nav = h("div", { class: "round__nav" },
      h("button", { class: "btn btn--ghost btn--lg", attrs: { "aria-label": "السابق" }, disabled: this.#index === 0, on: { click: () => this.#go(this.#index - 1) } }, icon("chevronRight", 22), h("span", { text: "السابق" })),
      already
        ? h("button", { class: "btn btn--ghost btn--lg", on: { click: () => this.#edit() }, disabled: !store.writable }, icon("edit", 20), h("span", { text: "تعديل" }))
        : null,
      this.#saveBtn = h("button", { class: "btn btn--amber btn--lg round__save", on: { click: () => (already ? this.#next() : this.#save()) } },
        h("span", { text: already ? "التالي" : "حفظ والتالي" }), icon("chevronLeft", 22)));

    if (!store.writable) this.#warn.append(h("p", { class: "text-danger", text: "انتهى الاشتراك، ولا يمكن إضافة قراءات جديدة." }));

    mount(this.#el, top, h("div", { class: "round__layout" }, card, h("div", { class: "round__pad" }, already ? this.#readView(c) : this.#pad.element, nav)));
    this.#pad.set("");
  }

  #readView(c) {
    return h("div", { class: "round__done" },
      icon("check", 40),
      h("p", {}, "قراءة الدورة الحالية: ", h("strong", { text: Fmt.num(c.current_value) })),
      h("p", {}, "الفاتورة: ", h("strong", { text: Fmt.money(c.current_invoice) })),
      c.current_locked && h("p", { class: "muted", text: "أُرسلت الرسالة إلى المشترك، وأصبح التعديل متاحاً للمدير فقط." }));
  }

  #update() {
    const c = this.#c;
    if (!c || c.read_this_cycle) {
      if (this.#display) mount(this.#display, h("span", { class: "round__value is-empty", text: c ? Fmt.num(c.current_value) : "" }));
      return;
    }
    const raw = this.#pad.value;
    mount(this.#display, h("span", { class: `round__value ${raw ? "" : "is-empty"}`, text: raw || "—" }));
    mount(this.#bill);
    mount(this.#warn);
    if (!raw || raw === ".") return;
    const value = Number(raw);
    const s = this.#app.store.state.settings;
    const prev = Number(c.prev_value);
    const lower = value < prev;
    const b = Billing.preview({
      value, previous: prev, meterChange: this.#meterChange, price: Billing.priceFor(c, s),
      ...Billing.minArgs(s),
    });
    if (!lower || this.#meterChange) {
      // الحساب قدّامه: الحالية − السابقة = الاستهلاك، × سعر الكيلو = المبلغ
      // ⁦…⁩ = عزل من اليسار لليمين عشان المعادلة ما تنقلب بالعربي
      const eq = this.#meterChange ? `\u2066${Fmt.num(b.consumption)}\u2069 كيلو (عداد جديد)` : `\u2066${Fmt.num(value)} − ${Fmt.num(prev)} = ${Fmt.num(b.consumption)}\u2069 كيلو`;
      mount(this.#bill,
        h("div", { class: "bill-line" }, h("span", { text: "الاستهلاك" }), h("strong", { text: eq })),
        h("div", { class: "bill-line" }, h("span", { text: `سعر الكيلو ${Fmt.num(Billing.priceFor(c, s))} ₪` }), h("span", { text: Fmt.money(b.actual) })),
        b.minApplied && h("div", { class: "bill-line bill-line--min" },
          h("span", { text: `استهلاك ${Fmt.num(s.min_kwh)} كيلو أو أقل: يُطبَّق الحد الأدنى` }), h("span", { text: Fmt.money(b.min) })),
        h("div", { class: "bill-line bill-line--total" }, h("span", { text: "المبلغ المستحق" }), h("strong", { text: Fmt.money(b.final) })));
    }
    if (lower) {
      const t = toggle("meter_change", this.#meterChange, "استبدال عداد / تصحيح");
      t.querySelector("input").addEventListener("change", (e) => { this.#meterChange = e.target.checked; this.#update(); });
      this.#warn.append(h("div", { class: "alert alert--danger" },
        h("p", { text: `القراءة أقل من السابقة (${Fmt.num(prev)}). لا تُقبل إلا في حال استبدال العداد أو التصحيح.` }), t));
      if (this.#meterChange) {
        const reason = h("textarea", { class: "input", value: this.#reason, attrs: { rows: 2, placeholder: "السبب (مطلوب)" } });
        reason.addEventListener("input", () => { this.#reason = reason.value; });
        this.#warn.append(reason);
      }
    }
    const odd = !lower && this.#oddConsumption(c, b.consumption);
    if (odd) this.#warn.append(h("div", { class: "alert alert--warn alert--icon" }, icon("alert", 18), h("span", { text: odd })));
  }

  /** استهلاك غريب: أكثر من X أضعاف المعدّل، أو رقم كبير جداً لزبون بدون سجل */
  #oddConsumption(c, consumption) {
    const s = this.#app.store.state.settings;
    const avg = Number(c.avg_consumption);
    if (avg > 0 && consumption > avg * Number(s.abnormal_factor ?? 3)) {
      return `استهلاك غير معتاد: ${Fmt.num(consumption)} كيلو، أي أكثر من ${Fmt.num(s.abnormal_factor)} أضعاف المتوسط (${Fmt.num(Math.round(avg * 10) / 10)}). يُرجى التحقق من القراءة.`;
    }
    if (!(avg > 0) && consumption > HUGE_KWH) {
      return `استهلاك مرتفع جداً: ${Fmt.num(consumption)} كيلو. يُرجى التحقق من إدخال الرقم الظاهر على العداد، ومن صحة القراءة السابقة.`;
    }
    return null;
  }

  async #save() {
    const { store, outbox } = this.#app;
    const c = this.#c;
    if (!c || c.read_this_cycle || !store.writable) return;
    const raw = this.#pad.value;
    if (!raw || raw === ".") { Toast.error("يُرجى إدخال القراءة"); return; }
    const value = Number(raw);
    const prev = Number(c.prev_value);
    if (value < prev && !this.#meterChange) { Toast.error("القراءة أقل من القراءة السابقة"); return; }
    if (this.#meterChange && !this.#reason.trim()) { Toast.error("يُرجى إدخال سبب الاستبدال / التصحيح"); return; }
    const s = store.state.settings;
    const b = Billing.preview({ value, previous: prev, meterChange: this.#meterChange, price: Billing.priceFor(c, s), ...Billing.minArgs(s) });
    const odd = !this.#meterChange && this.#oddConsumption(c, b.consumption);
    if (odd) {
      const ok = await Modal.confirm({ title: "تأكيد القراءة", text: `${odd} القراءة الحالية: ${Fmt.num(value)}، والمبلغ المستحق ${Fmt.money(b.final)}.`, confirmText: "تأكيد وحفظ" });
      if (!ok) return;
    }
    const id = uuid();
    await outbox.add({
      id, kind: "reading", fn: "submit_reading", customer_id: c.id, label: `قراءة ${c.name}`,
      args: { p_client_uuid: id, p_customer: c.id, p_cycle: store.state.cycle.id, p_value: value, p_meter_change: this.#meterChange, p_reason: this.#reason.trim() || null },
    });
    store.patchCustomer(c.id, { read_this_cycle: true, current_value: value, current_invoice: b.final, last_value: value, balance: Number(c.balance) + b.final });
    navigator.vibrate?.(20);
    Toast.show(`تم الحفظ · ${c.name}: ${Fmt.num(value)} · ${Fmt.money(b.final)}`, { type: "ok", timeout: 1800 });
    this.#next();
  }

  #next() {
    const { store } = this.#app;
    // التالي اللي لسا ما انقرا (بالترتيب)، وإذا خلصوا الكل: التالي مباشرة
    const n = this.#order.length;
    for (let k = 1; k <= n; k++) {
      const i = (this.#index + k) % n;
      if (!this.#onlyUnread || !store.customer(this.#order[i].id)?.read_this_cycle) { this.#go(i); return; }
    }
    Toast.show("اكتملت جميع قراءات الدورة الحالية", { type: "ok" });
    this.#render();
  }

  #go(i) {
    if (i < 0 || i >= this.#order.length) return;
    this.#index = i;
    history.replaceState(null, "", `#/round/${this.#order[i].id}`);
    this.#render();
  }

  async #edit() {
    const { api, store } = this.#app;
    const c = this.#c;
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
    const search = h("input", { class: "input", attrs: { type: "search", placeholder: "الاسم أو رقم الهوية أو العداد" } });
    const onlyUnread = toggle("only", this.#onlyUnread, "الانتقال بزر «التالي» إلى غير المقروءين فقط");
    let modal;
    const draw = () => {
      const rows = smartFilter(this.#order.map((x) => store.customer(x.id) ?? x), search.value);
      mount(list, rows.slice(0, 200).map((c) => h("li", {},
        h("button", { class: "pick-list__btn", on: { click: () => { modal.close(); this.#go(this.#order.findIndex((o) => o.id === c.id)); } } },
          h("span", { class: "muted", text: c.account_no ? `#${c.account_no}` : "مؤقت" }), h("strong", { text: c.name }),
          h("span", { class: c.read_this_cycle ? "text-ok" : "muted", text: c.read_this_cycle ? Fmt.num(c.current_value) : "لم تتم" }, c.read_this_cycle && icon("check", 16))))));
    };
    search.addEventListener("input", draw);
    onlyUnread.querySelector("input").addEventListener("change", (e) => { this.#onlyUnread = e.target.checked; });
    draw();
    modal = new Modal({ title: "المشتركون في الجولة", body: h("div", { class: "stack" }, search, onlyUnread, list) });
    modal.open();
  }

  destroy() {
    this.#pad.destroy();
    this.#app.store.removeEventListener("change", this.#onStore);
  }
}
