// (ميزة مخفية) كشف الفاقد: العداد الرئيسي للمولد مقابل مجموع استهلاك الزبائن
import { h, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Toast, field, input, busy, emptyState, sectionTitle, spinner } from "../ui/components.js";

export class LossView {
  #app;
  #el;
  #body;

  constructor(app) {
    this.#app = app;
    this.#body = h("div", {}, h("div", { class: "center-pad" }, spinner()));
    this.#el = h("div", { class: "page" },
      h("section", { class: "card" }, sectionTitle("كشف الفاقد"),
        h("p", { class: "muted small", text: "سجّل قراءة العداد الرئيسي للمولد في كل دورة. يمثّل الفرق بين إنتاج المولد ومجموع استهلاك عدادات المشتركين الفاقدَ (تسرّب أو خطأ أو استجرار غير مشروع)." }),
        this.#body));
    this.#load();
  }

  get element() { return this.#el; }

  async #load() {
    const { api, store } = this.#app;
    const cid = store.profile.company_id;
    try {
      const cycles = await api.select("cycles", (q) => q.eq("company_id", cid).order("number", { ascending: false }).limit(12));
      const ids = cycles.map((c) => c.id);
      const [mains, readings] = await Promise.all([
        api.select("main_meter_readings", (q) => q.eq("company_id", cid).in("cycle_id", ids)),
        api.selectAll("readings", (q) => q.eq("company_id", cid).in("cycle_id", ids).order("id"), "cycle_id, consumption"),
      ]);
      const main = Object.fromEntries(mains.map((m) => [m.cycle_id, Number(m.value)]));
      const sum = {};
      for (const r of readings) sum[r.cycle_id] = (sum[r.cycle_id] ?? 0) + Number(r.consumption);
      const asc = [...cycles].reverse();
      const rows = asc.map((c, i) => {
        const prev = i > 0 ? main[asc[i - 1].id] : undefined;
        const gen = main[c.id] !== undefined && prev !== undefined ? main[c.id] - prev : null;
        const cust = sum[c.id] ?? 0;
        return { c, value: main[c.id], gen, cust, loss: gen !== null ? gen - cust : null };
      }).reverse();

      const cur = store.state.cycle;
      const val = input({ name: "value", inputmode: "decimal", dir: "ltr", value: cur && main[cur.id] !== undefined ? Fmt.plain(main[cur.id]) : "" });
      const save = h("button", { class: "btn btn--primary", text: "حفظ", disabled: !cur || !store.writable });
      save.addEventListener("click", () => busy(save, async () => {
        const v = Number(Fmt.digits(val.value));
        if (!Number.isFinite(v) || v < 0) { Toast.error("القراءة غير صحيحة"); return; }
        try {
          await api.client.from("main_meter_readings").upsert({ company_id: cid, cycle_id: cur.id, value: v }, { onConflict: "cycle_id" }).throwOnError();
          Toast.ok("تم الحفظ"); this.#load();
        } catch (e) { Toast.error(e.message); }
      }));

      mount(this.#body,
        cur && h("div", { class: "row-actions" }, field(`العداد الرئيسي · الدورة ${cur.number}`, val), save),
        !rows.length ? emptyState("لا توجد دورات بعد", "activity") :
          h("div", { class: "loss-table" },
            h("div", { class: "loss-table__head" }, ["الدورة", "العداد الرئيسي", "إنتاج المولد", "استهلاك المشتركين", "الفاقد"].map((t) => h("span", { text: t }))),
            rows.map((r) => {
              const pct = r.gen ? Math.round((r.loss / r.gen) * 100) : null;
              return h("div", { class: "loss-table__row" },
                h("span", { text: String(r.c.number) }), h("span", { text: Fmt.num(r.value) }), h("span", { text: Fmt.num(r.gen) }),
                h("span", { text: Fmt.num(Math.round(r.cust * 10) / 10) }),
                h("strong", { class: pct !== null && pct > 10 ? "text-danger" : "", text: r.loss === null ? "—" : `${Fmt.num(Math.round(r.loss * 10) / 10)} (${pct}%)` }));
            })));
    } catch (e) {
      mount(this.#body, h("p", { class: "muted", text: e.network ? "تتطلب هذه الصفحة اتصالاً بالإنترنت" : e.message }));
    }
  }
}
