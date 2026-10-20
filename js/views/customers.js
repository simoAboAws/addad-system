// قسم الزبائن: شرائح فلترة ملونة، بحث ذكي، ترتيب، بطاقات (جوال) أو جدول + لوحة تفاصيل (آيباد/كمبيوتر)
import { h, icon, mount, clear, debounce } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { statusBadge, emptyState, COMPLIANCE, balanceText } from "../ui/components.js";
import { openCustomerForm, sendReminders } from "./actions.js";
import { CustomerDetail } from "./customer-detail.js";
import { Exporter } from "../core/exporter.js";

const FILTERS = [
  { id: "all", label: "الكل", test: () => true },
  { id: "paid", label: "✅ سدّد", test: (c) => c.pay_status === "paid" && c.status === "active" },
  { id: "partial", label: "🟡 جزئي", test: (c) => c.pay_status === "partial" && c.status === "active" },
  { id: "late", label: "🔴 متأخر", test: (c) => c.pay_status === "late" },
  { id: "disconnected", label: "⚫ مفصول", test: (c) => c.status === "disconnected" },
  { id: "special", label: "⭐ استثنائي", test: (c) => c.is_special },
  { id: "unread", label: "⏳ ما انقرا هالدورة", test: (c) => !c.read_this_cycle && c.status !== "archived" },
  { id: "new", label: "🆕 جديد", test: (c) => c.is_new },
  { id: "archived", label: "مؤرشف", test: (c) => c.status === "archived" },
];

const SORTS = [
  ["debt", "أكبر دين", (a, b) => b.balance - a.balance],
  ["late", "أقدم تأخير", (a, b) => (b.late_days ?? -1) - (a.late_days ?? -1) || b.balance - a.balance],
  ["name", "الاسم", (a, b) => a.name.localeCompare(b.name, "ar")],
  ["account", "رقم الحساب", (a, b) => a.account_no - b.account_no],
  ["consumption", "الاستهلاك", (a, b) => (b.avg_consumption ?? 0) - (a.avg_consumption ?? 0)],
  ["route", "ترتيب الجولة", (a, b) => a.route_order - b.route_order || a.account_no - b.account_no],
];

// حالة الفلتر بتضل محفوظة لما ترجع للقائمة
const ui = { filter: "all", query: "", sort: "account" };

/** بحث ذكي: اسم / رقم حساب / جوال / عداد + أوامر: دين>100، دين<50، متأخر، مفصول، استثنائي، جديد */
export function smartFilter(customers, rawQuery) {
  const q = Fmt.digits(rawQuery).trim();
  if (!q) return customers;
  const tests = [];
  const words = [];
  for (const tok of q.split(/\s+/)) {
    const m = tok.match(/^(دين|رصيد|استهلاك)\s*(>=|<=|>|<|=)\s*(-?\d+(?:\.\d+)?)$/);
    if (m) {
      const field = m[1] === "استهلاك" ? "avg_consumption" : "balance";
      const v = Number(m[3]);
      const op = { ">": (a) => a > v, "<": (a) => a < v, ">=": (a) => a >= v, "<=": (a) => a <= v, "=": (a) => a === v }[m[2]];
      tests.push((c) => op(Number(c[field] ?? 0)));
    } else if (tok === "متأخر" || tok === "متأخرين") tests.push((c) => c.pay_status === "late");
    else if (tok === "مفصول" || tok === "مفصولين") tests.push((c) => c.status === "disconnected");
    else if (tok === "استثنائي") tests.push((c) => c.is_special);
    else if (tok === "جديد") tests.push((c) => c.is_new);
    else if (tok === "مديون" || tok === "دين") tests.push((c) => c.balance > 0);
    else words.push(tok.toLowerCase());
  }
  const text = words.join(" ");
  return customers.filter((c) => tests.every((t) => t(c)) && (!text || (
    c.name.toLowerCase().includes(text) || String(c.account_no) === text || String(c.account_no).startsWith(text) ||
    (c.national_id && c.national_id.includes(text)) ||
    (c.phone && c.phone.includes(text)) || (c.meter_no && c.meter_no.toLowerCase().includes(text)))));
}

export class CustomersView {
  #app;
  #params;
  #el;
  #list;
  #chips;
  #detailHost;
  #detail = null;
  #observer = null;
  #rendered = 0;
  #results = [];
  #onStore;
  #countEl;

  constructor(app, params) {
    this.#app = app;
    this.#params = params;
    if (params.query?.f) ui.filter = params.query.f;
    this.#build();
    this.#onStore = () => this.#refresh();
    app.store.addEventListener("change", this.#onStore);
  }

  get element() { return this.#el; }

  #build() {
    const { store } = this.#app;
    const search = h("input", {
      class: "input search__input", value: ui.query,
      attrs: { type: "search", placeholder: "اسم، رقم هوية، جوال، عداد… أو دين>100", "aria-label": "بحث", enterkeyhint: "search" },
    });
    search.addEventListener("input", debounce(() => { ui.query = search.value; this.#refresh(); }, 120));
    const sort = h("select", { class: "input input--sm", attrs: { "aria-label": "ترتيب" } },
      SORTS.map(([id, label]) => h("option", { value: id, text: label, selected: id === ui.sort })));
    sort.addEventListener("change", () => { ui.sort = sort.value; this.#refresh(); });

    this.#chips = h("div", { class: "chips", attrs: { role: "tablist" } });
    this.#countEl = h("span", { class: "muted results-count" });
    const actions = h("div", { class: "toolbar__actions" },
      store.isAdmin && h("button", { class: "btn btn--sm btn--ghost", on: { click: () => this.#bulkRemind() } }, icon("send", 16), h("span", { text: "تذكير SMS" })),
      store.can("export") && h("button", { class: "btn btn--sm btn--ghost", on: { click: () => this.#export() } }, icon("download", 16), h("span", { text: "تصدير" })),
      store.can("customers") && store.writable && h("button", { class: "btn btn--sm btn--primary", on: { click: () => this.#add() } }, icon("plus", 16), h("span", { text: "زبون جديد" })));

    this.#list = h("div", { class: "customer-list" });
    this.#detailHost = h("aside", { class: "detail-pane" });

    const listPane = h("section", { class: "list-pane" },
      h("div", { class: "toolbar" },
        h("div", { class: "search" }, icon("search", 18), search),
        h("div", { class: "toolbar__row" }, sort, this.#countEl, actions)),
      this.#chips,
      this.#list);

    this.#el = h("div", { class: `page page--split ${this.#params.id ? "has-detail" : ""}` }, listPane, this.#detailHost);
    this.#refresh();
    if (this.#params.id) this.#showDetail(this.#params.id);
    else mount(this.#detailHost, emptyState("اختر زبون لعرض تفاصيله", "users"));
  }

  #refresh() {
    const all = this.#app.store.state.customers;
    const base = ui.filter === "archived" ? all : all.filter((c) => c.status !== "archived");
    const searched = smartFilter(base, ui.query);
    // الشرائح مع العدد
    mount(this.#chips, FILTERS.filter((f) => f.id !== "archived" || all.some((c) => c.status === "archived")).map((f) => {
      const n = (f.id === "archived" ? smartFilter(all, ui.query) : searched).filter(f.test).length;
      return h("button", {
        class: `chip chip--${f.id} ${ui.filter === f.id ? "is-active" : ""}`, attrs: { role: "tab", "aria-selected": ui.filter === f.id },
        on: { click: () => { ui.filter = f.id; this.#refresh(); } },
      }, h("span", { text: f.label }), h("span", { class: "chip__count", text: String(n) }));
    }));
    const f = FILTERS.find((x) => x.id === ui.filter) ?? FILTERS[0];
    const sorter = SORTS.find((s) => s[0] === ui.sort)?.[2] ?? SORTS[3][2];
    this.#results = (f.id === "archived" ? smartFilter(all, ui.query) : searched).filter(f.test).sort(sorter);
    this.#countEl.textContent = `${this.#results.length} زبون`;
    this.#renderList();
    this.#detail?.update();
  }

  #renderList() {
    this.#observer?.disconnect();
    clear(this.#list);
    this.#rendered = 0;
    if (!this.#results.length) {
      this.#list.append(emptyState(this.#app.store.state.customers.length ? "ما في نتائج" : "لسا ما في زبائن. أضف أول زبون.", "users"));
      return;
    }
    const table = window.matchMedia("(min-width: 1024px)").matches;
    if (table) {
      this.#list.append(h("div", { class: "ctable" },
        h("div", { class: "ctable__head" }, ["#", "الاسم", "الجوال", "آخر قراءة", "الحالة", "الالتزام", "الرصيد"].map((t) => h("span", { text: t }))),
        h("div", { class: "ctable__body" })));
    }
    this.#more();
  }

  #more() {
    const body = this.#list.querySelector(".ctable__body") ?? this.#list;
    const batch = this.#results.slice(this.#rendered, this.#rendered + 40);
    for (const c of batch) body.append(body === this.#list ? this.#card(c) : this.#row(c));
    this.#rendered += batch.length;
    this.#list.querySelector(".sentinel")?.remove();
    if (this.#rendered < this.#results.length) {
      const s = h("div", { class: "sentinel" });
      this.#list.append(s);
      this.#observer = new IntersectionObserver((e) => { if (e[0].isIntersecting) { this.#observer.disconnect(); this.#more(); } }, { rootMargin: "400px" });
      this.#observer.observe(s);
    }
  }

  #card(c) {
    const comp = COMPLIANCE[c.compliance];
    return h("a", { class: `ccard ${c.id === this.#params.id ? "is-selected" : ""} ${c._pending ? "is-pending" : ""}`, href: `#/customer/${c.id}` },
      h("div", { class: "ccard__main" },
        h("div", { class: "ccard__title" },
          h("strong", { text: c.name }), c.is_special && h("span", { class: "star", text: "⭐", attrs: { title: "استثنائي" } }),
          comp && h("span", { class: "compliance", text: comp.dot, attrs: { title: comp.label } })),
        h("span", { class: "muted", text: `#${c.account_no}${c.phone ? " · " + c.phone : ""}` }),
        h("span", { class: "muted ccard__reading", text: c.read_this_cycle ? `قراءة هالدورة ${Fmt.num(c.current_value)} · فاتورة ${Fmt.money(c.current_invoice)}` : "⏳ ما انقرا هالدورة" })),
      h("div", { class: "ccard__side" }, balanceText(c.balance), statusBadge(c)));
  }

  #row(c) {
    const comp = COMPLIANCE[c.compliance];
    return h("a", { class: `ctable__row ${c.id === this.#params.id ? "is-selected" : ""} ${c._pending ? "is-pending" : ""}`, href: `#/customer/${c.id}` },
      h("span", { class: "muted", text: String(c.account_no) }),
      h("span", { class: "ctable__name" }, h("strong", { text: c.name }), c.is_special && h("span", { class: "star", text: "⭐" })),
      h("span", { class: "ltr", text: c.phone || "—" }),
      h("span", { text: c.read_this_cycle ? Fmt.num(c.current_value) : "⏳" }),
      h("span", {}, statusBadge(c)),
      h("span", { text: comp ? `${comp.dot} ${comp.label}` : "—" }),
      h("span", {}, balanceText(c.balance)));
  }

  #showDetail(id) {
    this.#detail = new CustomerDetail(this.#app, id, { onBack: () => this.#app.router.go("/customers") });
    mount(this.#detailHost, this.#detail.element);
  }

  async #add() {
    const row = await openCustomerForm(this.#app);
    if (row?.id) this.#app.router.go(`/customer/${row.id}`);
  }

  #bulkRemind() {
    const targets = this.#results.filter((c) => c.balance > 0 && c.phone);
    if (!targets.length) return import("../ui/components.js").then(({ Toast }) => Toast.error("ما في زبائن عليهم دين بهالنتيجة"));
    sendReminders(this.#app, targets);
  }

  #export() {
    Exporter.customers(this.#app, this.#results);
  }

  destroy() {
    this.#observer?.disconnect();
    this.#detail?.destroy?.();
    this.#app.store.removeEventListener("change", this.#onStore);
  }
}
