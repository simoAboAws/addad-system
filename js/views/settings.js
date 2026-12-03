// الإعدادات: الأسعار، الحد الأدنى، رسوم الاشتراك، أرقام التحويل، قوالب الرسائل، يوم القراءة، الميزات
import { h, mount, icon } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Sms } from "../core/billing.js";
import { Toast, Modal, field, input, toggle, select, formData, busy, sectionTitle } from "../ui/components.js";
import { Logo } from "../core/logo.js";
import { openImport } from "./importer.js";
import { Exporter } from "../core/exporter.js";

export class SettingsView {
  #app;
  #el;

  constructor(app) {
    this.#app = app;
    this.#el = h("div", { class: "page settings" });
    this.#render();
  }

  get element() { return this.#el; }

  #logoCard() {
    const { store } = this.#app;
    const c = store.state.company;
    return h("section", { class: "card" }, sectionTitle("شعار الشركة"),
      logoEditor(this.#app, c.id, c.logo, (logo) => store.setState({ company: { ...store.state.company, logo } })));
  }

  // ---------- فئات الأسعار الاستثنائية الإضافية ----------
  #tiersCard() {
    const box = h("section", { class: "card" });
    const draw = () => {
      const s = this.#app.store.state.settings ?? {};
      const tiers = s.price_tiers ?? [];
      const writable = this.#app.store.writable;
      mount(box,
        sectionTitle("فئات الأسعار الاستثنائية", writable && h("button", { class: "btn btn--primary btn--sm", type: "button", on: { click: () => this.#editTier(null, draw) } }, icon("plus", 16), h("span", { text: "إضافة فئة" }))),
        h("p", { class: "muted small", text: `فئات إضافية بسعر كيلو خاص لكل منها، إلى جانب «استثنائي» (${Fmt.num(s.price_special)} ₪) والسعر العام (${Fmt.num(s.price_general)} ₪). تُحدَّد فئة كل مشترك من نافذة بياناته.` }),
        !tiers.length ? h("p", { class: "muted center-pad", text: "لا توجد فئات إضافية بعد." }) :
          h("ul", { class: "tier-list" }, tiers.map((t) => h("li", { class: "tier-row" },
            h("div", { class: "tier-row__info" }, h("strong", { text: t.name }), h("span", { class: "muted small", text: `${t.customers ?? 0} مشترك` })),
            h("strong", { class: "tier-row__price", text: `${Fmt.num(t.price)} ₪ للكيلو` }),
            writable && h("div", { class: "row-actions" },
              h("button", { class: "icon-btn icon-btn--sm", type: "button", attrs: { "aria-label": `تعديل ${t.name}`, title: "تعديل" }, on: { click: () => this.#editTier(t, draw) } }, icon("edit", 16)),
              h("button", { class: "icon-btn icon-btn--sm", type: "button", attrs: { "aria-label": `حذف ${t.name}`, title: "حذف" }, on: { click: () => this.#deleteTier(t, draw) } }, icon("trash", 16)))))));
    };
    draw();
    return box;
  }

  async #setTiers(list) {
    const { store } = this.#app;
    await store.setState({ settings: { ...store.state.settings, price_tiers: list } });
  }

  #editTier(t, redraw) {
    const name = input({ name: "name", value: t?.name ?? "", placeholder: "مثال: مساجد" });
    const price = input({ name: "price", value: t ? Fmt.plain(t.price) : "", inputmode: "decimal", dir: "ltr", placeholder: "0.8" });
    const err = h("p", { class: "field__error" });
    let m;
    const save = h("button", { class: "btn btn--primary", type: "button", text: t ? "حفظ التعديل" : "إضافة الفئة" });
    save.addEventListener("click", () => busy(save, async () => {
      const pr = Number(Fmt.digits(price.value));
      if (!name.value.trim()) { err.textContent = "اسم الفئة مطلوب"; return; }
      if (price.value.trim() === "" || !Number.isFinite(pr) || pr < 0) { err.textContent = "يُرجى إدخال سعر كيلو صحيح"; return; }
      try {
        const r = await this.#app.api.rpc("save_price_tier", { p: { id: t?.id ?? null, name: name.value.trim(), price: pr } });
        await this.#setTiers(r.price_tiers);
        m.close(true);
        redraw();
        Toast.ok(t ? "تم حفظ الفئة. يسري السعر الجديد على القراءات الجديدة فقط." : "تمت إضافة الفئة");
      } catch (e) { err.textContent = e.network ? "يتطلب الحفظ اتصالاً بالإنترنت" : e.message; }
    }));
    m = new Modal({ title: t ? `تعديل فئة «${t.name}»` : "فئة سعر جديدة", size: "sm",
      body: h("div", { class: "stack" }, field("اسم الفئة", name), field("سعر الكيلو (₪)", price), err),
      footer: [h("button", { class: "btn btn--ghost", type: "button", text: "إلغاء", on: { click: () => m.close() } }), save] });
    m.open();
  }

  async #deleteTier(t, redraw) {
    const n = t.customers ?? 0;
    const ok = await Modal.confirm({ title: `حذف فئة «${t.name}»`, danger: true, confirmText: "حذف الفئة",
      text: n ? `يوجد ${n} مشترك في هذه الفئة، وسيعودون إلى السعر العام في القراءات القادمة.` : "ستُحذف الفئة نهائياً." });
    if (!ok) return;
    try {
      const r = await this.#app.api.rpc("delete_price_tier", { p_id: t.id });
      await this.#setTiers(r.price_tiers);
      if (n) await this.#app.store.refresh().catch(() => {});
      redraw();
      Toast.ok("تم حذف الفئة");
    } catch (e) { Toast.error(e.network ? "يتطلب الحذف اتصالاً بالإنترنت" : e.message); }
  }

  // ---------- رقم الدورة الحالية ----------
  #cycleNumber() {
    const { store } = this.#app;
    const cy = store.state.cycle;
    const current = cy?.number ?? store.state.settings?.cycle_base ?? 0;
    const val = input({ name: "cycle_number", value: String(current), inputmode: "numeric", dir: "ltr" });
    const btn = h("button", { class: "btn btn--ghost", type: "button", disabled: !store.writable, text: "تحديث رقم الدورة" });
    btn.addEventListener("click", () => busy(btn, async () => {
      const n = Number(Fmt.digits(val.value));
      if (!Number.isInteger(n) || n < 0) { Toast.error("يُرجى إدخال رقم دورة صحيح"); return; }
      const ok = await Modal.confirm({ title: "تحديث رقم الدورة الحالية", confirmText: "تحديث",
        text: cy ? `سيتغيّر رقم الدورة الحالية من ${cy.number} إلى ${n}، والدورة التالية ستكون ${n + 1}.` : `أول دورة تُبدأ في التطبيق ستحمل الرقم ${n + 1}.` });
      if (!ok) return;
      try {
        await this.#app.api.rpc("set_cycle_number", { p_number: n });
        await store.refresh();
        Toast.ok(cy ? `أصبح رقم الدورة الحالية ${n}` : `ستبدأ الدورات من الرقم ${n + 1}`);
        this.#render();
      } catch (e) { Toast.error(e.network ? "يتطلب التحديث اتصالاً بالإنترنت" : e.message); }
    }));
    return h("div", { class: "cycle-number" },
      field("رقم الدورة الحالية", val, { hint: cy
        ? `الدورة الحالية رقم ${cy.number}. يجب أن يكون الرقم الجديد أكبر من أرقام الدورات السابقة.`
        : "لا توجد دورات بعد. مثال: إذا كانت آخر دورة قبل التطبيق رقم 5، اكتب 5 لتبدأ أول دورة بالرقم 6." }),
      h("div", { class: "row-actions" }, btn));
  }

  /** منطقة الخطر: إعادة ضبط بيانات الشركة (الحركات بس) */
  #resetCard() {
    return h("section", { class: "card danger-zone" }, sectionTitle("إعادة ضبط بيانات الشركة"),
      h("p", { class: "muted small", text: "حذف جميع الحركات (الدورات والقراءات والدفعات والدفتر والرسائل والمصاريف ومطابقات الصندوق)، مع الإبقاء على المشتركين والأسعار والإعدادات والموظفين. تصبح آخر قراءة لكل مشترك قراءته الأولى، وتُصفَّر الأرصدة." }),
      h("div", { class: "row-actions", style: { marginTop: "12px" } },
        h("button", { class: "btn btn--danger-ghost", type: "button", disabled: !this.#app.store.writable, on: { click: () => this.#reset() } },
          icon("refresh", 18), h("span", { text: "إعادة ضبط البيانات" }))));
  }

  async #reset() {
    const { api, store, outbox } = this.#app;
    if (outbox.items.length) { Toast.error("توجد عمليات بانتظار المزامنة على هذا الجهاز. يُرجى إتمام المزامنة أولاً."); return; }
    let preview;
    try { preview = await api.rpc("reset_preview"); } catch (e) { Toast.error(e.network ? "تتطلب إعادة الضبط اتصالاً بالإنترنت" : e.message); return; }
    const name = store.state.company?.name ?? "";
    let m;
    const nameIn = h("input", { class: "input", attrs: { type: "text", autocomplete: "off", "aria-label": "اسم الشركة للتأكيد" } });
    const backup = h("input", { attrs: { type: "checkbox" }, name: "backup", checked: true });
    const opening = h("input", { attrs: { type: "checkbox" }, name: "opening", checked: true });
    const err = h("p", { class: "field__error" });
    const go = h("button", { class: "btn btn--danger", type: "button", disabled: true }, icon("refresh", 18), h("span", { text: "إعادة الضبط" }));
    nameIn.addEventListener("input", () => { go.disabled = nameIn.value.trim() !== name.trim(); err.textContent = ""; });
    go.addEventListener("click", () => busy(go, async () => {
      try {
        if (backup.checked) await Exporter.backup(this.#app);
        const r = await api.rpc("reset_company_data", { p_confirm_name: nameIn.value.trim(), p_opening: opening.checked });
        await store.refresh();
        this.#app.custHistory?.prefetch({ force: true });
        m.close(true);
        if (r.opening_round) {
          Toast.ok("تمت إعادة ضبط البيانات، وبدأت الجولة الافتتاحية.");
          location.hash = "#/round";
        } else {
          Toast.ok(`تمت إعادة ضبط البيانات. الدورة القادمة رقم ${r.next_cycle}.`);
          this.#render();
        }
      } catch (e) { err.textContent = e.network ? "تتطلب إعادة الضبط اتصالاً بالإنترنت" : e.message; }
    }));
    const stat = (n, label) => h("div", { class: "msg-stat" }, h("strong", { text: Fmt.num(n) }), h("span", { text: label }));
    m = new Modal({
      title: "إعادة ضبط بيانات الشركة", size: "sm",
      body: h("div", { class: "stack" },
        h("div", { class: "alert alert--danger alert--icon" }, icon("alert", 18),
          h("span", { text: "سيُحذف ما يلي نهائياً: الدورات والقراءات والدفعات وقيود الدفتر والرسائل والإشعارات والمصاريف ومطابقات الصندوق وسجل الفصل. لا يمكن التراجع عن ذلك." })),
        h("div", { class: "msg-stats" }, stat(preview.cycles, "دورة"), stat(preview.readings, "قراءة"), stat(preview.payments, "دفعة"), stat(preview.messages, "رسالة")),
        h("p", { class: "muted small", text: `يبقى ${Fmt.num(preview.customers)} مشترك مع بياناتهم، وتصبح آخر قراءة لكل منهم قراءته الأولى، ويُصفَّر رصيد الجميع (إجمالي المستحقات الحالية ${Fmt.money(preview.debt)}). تبقى الأسعار والفئات والإعدادات وحسابات الموظفين، ويستمر ترقيم الدورات من آخر رقم.` }),
        h("label", { class: "toggle" }, backup, h("span", { class: "toggle__track" }, h("span", { class: "toggle__thumb" })),
          h("span", { class: "toggle__label", text: "تنزيل نسخة احتياطية Excel بكل البيانات قبل إعادة الضبط" })),
        h("label", { class: "toggle" }, opening, h("span", { class: "toggle__track" }, h("span", { class: "toggle__thumb" })),
          h("span", { class: "toggle__label", text: "بدء جولة قراءات افتتاحية: تسجيل الرقم الحقيقي على كل عداد قراءةَ بداية دون فاتورة" })),
        h("label", { class: "field" }, h("span", { class: "field__label" }, "للتأكيد، اكتب اسم الشركة: ", h("strong", { text: name })), nameIn),
        err),
      footer: [h("button", { class: "btn btn--ghost", type: "button", text: "إلغاء", on: { click: () => m.close(false) } }), go],
    });
    m.open();
  }

  /** تفعيل / إيقاف الحد الأدنى (بيتحفظ فوراً). عند الإيقاف: عرض إلغائه عن قراءات الدورة الحالية */
  #minToggle(onChange) {
    const { store, api } = this.#app;
    const on = store.state.settings?.min_enabled !== false;
    const t = toggle("min_enabled", on, "تطبيق الحد الأدنى");
    const cb = t.querySelector("input");
    cb.disabled = !store.writable;
    const review = h("button", { class: "btn btn--ghost btn--sm", type: "button", hidden: on, on: { click: () => this.#waiveMin() } },
      h("span", { text: "إلغاء الحد الأدنى عن قراءات الدورة الحالية" }));
    const note = h("p", { class: `muted small ${on ? "" : "text-warn"}`, text: on ? "عند الإيقاف تُحتسب الفواتير الجديدة بالاستهلاك الفعلي فقط." : "الحد الأدنى موقوف. أعِد تفعيله عند عودة الوضع الطبيعي." });
    cb.addEventListener("change", async () => {
      const want = cb.checked;
      const ok = await Modal.confirm(want
        ? { title: "تفعيل الحد الأدنى", text: "يُطبَّق الحد الأدنى على القراءات الجديدة من الآن، ولا تتغيّر القراءات التي أُلغي عنها.", confirmText: "تفعيل" }
        : { title: "إيقاف الحد الأدنى", text: "تُحتسب القراءات الجديدة بالاستهلاك الفعلي فقط، ومن لم يستهلك شيئاً لا يدفع. يبقى الإيقاف حتى تُعيد تفعيله.", confirmText: "إيقاف", danger: true });
      if (!ok) { cb.checked = !want; return; }
      try {
        const r = await api.rpc("update_settings", { p: { min_enabled: want } });
        await store.setState({ settings: { ...r.settings, price_tiers: store.state.settings?.price_tiers ?? [] } });
        Toast.ok(want ? "تم تفعيل الحد الأدنى" : "تم إيقاف الحد الأدنى");
        review.hidden = want;
        note.textContent = want ? "عند الإيقاف تُحتسب الفواتير الجديدة بالاستهلاك الفعلي فقط." : "الحد الأدنى موقوف. أعِد تفعيله عند عودة الوضع الطبيعي.";
        note.classList.toggle("text-warn", !want);
        onChange?.();
        if (!want) await this.#waiveMin({ quiet: true });
      } catch (e) {
        cb.checked = !want;
        Toast.error(e.network ? "يتطلب الحفظ اتصالاً بالإنترنت" : e.message);
      }
    });
    return h("div", { class: "min-toggle" }, t, note, review);
  }

  /** معاينة القراءات اللي انطبق عليها الحد الأدنى بالدورة الحالية، وإلغاؤه عنها بعد التأكيد */
  async #waiveMin({ quiet = false } = {}) {
    const { store, api } = this.#app;
    let pv;
    try { pv = await api.rpc("min_waive_preview"); } catch (e) { Toast.error(e.network ? "تتطلب المراجعة اتصالاً بالإنترنت" : e.message); return; }
    if (!Number(pv.count)) { if (!quiet) Toast.show("لا توجد قراءات في الدورة الحالية طُبّق عليها الحد الأدنى", { type: "ok" }); return; }
    const ok = await Modal.confirm({
      title: `قراءات الدورة ${pv.cycle}`, confirmText: "إلغاء الحد الأدنى عنها", cancelText: "إبقاؤها كما هي",
      text: `يوجد ${Fmt.num(pv.count)} قراءة في الدورة ${pv.cycle} طُبّق عليها الحد الأدنى. عند الإلغاء تُحتسب كل منها بالاستهلاك الفعلي × سعر الكيلو، ويُخصم الفرق من رصيد المشترك بقيد «تسوية إلغاء الحد الأدنى» (المجموع ${Fmt.money(pv.total)}). لا تُعاد الرسائل المرسلة.`,
    });
    if (!ok) return;
    try {
      const r = await api.rpc("waive_min_current_cycle");
      await store.refresh();
      Toast.ok(`تم إلغاء الحد الأدنى عن ${Fmt.num(r.count)} قراءة، وخُصم ${Fmt.money(r.total)} من الأرصدة`);
    } catch (e) { Toast.error(e.network ? "يتطلب الإلغاء اتصالاً بالإنترنت" : e.message); }
  }

  #render() {
    const s = this.#app.store.state.settings;
    if (!s) { mount(this.#el, h("p", { text: "لم يتم تحميل الإعدادات" })); return; }
    const num = (name, value, hint = null) => field(LABELS[name], input({ name, value: Fmt.plain(value), inputmode: "decimal", dir: "ltr" }), { hint });

    const prices = h("form", { class: "form-grid" },
      num("price_general", s.price_general),
      num("price_special", s.price_special, "للمشتركين المصنّفين «استثنائي»"),
      num("min_kwh", s.min_kwh ?? 0.7, "مثال: 0.7 كيلو = 700 واط"),
      num("min_amount", s.min_amount ?? 25, "يدفعه المشترك إذا كان استهلاكه ضمن الحد الأدنى أو أقل"),
      num("new_sub_fee", s.new_sub_fee, "تُستوفى مرة واحدة عند إضافة مشترك"));
    const minLine = h("p", { class: "callout" });
    const updMin = () => {
      const d = formData(prices);
      const k = Number(Fmt.digits(d.min_kwh)), m = Number(Fmt.digits(d.min_amount)), pr = Number(Fmt.digits(d.price_general));
      const ex = Math.round((k + 1) * pr * 100) / 100;
      if (this.#app.store.state.settings?.min_enabled === false) {
        minLine.textContent = `الحد الأدنى موقوف حالياً: يدفع كل مشترك استهلاكه الفعلي × ${Fmt.num(pr)} ₪، ومن لم يستهلك شيئاً لا يدفع.`;
        return;
      }
      minLine.textContent = `استهلاك ${Fmt.num(k)} كيلو أو أقل: مبلغ ثابت ${Fmt.money(Math.ceil(m - 0.5))}. ما زاد على ذلك: الاستهلاك × ${Fmt.num(pr)} ₪ (مثال: ${Fmt.num(k + 1)} كيلو = ${Fmt.money(ex)}، وبعد التقريب ${Fmt.money(Math.ceil(ex - 0.5))}). قاعدة التقريب: 0.50 فأقل يُحذف، و0.51 فأكثر يُقرَّب إلى شيكل كامل.`;
    };
    prices.addEventListener("input", updMin);
    updMin();

    const transfer = h("form", { class: "form-grid" },
      field("رقم التحويل", input({ name: "transfer_number", value: s.transfer_number, inputmode: "tel", dir: "ltr" }), { hint: "يظهر في الرسالة مكان {رقم_التحويل}" }),
      field("وسائل الدفع", input({ name: "transfer_label", value: s.transfer_label }), { hint: "مثال: جوال باي/بال باي" }));

    const tpl = (name, label, vars) => {
      const ta = h("textarea", { class: "input input--mono", name, value: s[name], attrs: { rows: 4 } });
      const info = h("div", { class: "sms-counter" });
      const prev = h("pre", { class: "sms-preview" });
      const upd = () => {
        const sample = Sms.render(ta.value, SAMPLE(transfer.querySelector('[name="transfer_number"]').value));
        const i = Sms.info(sample);
        mount(info, h("strong", { class: i.parts > 2 ? "text-danger" : "", text: `${i.parts} رسالة` }), h("span", { class: "muted", text: ` · ${i.len} حرف (بالعربية: 70 حرفاً للرسالة الواحدة، و67 لكل جزء)` }));
        prev.textContent = sample;
      };
      ta.addEventListener("input", upd);
      upd();
      return h("div", { class: "stack" }, field(label, ta), h("div", { class: "var-chips" }, vars.map((v) => h("button", {
        type: "button", class: "chip chip--sm", text: `{${v}}`,
        on: { click: () => { const p = ta.selectionStart ?? ta.value.length; ta.value = ta.value.slice(0, p) + `{${v}}` + ta.value.slice(p); ta.dispatchEvent(new Event("input")); ta.focus(); } },
      }))), info, h("span", { class: "muted small", text: "معاينة:" }), prev);
    };
    const templates = h("form", { class: "stack" },
      tpl("sms_template", "قالب رسالة القراءة", Sms.VARS),
      h("p", { class: "muted small", text: "يُحذف السطر الذي يتضمن {الدين_السابق} تلقائياً في حال عدم وجود دين سابق." }),
      tpl("reminder_template", "قالب التذكير", ["المجموع", "رقم_التحويل", "الاسم", "رقم_الحساب"]),
      tpl("receipt_template", "قالب إيصال الدفع", ["المبلغ", "المتبقي", "الاسم"]),
      toggle("receipt_sms", s.receipt_sms, "إرسال إيصال SMS تلقائياً مع كل دفعة"));

    const cycle = h("form", { class: "form-grid" },
      field("يوم القراءة", select("reading_weekday", Fmt.DAYS.map((d, i) => [i, d]), s.reading_weekday)),
      field("مهلة السداد (ساعات)", input({ name: "grace_hours", value: s.grace_hours, inputmode: "numeric", dir: "ltr" }), { hint: "تبدأ من لحظة إرسال الرسالة" }),
      field("تنبيه الاستهلاك غير المعتاد (أضعاف المتوسط)", input({ name: "abnormal_factor", value: Fmt.plain(s.abnormal_factor), inputmode: "decimal", dir: "ltr" })));

    const features = h("form", { class: "stack" },
      toggle("f_loss", s.features?.loss, "كشف الفاقد (العداد الرئيسي مقابل عدادات المشتركين)"),
      toggle("f_expenses", s.features?.expenses, "المصاريف وتقرير الربح الصافي"));

    const save = h("button", { class: "btn btn--primary btn--lg", text: "حفظ الإعدادات", disabled: !this.#app.store.writable });
    save.addEventListener("click", () => busy(save, async () => {
      const d = { ...formData(prices), ...formData(transfer), ...formData(templates), ...formData(cycle), ...formData(features) };
      const n = (k) => Number(Fmt.digits(d[k]));
      for (const k of ["price_general", "price_special", "min_kwh", "min_amount", "new_sub_fee", "grace_hours", "abnormal_factor"]) {
        if (!Number.isFinite(n(k)) || n(k) < 0) { Toast.error(`قيمة غير صحيحة في حقل: ${LABELS[k] ?? k}`); return; }
      }
      const payload = {
        price_general: n("price_general"), price_special: n("price_special"), min_kwh: n("min_kwh"),
        min_amount: n("min_amount"), new_sub_fee: n("new_sub_fee"), transfer_number: Fmt.digits(d.transfer_number), transfer_label: d.transfer_label,
        sms_template: d.sms_template, reminder_template: d.reminder_template, receipt_template: d.receipt_template, receipt_sms: d.receipt_sms,
        reading_weekday: Number(d.reading_weekday), grace_hours: Math.round(n("grace_hours")), abnormal_factor: n("abnormal_factor"),
        features: { loss: d.f_loss, expenses: d.f_expenses },
      };
      try {
        const r = await this.#app.api.rpc("update_settings", { p: payload });
        const featuresChanged = JSON.stringify(r.settings.features) !== JSON.stringify(s.features);
        await this.#app.store.setState({ settings: { ...r.settings, price_tiers: this.#app.store.state.settings?.price_tiers ?? [] } });
        Toast.ok("تم حفظ الإعدادات. يسري تغيير الأسعار على القراءات الجديدة فقط.");
        // القائمة الجانبية بتتحدث لو تغيرت الميزات
        if (featuresChanged) this.#app.remountShell();
      } catch (e) { Toast.error(e.message); }
    }));

    // تنظيم 3/12: الأقسام الأكثر استخداماً أولاً، وشريط تنقّل سريع بينها
    const importCard = h("section", { class: "card" }, sectionTitle("استيراد المشتركين من Excel"),
      h("p", { class: "muted small", text: "إضافة المشتركين دفعة واحدة من ملف Excel، مع معاينة كاملة قبل الحفظ. القراءة الحالية تصبح القراءة الأولى، والمبلغ المستحق يُسجَّل رصيداً افتتاحياً دون رسوم اشتراك." }),
      h("div", { class: "row-actions", style: { marginTop: "12px" } },
        h("button", { class: "btn btn--primary", type: "button", disabled: !this.#app.store.writable, on: { click: () => openImport(this.#app) } }, h("span", { text: "استيراد من ملف Excel" }))));
    const sections = [
      ["prices", "الأسعار", h("section", { class: "card" }, sectionTitle("الأسعار"), this.#minToggle(updMin), prices, minLine,
        h("p", { class: "muted small", text: "يُحفظ أي تغيير في الأسعار ضمن السجل التاريخي، ولا تتأثر الفواتير السابقة." }))],
      ["tiers", "الفئات", this.#tiersCard()],
      ["cycle", "الدورة والتحصيل", h("section", { class: "card" }, sectionTitle("الدورة والتحصيل"), cycle, this.#cycleNumber())],
      ["sms", "الرسائل", h("section", { class: "card" }, sectionTitle("الرسائل"), templates)],
      ["transfer", "التحويل", h("section", { class: "card" }, sectionTitle("التحويل"), transfer)],
      ["features", "ميزات إضافية", h("section", { class: "card" }, sectionTitle("ميزات إضافية"), features)],
      ["logo", "الشعار", this.#logoCard()],
      ["import", "الاستيراد", importCard],
      ["reset", "إعادة الضبط", this.#resetCard()],
    ];
    for (const [id, , el] of sections) { el.id = `set-${id}`; el.classList.add("settings__sec"); }
    const nav = h("nav", { class: "settings-nav filter-chips", attrs: { "aria-label": "أقسام الإعدادات" } },
      sections.map(([id, label]) => h("button", { class: "chip chip--sm", type: "button", text: label,
        on: { click: () => this.#el.querySelector(`#set-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }) } })));
    mount(this.#el, nav, sections.map(([, , el]) => el),
      h("div", { class: "sticky-save" }, save));
  }
}

export function logoEditor(app, companyId, current, onChange) {
  const preview = h("div", { class: "logo-preview" });
  const draw = (src) => mount(preview, src ? h("img", { src, alt: "الشعار" }) : h("span", { class: "muted small", text: "لا يوجد شعار" }));
  draw(current);
  const save = async (data) => {
    await app.api.rpc("set_company_logo", { p_company: companyId, p_logo: data });
    draw(data);
    onChange?.(data);
  };
  const up = h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "رفع شعار" });
  up.addEventListener("click", () => busy(up, async () => {
    try { const d = await Logo.pick(); if (d) { await save(d); Toast.ok("تم حفظ الشعار"); } } catch (e) { Toast.error(e.message); }
  }));
  const del = h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "حذف" });
  del.addEventListener("click", () => busy(del, async () => { try { await save(null); Toast.ok("تم حذف الشعار"); } catch (e) { Toast.error(e.message); } }));
  return h("div", { class: "logo-editor" }, preview, h("div", { class: "row-actions" }, up, del),
    h("p", { class: "muted small", text: "يظهر أعلى التطبيق وفي كشوف الحساب والتقارير، ولا يظهر في الرسائل النصية." }));
}

const LABELS = {
  price_general: "سعر الكيلو العام (₪)", price_special: "سعر الكيلو الاستثنائي (₪)", min_kwh: "حد الاستهلاك الأدنى (كيلو)",
  min_amount: "مبلغ الحد الأدنى (₪)", new_sub_fee: "رسوم اشتراك جديد (₪)", grace_hours: "مهلة السداد", abnormal_factor: "الاستهلاك غير المعتاد",
};

const SAMPLE = (transfer) => ({
  "رقم_الدورة": 3, "الفاتورة": 25, "القراءة_الحالية": 1430.5, "القراءة_السابقة": 1415.5, "الدين_السابق": 10, "المجموع": 35,
  "رقم_التحويل": transfer || "0599000000", "الاسم": "محمد", "رقم_الحساب": 12, "المبلغ": 35, "المتبقي": 0,
});
