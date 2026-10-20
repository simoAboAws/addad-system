// الإعدادات: الأسعار، الحد الأدنى، رسوم الاشتراك، أرقام التحويل، قوالب الرسائل، يوم القراءة، الميزات
import { h, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Sms } from "../core/billing.js";
import { Toast, field, input, toggle, select, formData, busy, sectionTitle } from "../ui/components.js";

export class SettingsView {
  #app;
  #el;

  constructor(app) {
    this.#app = app;
    this.#el = h("div", { class: "page settings" });
    this.#render();
  }

  get element() { return this.#el; }

  #render() {
    const s = this.#app.store.state.settings;
    if (!s) { mount(this.#el, h("p", { text: "الإعدادات غير محمّلة" })); return; }
    const num = (name, value, hint = null) => field(LABELS[name], input({ name, value: Fmt.plain(value), inputmode: "decimal", dir: "ltr" }), { hint });

    const prices = h("form", { class: "form-grid" },
      num("price_general", s.price_general),
      num("price_special", s.price_special, "للزبائن المعلّمين ⭐"),
      num("subscription_fee", s.subscription_fee, "مبلغ ثابت"),
      field(LABELS.min_ratio, input({ name: "min_ratio", value: Fmt.plain(s.min_ratio * 100), inputmode: "decimal", dir: "ltr" }), { hint: "الافتراضي 70%" }),
      num("new_sub_fee", s.new_sub_fee, "مرة وحدة عند إضافة مشترك"));
    const minLine = h("p", { class: "callout" });
    const updMin = () => {
      const d = formData(prices);
      const m = Number(d.subscription_fee) * (Number(d.min_ratio) / 100);
      minLine.textContent = `الحد الأدنى لكل دورة = ${Fmt.num(d.subscription_fee)} × ${Fmt.num(d.min_ratio)}% = ${Fmt.money(m)}، وبعد التقريب ${Fmt.money(Math.ceil(m - 0.5))}`;
    };
    prices.addEventListener("input", updMin);
    updMin();

    const transfer = h("form", { class: "form-grid" },
      field("رقم التحويل", input({ name: "transfer_number", value: s.transfer_number, inputmode: "tel", dir: "ltr" }), { hint: "بيظهر بالرسالة مكان {رقم_التحويل}" }),
      field("نص الحسابات", input({ name: "transfer_label", value: s.transfer_label }), { hint: "مثلاً: جوال باي/بال باي" }));

    const tpl = (name, label, vars) => {
      const ta = h("textarea", { class: "input input--mono", name, value: s[name], attrs: { rows: 4 } });
      const info = h("div", { class: "sms-counter" });
      const prev = h("pre", { class: "sms-preview" });
      const upd = () => {
        const sample = Sms.render(ta.value, SAMPLE(transfer.querySelector('[name="transfer_number"]').value));
        const i = Sms.info(sample);
        mount(info, h("strong", { class: i.parts > 2 ? "text-danger" : "", text: `${i.parts} رسالة` }), h("span", { class: "muted", text: ` · ${i.len} حرف (العربي: 70 لرسالة وحدة، 67 لكل جزء)` }));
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
      h("p", { class: "muted small", text: "السطر اللي فيه {الدين_السابق} بينحذف تلقائياً إذا ما في دين." }),
      tpl("reminder_template", "قالب التذكير", ["المجموع", "رقم_التحويل", "الاسم", "رقم_الحساب"]),
      tpl("receipt_template", "قالب وصل الدفع", ["المبلغ", "المتبقي", "الاسم"]),
      toggle("receipt_sms", s.receipt_sms, "إرسال وصل SMS تلقائياً مع كل دفعة"));

    const cycle = h("form", { class: "form-grid" },
      field("يوم القراءة", select("reading_weekday", Fmt.DAYS.map((d, i) => [i, d]), s.reading_weekday)),
      field("مهلة السداد (ساعات)", input({ name: "grace_hours", value: s.grace_hours, inputmode: "numeric", dir: "ltr" }), { hint: "من لحظة إرسال الرسالة" }),
      field("تنبيه الاستهلاك الغريب (أضعاف المعدّل)", input({ name: "abnormal_factor", value: Fmt.plain(s.abnormal_factor), inputmode: "decimal", dir: "ltr" })));

    const features = h("form", { class: "stack" },
      toggle("f_loss", s.features?.loss, "كشف الفاقد (العداد الرئيسي مقابل عدادات الزبائن)"),
      toggle("f_expenses", s.features?.expenses, "المصاريف وتقرير الربح الصافي"));

    const save = h("button", { class: "btn btn--primary btn--lg", text: "حفظ الإعدادات", disabled: !this.#app.store.writable });
    save.addEventListener("click", () => busy(save, async () => {
      const d = { ...formData(prices), ...formData(transfer), ...formData(templates), ...formData(cycle), ...formData(features) };
      const n = (k) => Number(Fmt.digits(d[k]));
      for (const k of ["price_general", "price_special", "subscription_fee", "min_ratio", "new_sub_fee", "grace_hours", "abnormal_factor"]) {
        if (!Number.isFinite(n(k)) || n(k) < 0) { Toast.error(`قيمة غير صحيحة: ${LABELS[k] ?? k}`); return; }
      }
      if (n("min_ratio") > 100) { Toast.error("نسبة الحد الأدنى لازم تكون بين 0 و100"); return; }
      const payload = {
        price_general: n("price_general"), price_special: n("price_special"), subscription_fee: n("subscription_fee"),
        min_ratio: n("min_ratio") / 100, new_sub_fee: n("new_sub_fee"), transfer_number: Fmt.digits(d.transfer_number), transfer_label: d.transfer_label,
        sms_template: d.sms_template, reminder_template: d.reminder_template, receipt_template: d.receipt_template, receipt_sms: d.receipt_sms,
        reading_weekday: Number(d.reading_weekday), grace_hours: Math.round(n("grace_hours")), abnormal_factor: n("abnormal_factor"),
        features: { loss: d.f_loss, expenses: d.f_expenses },
      };
      try {
        const r = await this.#app.api.rpc("update_settings", { p: payload });
        const featuresChanged = JSON.stringify(r.settings.features) !== JSON.stringify(s.features);
        await this.#app.store.setState({ settings: r.settings });
        Toast.ok("انحفظت الإعدادات. تغيير الأسعار بيأثر على القراءات الجديدة بس.");
        // القائمة الجانبية بتتحدث لو تغيرت الميزات
        if (featuresChanged) this.#app.remountShell();
      } catch (e) { Toast.error(e.message); }
    }));

    mount(this.#el,
      h("section", { class: "card" }, sectionTitle("الأسعار"), prices, minLine,
        h("p", { class: "muted small", text: "أي تغيير بالأسعار بينحفظ بالسجل التاريخي، والفواتير القديمة ما بتتأثر." })),
      h("section", { class: "card" }, sectionTitle("التحويل"), transfer),
      h("section", { class: "card" }, sectionTitle("الرسائل"), templates),
      h("section", { class: "card" }, sectionTitle("الدورة والتحصيل"), cycle),
      h("section", { class: "card" }, sectionTitle("ميزات إضافية"), features),
      h("div", { class: "sticky-save" }, save));
  }
}

const LABELS = {
  price_general: "سعر الكيلو العام (₪)", price_special: "سعر الكيلو الاستثنائي (₪)", subscription_fee: "سعر الاشتراك (₪)",
  min_ratio: "نسبة الحد الأدنى (%)", new_sub_fee: "رسوم اشتراك جديد (₪)", grace_hours: "مهلة السداد", abnormal_factor: "الاستهلاك الغريب",
};

const SAMPLE = (transfer) => ({
  "رقم_الدورة": 3, "الفاتورة": 25, "القراءة_الحالية": 1430.5, "القراءة_السابقة": 1415.5, "الدين_السابق": 10, "المجموع": 35,
  "رقم_التحويل": transfer || "0599000000", "الاسم": "محمد", "رقم_الحساب": 12, "المبلغ": 35, "المتبقي": 0,
});
