// صندوق الدورة: كل اللي انقبض من يوم القراءة ليوم القراءة اللي بعده، ومطابقة الكاش المعدود
import { h, icon, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Toast, field, input, busy, emptyState, sectionTitle, spinner, badge, METHODS, errorState } from "../ui/components.js";
import { Exporter } from "../core/exporter.js";

export class CashboxView {
  #app;
  #el;
  #body;
  #cycles = [];
  #cycleId = null;

  constructor(app, params) {
    this.#app = app;
    this.#cycleId = params.query?.cycle ?? null;
    this.#body = h("div", { class: "page" }, h("div", { class: "center-pad" }, spinner()));
    this.#el = h("div", { class: "page cashbox" }, this.#body);
    this.#init();
  }

  get element() { return this.#el; }

  async #init() {
    const { api, store } = this.#app;
    try {
      const [cycles, closings] = await Promise.all([
        api.select("cycles", (q) => q.eq("company_id", store.profile.company_id).order("number", { ascending: false }).limit(26)),
        api.select("cash_closings", (q) => q.eq("company_id", store.profile.company_id), "cycle_id"),
      ]);
      this.#cycles = cycles;
      if (!cycles.length) { mount(this.#body, emptyState("لا توجد دورات بعد", "wallet")); return; }
      // الافتراضي: آخر دورة خلصت وما انطابق صندوقها، وإلا الدورة الحالية
      const closed = new Set(closings.map((c) => c.cycle_id));
      const pending = cycles.slice(1).find((c) => !closed.has(c.id));
      this.#cycleId ??= (pending ?? cycles[0]).id;
      await this.#load();
    } catch (e) {
      mount(this.#body, errorState(e, () => this.#init(), "يتطلب صندوق الدورة اتصالاً بالإنترنت"));
    }
  }

  #period(cycle) {
    const i = this.#cycles.findIndex((c) => c.id === cycle.id);
    const next = i > 0 ? this.#cycles[i - 1] : null;
    return { from: new Date(cycle.opened_at), to: next ? new Date(next.opened_at) : null, next };
  }

  async #load() {
    const { api, store } = this.#app;
    const cid = store.profile.company_id;
    const cycle = this.#cycles.find((c) => c.id === this.#cycleId) ?? this.#cycles[0];
    const { from, to, next } = this.#period(cycle);
    mount(this.#body, h("div", { class: "center-pad" }, spinner()));
    const [payments, people, closing] = await Promise.all([
      api.selectAll("payments", (q) => {
        let x = q.eq("company_id", cid).gte("created_at", from.toISOString()).order("created_at", { ascending: false });
        return to ? x.lt("created_at", to.toISOString()) : x;
      }),
      api.select("profiles", (q) => q.eq("company_id", cid), "id, full_name, username"),
      api.select("cash_closings", (q) => q.eq("cycle_id", cycle.id)).then((r) => r[0] ?? null),
    ]);
    const who = Object.fromEntries(people.map((p) => [p.id, p.full_name || p.username]));
    const cust = Object.fromEntries(store.state.customers.map((c) => [c.id, c]));
    const valid = payments.filter((p) => !p.reversed);
    const sum = (rows, m) => rows.filter((p) => !m || p.method === m).reduce((a, p) => a + Number(p.amount), 0);
    const cash = sum(valid, "cash");

    // حسب المحصّل
    const byCollector = {};
    for (const p of valid) {
      const k = p.created_by ?? "?";
      byCollector[k] ??= { cash: 0, jawwal_pay: 0, palpay: 0, n: 0 };
      byCollector[k][p.method] += Number(p.amount);
      byCollector[k].n++;
    }

    const select = h("select", { class: "input input--sm", attrs: { "aria-label": "الدورة" } },
      this.#cycles.map((c) => h("option", { value: c.id, text: `الدورة ${c.number} · ${Fmt.dayDate(c.scheduled_date)}`, selected: c.id === cycle.id })));
    select.addEventListener("change", () => { this.#cycleId = select.value; this.#load().catch((e) => Toast.error(e.message)); });

    const count = (m) => `${valid.filter((p) => p.method === m).length} دفعة`;

    mount(this.#body,
      h("section", { class: "card" },
        sectionTitle("صندوق الدورة", h("div", { class: "row-actions" }, select,
          h("button", { class: "btn btn--ghost btn--sm", on: { click: () => this.#export(cycle, payments, who, cust) } }, icon("download", 16), h("span", { text: "Excel" })))),
        h("p", { class: "muted", text: `من ${Fmt.dayDate(from)} ${Fmt.time(from)} حتى ${to ? `${Fmt.dayDate(to)} ${Fmt.time(to)} (بدء الدورة ${next.number})` : "الآن (الدورة ما زالت مفتوحة)"}` })),
      // تنظيم 3/12: لوحة واحدة (المجموع كبير، وتحته سطر لكل طريقة) بدل 4 مربعات
      h("section", { class: "card money cash-sum" },
        h("span", { class: "money__label", text: "مجموع المقبوض في الدورة" }),
        h("div", { class: "money__big" }, h("strong", { class: "money__value", text: Fmt.money(sum(valid)) }), h("span", { class: "money__of", text: `${valid.length} دفعة` })),
        h("ul", { class: "cash-methods" }, [["cash", "نقدي", "teal"], ["jawwal_pay", "جوال باي", "amber"], ["palpay", "بال باي", "navy"]].map(([m, label, tone]) =>
          h("li", { class: `cash-methods__row cash-methods__row--${tone}` }, h("span", { text: label }), h("span", { class: "muted small", text: count(m) }), h("strong", { text: Fmt.money(sum(valid, m)) }))))),
      this.#closingCard(cycle, cash, closing, !!to),
      h("section", { class: "card" }, sectionTitle("حسب المحصّل"),
        !valid.length ? emptyState("لا توجد دفعات في هذه الدورة", "wallet") :
          h("div", { class: "cash-table" },
            h("div", { class: "cash-table__head" }, ["المحصّل", "نقدي", "جوال باي", "بال باي", "المجموع"].map((t) => h("span", { text: t }))),
            Object.entries(byCollector).map(([k, v]) => h("div", { class: "cash-table__row" },
              h("strong", { text: who[k] ?? "حساب محذوف" }), h("span", { text: Fmt.money(v.cash) }), h("span", { text: Fmt.money(v.jawwal_pay) }),
              h("span", { text: Fmt.money(v.palpay) }), h("strong", { text: Fmt.money(v.cash + v.jawwal_pay + v.palpay) }))))),
      h("section", { class: "card" }, sectionTitle(`الدفعات (${payments.length})`),
        !payments.length ? emptyState("لا توجد دفعات", "wallet") :
          this.#payList(payments, cust, who)));
  }

  #payList(payments, cust, who) {
    const list = h("ul", { class: "ledger" });
    let shown = 0;
    const more = h("button", { class: "btn btn--ghost btn--block", type: "button" });
    const draw = () => {
      list.append(...payments.slice(shown, shown + 20).map((p) => h("li", { class: `ledger__row ${p.reversed ? "is-reversed" : ""}` },
            h("div", { class: "ledger__info" },
              h("strong", { text: cust[p.customer_id]?.name ?? "مشترك" }),
              h("span", { class: "muted", text: [Fmt.dateTime(p.created_at), METHODS[p.method], who[p.created_by], p.reference, p.reversed && "ملغاة"].filter(Boolean).join(" · ") })),
            h("span", { class: "amount amount--credit", text: Fmt.money(p.amount) }),
            h("span", {}), h("span", {}))));
      shown = Math.min(payments.length, shown + 20);
      more.hidden = shown >= payments.length;
      more.textContent = `عرض المزيد (${Fmt.num(payments.length - shown)})`;
    };
    more.addEventListener("click", draw);
    draw();
    return [list, more];
  }

  #closingCard(cycle, expected, closing, ended) {
    const { store, api } = this.#app;
    const actual = input({ name: "actual", inputmode: "decimal", dir: "ltr", placeholder: "المبلغ الموجود لديك" });
    const note = input({ name: "note", placeholder: "ملاحظة (اختياري)" });
    const diffLine = h("p", { class: "cash-diff" });
    const upd = () => {
      const v = Number(Fmt.digits(actual.value));
      if (actual.value === "" || !Number.isFinite(v)) { diffLine.textContent = ""; diffLine.className = "cash-diff"; return; }
      const d = Math.round((v - expected) * 100) / 100;
      diffLine.textContent = d === 0 ? "مطابق تماماً" : d > 0 ? `زيادة ${Fmt.money(d)}` : `عجز ${Fmt.money(-d)}`;
      diffLine.className = `cash-diff cash-diff--${d === 0 ? "ok" : d > 0 ? "warn" : "bad"}`;
    };
    actual.addEventListener("input", upd);
    const save = h("button", { class: "btn btn--primary", disabled: !store.writable }, icon("check", 18), h("span", { text: closing ? "تحديث المطابقة" : "مطابقة الصندوق" }));
    save.addEventListener("click", () => busy(save, async () => {
      const v = Number(Fmt.digits(actual.value));
      if (actual.value === "" || !Number.isFinite(v) || v < 0) { Toast.error("يُرجى إدخال المبلغ النقدي المعدود"); return; }
      try {
        await api.rpc("close_cashbox", { p_cycle: cycle.id, p_actual_cash: v, p_note: note.value.trim() });
        Toast.ok("تم حفظ مطابقة الصندوق");
        await this.#load();
      } catch (e) { Toast.error(e.message); }
    }));
    const d = closing ? Number(closing.difference) : null;
    return h("section", { class: "card cash-close" },
      sectionTitle("مطابقة النقد", closing && badge(d === 0 ? "مطابق" : d > 0 ? `زيادة ${Fmt.money(d)}` : `عجز ${Fmt.money(-d)}`, d === 0 ? "ok" : d > 0 ? "warn" : "danger")),
      h("div", { class: "cash-close__expected" }, h("span", { class: "muted", text: "المبلغ النقدي المتوقع" }), h("strong", { text: Fmt.money(expected) })),
      closing && h("p", { class: "muted small", text: `آخر مطابقة ${Fmt.dateTime(closing.created_at)}: المعدود ${Fmt.money(closing.actual_cash)} من أصل ${Fmt.money(closing.expected_cash)}${closing.note ? " · " + closing.note : ""}` }),
      !ended && h("p", { class: "muted small", text: "الدورة ما زالت مفتوحة. يُفضّل إجراء المطابقة يوم القراءة بعد بدء الدورة الجديدة." }),
      h("div", { class: "form-grid" }, field("النقدي المعدود (₪)", actual), field("ملاحظة", note)),
      diffLine,
      h("div", { class: "row-actions" }, save),
      h("p", { class: "muted small", text: "تُودَع دفعات جوال باي وبال باي في الحساب مباشرة، لذا تقتصر المطابقة على النقد." }));
  }

  async #export(cycle, payments, who, cust) {
    try {
      await Exporter.writeWorkbook({
        [`صندوق دورة ${cycle.number}`]: payments.map((p) => ({
          "التاريخ": Fmt.dateTime(p.created_at), "رقم الحساب": cust[p.customer_id]?.account_no ?? "", "الاسم": cust[p.customer_id]?.name ?? "",
          "المبلغ": Number(p.amount), "الطريقة": METHODS[p.method], "المحصّل": who[p.created_by] ?? "", "رقم مرجعي": p.reference, "ملغاة": p.reversed ? "نعم" : "",
        })),
      }, `صندوق-دورة-${cycle.number}.xlsx`);
    } catch (e) { Toast.error(e.message); }
  }
}
