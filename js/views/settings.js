// الإعدادات: الأسعار، الحد الأدنى، رسوم الاشتراك، أرقام التحويل، قوالب الرسائل، يوم القراءة، الميزات
import { h, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Sms } from "../core/billing.js";
import { Toast, field, input, toggle, select, formData, busy, sectionTitle } from "../ui/components.js";
import { Logo } from "../core/logo.js";
import { openImport } from "./importer.js";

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
        await this.#app.store.setState({ settings: r.settings });
        Toast.ok("تم حفظ الإعدادات. يسري تغيير الأسعار على القراءات الجديدة فقط.");
        // القائمة الجانبية بتتحدث لو تغيرت الميزات
        if (featuresChanged) this.#app.remountShell();
      } catch (e) { Toast.error(e.message); }
    }));

    mount(this.#el,
      this.#logoCard(),
      h("section", { class: "card" }, sectionTitle("استيراد المشتركين من Excel"),
        h("p", { class: "muted small", text: "إضافة المشتركين دفعة واحدة من ملف Excel، مع معاينة كاملة قبل الحفظ. القراءة الحالية تصبح القراءة الأولى، والمبلغ المستحق يُسجَّل رصيداً افتتاحياً دون رسوم اشتراك." }),
        h("div", { class: "row-actions", style: { marginTop: "12px" } },
          h("button", { class: "btn btn--primary", type: "button", disabled: !this.#app.store.writable, on: { click: () => openImport(this.#app) } }, h("span", { text: "استيراد من ملف Excel" })))),
      h("section", { class: "card" }, sectionTitle("الأسعار"), prices, minLine,
        h("p", { class: "muted small", text: "يُحفظ أي تغيير في الأسعار ضمن السجل التاريخي، ولا تتأثر الفواتير السابقة." })),
      h("section", { class: "card" }, sectionTitle("التحويل"), transfer),
      h("section", { class: "card" }, sectionTitle("الرسائل"), templates),
      h("section", { class: "card" }, sectionTitle("الدورة والتحصيل"), cycle),
      h("section", { class: "card" }, sectionTitle("ميزات إضافية"), features),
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
