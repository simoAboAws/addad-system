// قسم المشتركين: فلتر الحالة (قائمة منسدلة مع العدد)، بحث ذكي، ترتيب أبجدي افتراضي مع عناوين الأحرف،
// بطاقات (جوال) أو جدول + لوحة تفاصيل (آيباد/كمبيوتر)
import { h, icon, mount, clear, debounce, starMark } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { statusBadge, emptyState, complianceMark, balanceText } from "../ui/components.js";
import { openCustomerForm, sendReminders } from "./actions.js";
import { CustomerDetail } from "./customer-detail.js";
import { Exporter } from "../core/exporter.js";
import { Billing } from "../core/billing.js";

const FILTERS = [
  { id: "all", label: "جميع الحالات", test: () => true },
  { id: "paid", label: "مسدَّد", test: (c) => c.pay_status === "paid" && c.status === "active" },
  { id: "partial", label: "مسدَّد جزئياً", test: (c) => c.pay_status === "partial" && c.status === "active" },
  { id: "late", label: "متأخر عن السداد", test: (c) => c.pay_status === "late" },
  { id: "disconnected", label: "مفصول", test: (c) => c.status === "disconnected" },
  { id: "special", label: "سعر استثنائي", test: (c) => Billing.isSpecial(c) },
  { id: "unread", label: "لم تتم القراءة", test: (c) => !c.read_this_cycle && c.status !== "archived" },
  { id: "new", label: "جديد", test: (c) => c.is_new },
  { id: "archived", label: "مؤرشف", test: (c) => c.status === "archived" },
];

// الأبجدية العربية الصحيحة (أ وإ وآ مع ا)، والأرقام داخل الأسماء بترتيبها الطبيعي
const COLLATOR = new Intl.Collator("ar", { sensitivity: "base", numeric: true });
// المشترك الجديد اللي لسا ما تزامن (رقم حسابه مؤقت) بآخر الترتيب حسب الرقم
const acc = (c) => c.account_no ?? Infinity;
const byName = (a, b) => COLLATOR.compare(a.name.trim(), b.name.trim()) || acc(a) - acc(b);

const SORTS = [
  ["name", "ترتيب أبجدي", byName],
  ["account", "حسب رقم الحساب", (a, b) => acc(a) - acc(b)],
  ["debt", "الأعلى مستحقات", (a, b) => b.balance - a.balance || byName(a, b)],
  ["late", "الأطول تأخيراً", (a, b) => (b.late_days ?? -1) - (a.late_days ?? -1) || b.balance - a.balance],
  ["consumption", "الأعلى استهلاكاً", (a, b) => (b.avg_consumption ?? 0) - (a.avg_consumption ?? 0)],
  ["route", "ترتيب الجولة", (a, b) => a.route_order - b.route_order || acc(a) - acc(b)],
];

/** حرف المجموعة: همزات الألف تحت «أ»، والأسماء اللي مش عربية تحت حرفها الإنجليزي، والأرقام تحت «#» */
export function letterOf(name) {
  const ch = String(name ?? "").trim().charAt(0);
  if (!ch) return "#";
  if ("اأإآٱء".includes(ch)) return "أ";
  if (ch === "ى") return "ي";
  if (/[0-9\u0660-\u0669]/.test(ch)) return "#";
  return ch.toLocaleUpperCase("en");
}

// حالة الفلتر والترتيب بتضل محفوظة لما ترجع للقائمة
const ui = { filter: "all", query: "", sort: "name" };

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
    } else if (tok === "متأخر" || tok === "متأخرين" || tok === "متأخرون") tests.push((c) => c.pay_status === "late");
    else if (tok === "مفصول" || tok === "مفصولين" || tok === "مفصولون") tests.push((c) => c.status === "disconnected");
    else if (tok === "استثنائي") tests.push((c) => Billing.isSpecial(c));
    else if (tok === "جديد") tests.push((c) => c.is_new);
    else if (tok === "مديون" || tok === "دين") tests.push((c) => c.balance > 0);
    else words.push(tok.toLowerCase());
  }
  const text = words.join(" ");
  return customers.filter((c) => tests.every((t) => t(c)) && (!text || (
    c.name.toLowerCase().includes(text) || (c.account_no != null && String(c.account_no).startsWith(text)) ||
    (c.national_id && c.national_id.includes(text)) ||
    (c.phone && c.phone.includes(text)) || (c.meter_no && c.meter_no.toLowerCase().includes(text)))));
}

export class CustomersView {
  #app;
  #params;
  #el;
  #list;
  #filterSel;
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
      attrs: { type: "search", placeholder: "الاسم، رقم الهوية، الجوال، العداد… أو دين>100", "aria-label": "بحث", enterkeyhint: "search" },
    });
    search.addEventListener("input", debounce(() => { ui.query = search.value; this.#refresh(); }, 120));
    const sort = h("select", { class: "input input--sm toolbar__select", attrs: { "aria-label": "ترتيب القائمة" } },
      SORTS.map(([id, label]) => h("option", { value: id, text: label, selected: id === ui.sort })));
    sort.addEventListener("change", () => { ui.sort = sort.value; this.#refresh(); });
    // فلتر الحالة: قائمة منسدلة وحدة، الخيارات وأعدادها بتتحدّث مع البحث
    this.#filterSel = h("select", { class: "input input--sm toolbar__select", attrs: { "aria-label": "تصفية حسب الحالة" } });
    this.#filterSel.addEventListener("change", () => { ui.filter = this.#filterSel.value; this.#refresh(); });
    this.#countEl = h("span", { class: "muted results-count" });
    const actions = h("div", { class: "toolbar__actions" },
      store.isAdmin && h("button", { class: "btn btn--sm btn--ghost", on: { click: () => this.#bulkRemind() } }, icon("send", 16), h("span", { text: "تذكير SMS" })),
      store.can("export") && h("button", { class: "btn btn--sm btn--ghost", on: { click: () => this.#export() } }, icon("download", 16), h("span", { text: "تصدير" })),
      store.can("customers") && store.writable && h("button", { class: "btn btn--sm btn--primary", on: { click: () => this.#add() } }, icon("plus", 16), h("span", { text: "مشترك جديد" })));

    this.#list = h("div", { class: "customer-list" });
    this.#detailHost = h("aside", { class: "detail-pane" });

    const listPane = h("section", { class: "list-pane" },
      h("div", { class: "toolbar" },
        h("div", { class: "search" }, icon("search", 18), search),
        h("div", { class: "toolbar__selects" }, this.#filterSel, sort),
        h("div", { class: "toolbar__row" }, this.#countEl, actions)),
      this.#list);

    this.#el = h("div", { class: `page page--split ${this.#params.id ? "has-detail" : ""}` }, listPane, this.#detailHost);
    this.#refresh();
    if (this.#params.id) this.#showDetail(this.#params.id);
    else mount(this.#detailHost, emptyState("اختر مشتركاً لعرض تفاصيله", "users"));
  }

  #refresh() {
    const all = this.#app.store.state.customers;
    const base = ui.filter === "archived" ? all : all.filter((c) => c.status !== "archived");
    const searched = smartFilter(base, ui.query);
    // خيارات الفلتر مع العدد، مثلاً «متأخر عن السداد (7)»
    if (!FILTERS.some((x) => x.id === ui.filter)) ui.filter = "all";
    const options = FILTERS.filter((f) => f.id !== "archived" || all.some((c) => c.status === "archived")).map((f) => {
      const n = (f.id === "archived" ? smartFilter(all, ui.query) : searched).filter(f.test).length;
      return h("option", { value: f.id, text: `${f.label} (${n})`, selected: ui.filter === f.id });
    });
    mount(this.#filterSel, options);
    this.#filterSel.value = ui.filter;
    this.#filterSel.classList.toggle("is-filtered", ui.filter !== "all");
    const f = FILTERS.find((x) => x.id === ui.filter) ?? FILTERS[0];
    const sorter = SORTS.find((s) => s[0] === ui.sort)?.[2] ?? byName;
    this.#results = (f.id === "archived" ? smartFilter(all, ui.query) : searched).filter(f.test).sort(sorter);
    this.#countEl.textContent = `${this.#results.length} مشترك`;
    this.#renderList();
    this.#detail?.update();
  }

  #renderList() {
    this.#observer?.disconnect();
    clear(this.#list);
    this.#rendered = 0;
    if (!this.#results.length) {
      const { store } = this.#app;
      this.#list.append(store.state.customers.length
        ? emptyState("لا توجد نتائج مطابقة للبحث أو التصفية.", "search", h("button", { class: "btn btn--ghost btn--sm", type: "button", on: { click: () => this.#resetFilters() } }, h("span", { text: "عرض جميع المشتركين" })))
        : emptyState("لا يوجد مشتركون بعد. ابدأ بإضافة أول مشترك.", "users", store.can("customers") && store.writable && h("button", { class: "btn btn--primary", type: "button", on: { click: () => this.#add() } }, icon("plus", 16), h("span", { text: "إضافة مشترك" }))));
      return;
    }
    const table = window.matchMedia("(min-width: 1024px)").matches;
    if (table) {
      this.#list.append(h("div", { class: "ctable" },
        h("div", { class: "ctable__head" }, ["#", "الاسم", "الجوال", "قراءة الدورة", "الحالة", "الالتزام", "الرصيد"].map((t) => h("span", { text: t }))),
        h("div", { class: "ctable__body" })));
    }
    this.#more();
  }

  #more() {
    const body = this.#list.querySelector(".ctable__body") ?? this.#list;
    const table = body !== this.#list;
    const grouped = ui.sort === "name";
    const batch = this.#results.slice(this.#rendered, this.#rendered + 40);
    for (const [k, c] of batch.entries()) {
      const i = this.#rendered + k;
      // عنوان حرف جديد بالترتيب الأبجدي
      if (grouped && (i === 0 || letterOf(this.#results[i - 1].name) !== letterOf(c.name))) body.append(this.#letterHead(letterOf(c.name), table));
      body.append(table ? this.#row(c) : this.#card(c));
    }
    this.#rendered += batch.length;
    this.#list.querySelector(".sentinel")?.remove();
    if (this.#rendered < this.#results.length) {
      const s = h("div", { class: "sentinel" });
      this.#list.append(s);
      this.#observer = new IntersectionObserver((e) => { if (e[0].isIntersecting) { this.#observer.disconnect(); this.#more(); } }, { rootMargin: "400px" });
      this.#observer.observe(s);
    }
  }

  #letterHead(letter, table) {
    const n = this.#results.filter((x) => letterOf(x.name) === letter).length;
    return h("div", { class: `letter-head ${table ? "letter-head--table" : ""}`, attrs: { role: "heading", "aria-level": "3" } },
      h("span", { class: "letter-head__char", text: letter }),
      h("span", { class: "letter-head__count", text: `${n} مشترك` }));
  }

  #card(c) {
    const read = c.read_this_cycle;
    return h("a", { class: `ccard ${c.id === this.#params.id ? "is-selected" : ""} ${c._pending ? "is-pending" : ""}`, href: `#/customer/${c.id}` },
      h("div", { class: "ccard__main" },
        h("div", { class: "ccard__title" },
          h("strong", { class: "ccard__name", text: c.name }), Billing.isSpecial(c) && starMark(Billing.tierName(c, this.#app.store.state.settings)),
          complianceMark(c.compliance, { withLabel: false })),
        h("span", { class: "ccard__meta" },
          h("span", { text: `رقم الحساب ${Fmt.account(c)}` }),
          c.phone && h("span", { class: "ccard__sep", attrs: { "aria-hidden": "true" }, text: "·" }),
          c.phone && h("span", { class: "ccard__phone", attrs: { dir: "ltr" }, text: c.phone })),
        h("span", { class: `ccard__reading ${read ? "is-read" : ""}` }, icon(read ? "checkCircle" : "clock", 14),
          h("span", { text: read ? `تمت القراءة: ${Fmt.num(c.current_value)} · الفاتورة ${Fmt.money(c.current_invoice)}` : "لم تتم القراءة" }))),
      h("div", { class: "ccard__side" }, balanceText(c.balance), statusBadge(c)));
  }

  #row(c) {
    return h("a", { class: `ctable__row ${c.id === this.#params.id ? "is-selected" : ""} ${c._pending ? "is-pending" : ""}`, href: `#/customer/${c.id}` },
      h("span", { class: "muted", text: String(Fmt.account(c)) }),
      h("span", { class: "ctable__name" }, h("strong", { text: c.name }), Billing.isSpecial(c) && starMark(Billing.tierName(c, this.#app.store.state.settings))),
      h("span", { class: "ltr", text: c.phone || "—" }),
      h("span", { class: c.read_this_cycle ? "" : "muted", text: c.read_this_cycle ? Fmt.num(c.current_value) : "لم تتم القراءة" }),
      h("span", {}, statusBadge(c)),
      h("span", {}, complianceMark(c.compliance) ?? "—"),
      h("span", {}, balanceText(c.balance)));
  }

  #resetFilters() {
    ui.filter = "all";
    ui.query = "";
    const search = this.#el.querySelector(".search__input");
    if (search) search.value = "";
    this.#refresh();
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
    if (!targets.length) return import("../ui/components.js").then(({ Toast }) => Toast.error("لا يوجد في هذه النتائج مشتركون عليهم مستحقات"));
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
