// (ميزة مخفية) المصاريف: سولار، زيت، صيانة، رواتب + الربح الصافي
import { h, icon, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Toast, Modal, field, input, select, formData, busy, emptyState, sectionTitle, spinner, errorState } from "../ui/components.js";

export const CATEGORIES = [["diesel", "سولار"], ["oil", "زيت"], ["maintenance", "صيانة"], ["salaries", "رواتب"], ["other", "أخرى"]];
const CAT = Object.fromEntries(CATEGORIES);

export class ExpensesView {
  #app;
  #el;
  #body;
  #month = Fmt.isoDate().slice(0, 7);

  constructor(app) {
    this.#app = app;
    this.#body = h("div", {}, h("div", { class: "center-pad" }, spinner()));
    const month = input({ name: "month", type: "month", value: this.#month });
    month.addEventListener("change", () => { this.#month = month.value; this.#load(); });
    this.#el = h("div", { class: "page" },
      h("section", { class: "card" },
        sectionTitle("المصاريف والربح", h("div", { class: "row-actions" }, month,
          app.store.writable && h("button", { class: "btn btn--primary btn--sm", on: { click: () => this.#add() } }, icon("plus", 16), h("span", { text: "إضافة مصروف" })))),
        this.#body));
    this.#load();
  }

  get element() { return this.#el; }

  async #load() {
    const { api, store } = this.#app;
    const cid = store.profile.company_id;
    const from = new Date(this.#month + "-01T00:00:00");
    const to = new Date(from); to.setMonth(to.getMonth() + 1);
    try {
      const [rows, payments] = await Promise.all([
        api.select("expenses", (q) => q.eq("company_id", cid).gte("spent_on", Fmt.isoDate(from)).lt("spent_on", Fmt.isoDate(to)).order("spent_on", { ascending: false })),
        api.selectAll("payments", (q) => q.eq("company_id", cid).eq("reversed", false).gte("created_at", from.toISOString()).lt("created_at", to.toISOString()), "amount"),
      ]);
      const income = payments.reduce((a, p) => a + Number(p.amount), 0);
      const spent = rows.reduce((a, r) => a + Number(r.amount), 0);
      const byCat = {};
      for (const r of rows) byCat[r.category] = (byCat[r.category] ?? 0) + Number(r.amount);
      mount(this.#body,
        h("div", { class: "stat-cards stat-cards--3" },
          this.#stat("المحصّل خلال الشهر", Fmt.money(income), "teal"),
          this.#stat("المصاريف", Fmt.money(spent), "danger"),
          this.#stat("الربح الصافي", Fmt.money(income - spent), income - spent >= 0 ? "navy" : "danger")),
        Object.keys(byCat).length > 0 && h("ul", { class: "method-list" }, Object.entries(byCat).map(([k, v]) => h("li", { class: "method-row" }, h("span", { text: CAT[k] }), h("strong", { text: Fmt.money(v) }), h("span", { class: "muted", text: Fmt.percent(v, spent) })))),
        !rows.length ? emptyState("لا توجد مصاريف مسجّلة في هذا الشهر.", "fuel", this.#app.store.writable && h("button", { class: "btn btn--primary", type: "button", on: { click: () => this.#add() } }, icon("plus", 16), h("span", { text: "إضافة مصروف" }))) :
          h("ul", { class: "ledger" }, rows.map((r) => h("li", { class: "ledger__row" },
            h("div", { class: "ledger__info" }, h("strong", { text: CAT[r.category] }), h("span", { class: "muted", text: `${r.spent_on}${r.note ? " · " + r.note : ""}` })),
            h("span", { class: "amount amount--debt", text: Fmt.money(r.amount) }),
            this.#app.store.writable && h("button", { class: "icon-btn icon-btn--sm", attrs: { "aria-label": "حذف" }, on: { click: () => this.#remove(r) } }, icon("trash", 16))))));
    } catch (e) {
      mount(this.#body, errorState(e, () => this.#load()));
    }
  }

  #stat(label, value, cls) {
    return h("div", { class: `stat-card stat-card--${cls}` }, h("span", { class: "stat-card__label", text: label }), h("strong", { class: "stat-card__value", text: value }));
  }

  async #add() {
    const form = h("form", { class: "form-grid" },
      field("البند", select("category", CATEGORIES, "diesel")),
      field("المبلغ (₪)", input({ name: "amount", inputmode: "decimal", dir: "ltr" })),
      field("التاريخ", input({ name: "spent_on", type: "date", value: Fmt.isoDate() })),
      field("ملاحظة", input({ name: "note" })));
    let m;
    const save = h("button", { class: "btn btn--primary", text: "حفظ" });
    save.addEventListener("click", () => busy(save, async () => {
      const d = formData(form);
      const amount = Number(Fmt.digits(d.amount));
      if (!(amount > 0)) { Toast.error("المبلغ غير صحيح"); return; }
      try {
        await this.#app.api.insert("expenses", { company_id: this.#app.store.profile.company_id, category: d.category, amount, spent_on: d.spent_on, note: d.note });
        m.close(); this.#load();
      } catch (e) { Toast.error(e.message); }
    }));
    m = new Modal({ title: "مصروف جديد", body: form, footer: [h("button", { class: "btn btn--ghost", text: "إلغاء", on: { click: () => m.close() } }), save] });
    m.open();
  }

  async #remove(r) {
    if (!(await Modal.confirm({ title: "حذف المصروف", text: `${CAT[r.category]} ${Fmt.money(r.amount)}`, danger: true, confirmText: "حذف" }))) return;
    try { await this.#app.api.remove("expenses", r.id); this.#load(); } catch (e) { Toast.error(e.message); }
  }
}
