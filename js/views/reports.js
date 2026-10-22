// التقارير: أسبوعي / فترة مخصّصة / كامل، بصيغة Excel أو PDF، ونسخة احتياطية
import { h, icon } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Toast, field, input, busy, sectionTitle } from "../ui/components.js";
import { Exporter } from "../core/exporter.js";

export class ReportsView {
  #app;
  #el;

  constructor(app) {
    this.#app = app;
    const today = new Date();
    const weekAgo = new Date(today.getTime() - 7 * 86400000);
    const from = input({ name: "from", type: "date", value: Fmt.isoDate(weekAgo) });
    const to = input({ name: "to", type: "date", value: Fmt.isoDate(today) });
    let preset = "week";
    const range = () => {
      const end = new Date(to.value + "T00:00:00"); end.setDate(end.getDate() + 1);
      if (preset === "week") return { from: new Date(Date.now() - 7 * 86400000), to: new Date(Date.now() + 60000), label: "أسبوعي" };
      if (preset === "all") return { from: new Date("2000-01-01"), to: new Date(Date.now() + 60000), label: "كامل" };
      return { from: new Date(from.value + "T00:00:00"), to: end, label: "فترة" };
    };
    const custom = h("div", { class: "form-grid", hidden: true }, field("من", from), field("إلى", to));
    const presets = h("div", { class: "segmented" }, [["week", "آخر أسبوع"], ["custom", "فترة مخصّصة"], ["all", "كامل"]].map(([id, label]) =>
      h("button", { type: "button", class: `segmented__btn ${id === preset ? "is-active" : ""}`, text: label, on: { click: (e) => {
        preset = id;
        presets.querySelectorAll("button").forEach((b) => b.classList.toggle("is-active", b === e.currentTarget));
        custom.hidden = id !== "custom";
      } } })));

    const run = (fn) => (e) => busy(e.currentTarget, async () => {
      const r = range();
      try { await fn(r); } catch (err) { Toast.error(err.network ? "تتطلب التقارير اتصالاً بالإنترنت" : err.message); }
    });

    this.#el = h("div", { class: "page" },
      h("section", { class: "card" }, sectionTitle("تقرير الفواتير والدفعات والديون"),
        h("div", { class: "stack" }, presets, custom,
          h("div", { class: "row-actions" },
            h("button", { class: "btn btn--primary", on: { click: run((r) => Exporter.periodExcel(app, r.from, r.to, r.label)) } }, icon("download", 18), h("span", { text: "Excel" })),
            h("button", { class: "btn btn--ghost", on: { click: run((r) => Exporter.periodPdf(app, r.from, r.to, r.label)) } }, icon("file", 18), h("span", { text: "PDF" }))))),
      h("section", { class: "card" }, sectionTitle("المشتركون والمستحقات الحالية"),
        h("p", { class: "muted small", text: "قائمة بجميع المشتركين مع الرصيد وحالة الدفع ودرجة الالتزام." }),
        h("button", { class: "btn btn--ghost", on: { click: () => Exporter.customers(app, app.store.state.customers) } }, icon("download", 18), h("span", { text: "Excel المشتركين" }))),
      app.store.isAdmin && h("section", { class: "card" }, sectionTitle("نسخة احتياطية كاملة"),
        h("p", { class: "muted small", text: "جميع بيانات الشركة (المشتركون، القراءات، الدفتر، الدفعات، الرسائل، الأسعار) في ملف Excel واحد. يُرجى حفظها في مكان آمن." }),
        h("button", { class: "btn btn--ghost", on: { click: run(() => Exporter.backup(app)) } }, icon("shield", 18), h("span", { text: "تنزيل نسخة احتياطية" }))));
  }

  get element() { return this.#el; }
}
