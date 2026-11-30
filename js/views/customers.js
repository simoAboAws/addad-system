// قسم المشتركين (G3 2-د، G4 §4–§5): بحث ذكي، شرائح الحالة (والمرشّح بالرابط ?f=)، ترتيب أبجدي مع عناوين الأحرف،
// صف بلا بطاقة بإجراء «تسجيل دفعة» منفصل عن رابط الصف. جوال/آيباد عمودي: القائمة ثم التفاصيل بشاشة كاملة.
// عريض باللمس (أو ≥ 1440): قائمة 40% + تفاصيل 60%. عريض بمؤشر دقيق: جدول بأعمدة.
import { h, icon, mount, clear, debounce, starMark } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { emptyState, customerStatus, dueText, Modal, Toast, busy } from "../ui/components.js";
import { openCustomerForm, sendReminders, panelsOf, panelInput, openPaymentModal } from "./actions.js";
import { CustomerDetail } from "./customer-detail.js";
import { Exporter } from "../core/exporter.js";
import { Billing } from "../core/billing.js";

// الشرائح: الأساسية دايماً ظاهرة (G3)، والباقي بيظهر بس إذا فيه مشتركين (أو إذا هو المختار)
const FILTERS = [
  { id: "all", label: "الكل", core: true, test: () => true },
  { id: "unread", label: "لم تتم القراءة", core: true, test: (c) => !c.read_this_cycle && c.status !== "archived" },
  { id: "late", label: "متأخر عن السداد", core: true, test: (c) => c.pay_status === "late" },
  { id: "partial", label: "مسدَّد جزئياً", core: true, test: (c) => c.pay_status === "partial" && c.status === "active" },
  { id: "disconnected", label: "مفصول", core: true, test: (c) => c.status === "disconnected" },
  { id: "debt", label: "عليه مستحقات", test: (c) => Number(c.balance) > 0 && c.status !== "archived" },
  { id: "paid", label: "مسدَّد", test: (c) => c.pay_status === "paid" && c.status === "active" },
  { id: "special", label: "سعر استثنائي", test: (c) => Billing.isSpecial(c) },
  { id: "new", label: "جديد", test: (c) => c.is_new },
  { id: "archived", label: "المؤرشفون", test: (c) => c.status === "archived" },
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
const ui = { filter: "all", query: "", sort: "name", panel: "" };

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
    else words.push(Fmt.searchKey(tok));
  }
  // كل كلمة لازم تنطبق على إشي (الاسم أو الأرقام)، وبأي ترتيب: «الفرا سامر» = «أبو سامر الفرا»
  const matches = (c, w) => Fmt.searchKey(c.name).includes(w) ||
    (c.account_no != null && String(c.account_no).startsWith(w)) ||
    (c.national_id && c.national_id.includes(w)) ||
    (c.phone && c.phone.includes(w)) || (c.meter_no && c.meter_no.toLowerCase().includes(w));
  return customers.filter((c) => tests.every((t) => t(c)) && words.every((w) => matches(c, w)));
}

// عريض بمؤشر دقيق (كمبيوتر 1024–1439): جدول بأعمدة، والتفاصيل صفحة كاملة. غير ذلك صفوف
const TABLE_MQ = "(min-width: 1024px) and (max-width: 1439px) and (min-height: 500px) and (pointer: fine)";

export class CustomersView {
  #app;
  #params;
  #el;
  #list;
  #chips;
  #panelSel;
  #detailHost;
  #detail = null;
  #observer = null;
  #rendered = 0;
  #results = [];
  #onStore;
  #countEl;
  #search;

  constructor(app, params) {
    this.#app = app;
    this.#params = params;
    if (params.query?.f) ui.filter = params.query.f;
    if (params.query?.s && SORTS.some(([id]) => id === params.query.s)) ui.sort = params.query.s;
    this.#build();
    this.#onStore = () => this.#refresh();
    app.store.addEventListener("change", this.#onStore);
  }

  get element() { return this.#el; }
  get viewName() { return "customers"; }
  /** التفاصيل بشاشة كاملة بترسم عنوانها بنفسها (رجوع + اسم المشترك) */
  get ownHeader() { return !!this.#params.id; }
  focusTarget() { return this.#params.id ? this.#detail?.focusTarget() : null; }

  #build() {
    const { store } = this.#app;
    const search = h("input", {
      class: "input search__input", value: ui.query,
      attrs: { type: "search", placeholder: "ابحث بالاسم أو رقم الحساب أو الهاتف", "aria-label": "بحث في المشتركين", enterkeyhint: "search", autocomplete: "off" },
    });
    this.#search = search;
    search.addEventListener("input", debounce(() => { ui.query = search.value; this.#refresh(); }, 120));
    const sort = h("select", { class: "input input--sm toolbar__select", attrs: { "aria-label": "ترتيب القائمة" } },
      SORTS.map(([id, label]) => h("option", { value: id, text: label, selected: id === ui.sort })));
    sort.addEventListener("change", () => { ui.sort = sort.value; this.#refresh(); });
    // الطبلون: بيظهر بس إذا في طبلونات
    this.#panelSel = h("select", { class: "input input--sm toolbar__select", attrs: { "aria-label": "الطبلون" } });
    this.#panelSel.addEventListener("change", () => { ui.panel = this.#panelSel.value; this.#refresh(); });
    // شرائح الحالة: مجموعة اختيار وحدة تُدار بالأسهم (G3 3-د)
    this.#chips = h("div", { class: "chips", attrs: { role: "radiogroup", "aria-label": "تصفية حسب الحالة" } });
    this.#chips.addEventListener("keydown", (e) => this.#chipKeys(e));
    this.#countEl = h("p", { class: "results-count", attrs: { "aria-live": "polite" } });
    const canAdd = store.can("customers") && store.writable;
    const tools = [
      store.isAdmin && h("button", { class: "btn btn--text btn--sm", type: "button", on: { click: () => this.#bulkRemind() } }, h("span", { text: "تذكير SMS" })),
      canAdd && h("button", { class: "btn btn--text btn--sm", type: "button", on: { click: () => this.#assignPanels() } }, h("span", { text: "توزيع الطبلونات" })),
      store.can("export") && h("button", { class: "btn btn--text btn--sm", type: "button", on: { click: () => this.#export() } }, h("span", { text: "تصدير" })),
    ].filter(Boolean);

    this.#list = h("div", { class: "customer-list" });
    this.#detailHost = h("aside", { class: "detail-pane", attrs: { "aria-label": "تفاصيل المشترك" } });

    const listPane = h("section", { class: "list-pane", attrs: { "aria-label": "قائمة المشتركين" } },
      h("div", { class: "toolbar" },
        h("div", { class: "search" }, icon("g-search", 20), search),
        this.#chips,
        h("div", { class: "toolbar__row" }, this.#countEl, h("div", { class: "toolbar__selects" }, sort, this.#panelSel)),
        (canAdd || tools.length > 0) && h("div", { class: "toolbar__actions" },
          canAdd && h("button", { class: "btn btn--ghost btn--sm list-head__add", type: "button", on: { click: () => this.#add() } }, icon("g-plus", 20), h("span", { text: "مشترك جديد" })),
          tools)),
      this.#list);

    this.#el = h("div", { class: `page page--split customers ${this.#params.id ? "has-detail" : ""}` }, listPane, this.#detailHost);
    this.#refresh();
    if (this.#params.id) this.#showDetail(this.#params.id);
    else mount(this.#detailHost, h("p", { class: "detail-pane__hint", text: "اختر مشتركاً لعرض تفاصيله." }));
  }

  #chipKeys(e) {
    const keys = { ArrowLeft: 1, ArrowDown: 1, ArrowRight: -1, ArrowUp: -1, Home: "first", End: "last" };
    if (!(e.key in keys)) return;
    e.preventDefault();
    const all = [...this.#chips.querySelectorAll(".chip")];
    const i = all.indexOf(document.activeElement);
    const k = keys[e.key];
    const next = k === "first" ? all[0] : k === "last" ? all.at(-1) : all[(i + k + all.length) % all.length];
    this.#setFilter(next.dataset.filter, true);
  }

  #setFilter(id, focus = false) {
    ui.filter = id;
    // المرشّح بالرابط (G3): بيرجع لنفس العرض بعد التحديث أو المشاركة، بدون ما يعيد بناء الشاشة
    if (!this.#params.id) {
      const q = new URLSearchParams();
      if (id !== "all") q.set("f", id);
      if (ui.sort !== "name" && this.#params.query?.s) q.set("s", ui.sort);
      history.replaceState(null, "", `#/customers${q.size ? `?${q}` : ""}`);
    }
    this.#refresh();
    if (focus) this.#chips.querySelector(`[data-filter="${id}"]`)?.focus();
  }

  #refresh() {
    const all = this.#app.store.state.customers;
    // التركيز داخل القائمة بيرجع لنفس العنصر بعد إعادة الرسم (مثلاً زر الدفعة بعد ما يتحدّث الصف)
    const focusKey = this.#list?.contains(document.activeElement) ? document.activeElement.dataset.focusKey : null;
    const panels = panelsOf(all);
    if (ui.panel && !panels.includes(ui.panel)) ui.panel = "";
    this.#panelSel.hidden = !panels.length;
    mount(this.#panelSel, h("option", { value: "", text: "جميع الطبلونات" }),
      panels.map((p) => h("option", { value: p, text: `طبلون ${p} (${all.filter((c) => c.status !== "archived" && c.panel === p).length})` })),
      all.some((c) => c.status !== "archived" && !c.panel) && panels.length > 0 && h("option", { value: "__none", text: "بدون طبلون" }));
    this.#panelSel.value = ui.panel;
    this.#panelSel.classList.toggle("is-filtered", !!ui.panel);
    const inPanel = (c) => !ui.panel || (ui.panel === "__none" ? !c.panel : c.panel === ui.panel);
    const base = all.filter((c) => c.status !== "archived").filter(inPanel);
    const searched = smartFilter(base, ui.query);
    const archivedSearched = () => smartFilter(all.filter(inPanel), ui.query);
    if (!FILTERS.some((x) => x.id === ui.filter)) ui.filter = "all";
    const counts = Object.fromEntries(FILTERS.map((f) => [f.id, (f.id === "archived" ? archivedSearched() : searched).filter(f.test).length]));
    const shown = FILTERS.filter((f) => f.core || f.id === ui.filter || (f.id === "archived" ? all.some((c) => c.status === "archived") : counts[f.id] > 0));
    const chipFocused = this.#chips.contains(document.activeElement);
    mount(this.#chips, shown.map((f) => {
      const on = f.id === ui.filter;
      return h("button", {
        type: "button", class: "chip", dataset: { filter: f.id }, text: f.label,
        attrs: { role: "radio", "aria-checked": String(on), tabindex: on ? "0" : "-1" },
        on: { click: () => this.#setFilter(f.id) },
      });
    }));
    if (chipFocused) this.#chips.querySelector('[aria-checked="true"]')?.focus();
    const f = FILTERS.find((x) => x.id === ui.filter) ?? FILTERS[0];
    const sorter = SORTS.find((x) => x[0] === ui.sort)?.[2] ?? byName;
    this.#results = (f.id === "archived" ? archivedSearched() : searched).filter(f.test).sort(sorter);
    mount(this.#countEl, "عرض: ", f.label, " (", h("span", { class: "num", text: String(this.#results.length) }), ")");
    this.#renderList();
    if (focusKey) this.#list.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
    this.#detail?.update();
  }

  get #cycleOpen() { return !!this.#app.store.state.cycle?.id || !!this.#app.store.state.settings?.opening_round; }
  get #canPay() { const { store } = this.#app; return store.can("payments") && store.writable; }

  #renderList() {
    this.#observer?.disconnect();
    clear(this.#list);
    this.#rendered = 0;
    if (!this.#results.length) {
      const { store } = this.#app;
      const q = ui.query.trim();
      this.#list.append(store.state.customers.length
        ? h("div", { class: "empty-line" },
          h("p", { text: q ? `لا نتائج لـ «${q}»${ui.filter !== "all" ? " ضمن هذا العرض" : ""}.` : "لا يوجد مشتركون في هذا العرض." }),
          h("button", { class: "btn btn--ghost btn--sm", type: "button", on: { click: () => this.#resetFilters() } }, h("span", { text: q ? "مسح البحث" : "عرض الكل" })))
        : emptyState("لا يوجد مشتركون بعد.", "users",
          store.can("customers") && store.writable && h("div", { class: "empty__actions" },
            h("button", { class: "btn btn--primary", type: "button", on: { click: () => this.#add() } }, h("span", { text: "مشترك جديد" })),
            store.isAdmin && h("a", { class: "btn btn--ghost", href: "#/settings" }, h("span", { text: "استيراد من Excel" })))));
      return;
    }
    if (window.matchMedia(TABLE_MQ).matches && !this.#params.id) {
      this.#list.append(h("div", { class: "ctable", attrs: { role: "table", "aria-label": "المشتركون" } },
        h("div", { class: "ctable__head", attrs: { role: "row" } }, ["الاسم", "الحساب", "الطبلون", "الحالة", "آخر قراءة", "المستحقات", ""].map((t) => h("span", { attrs: { role: "columnheader" }, text: t }))),
        h("div", { class: "ctable__body", attrs: { role: "rowgroup" } })));
    } else this.#list.append(h("ul", { class: "crows" }));
    this.#more();
  }

  #more() {
    const body = this.#list.querySelector(".ctable__body") ?? this.#list.querySelector(".crows");
    const table = body.classList.contains("ctable__body");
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
      const s = h("div", { class: "sentinel", attrs: { "aria-hidden": "true" } });
      this.#list.append(s);
      this.#observer = new IntersectionObserver((e) => { if (e[0].isIntersecting) { this.#observer.disconnect(); this.#more(); } }, { rootMargin: "400px" });
      this.#observer.observe(s);
    }
  }

  #letterHead(letter, table) {
    const n = this.#results.filter((x) => letterOf(x.name) === letter).length;
    return h(table ? "div" : "li", { class: `letter-head ${table ? "letter-head--table" : ""}`, attrs: table ? { role: "row" } : null },
      h("span", { class: "letter-head__char", attrs: table ? { role: "rowheader" } : { role: "heading", "aria-level": "2" }, text: letter }),
      h("span", { class: "letter-head__count", attrs: { "aria-hidden": "true" } }, h("span", { class: "num", text: String(n) }), " مشترك"));
  }

  /** زر الدفعة بالصف: هدف منفصل 48، ونصّي أخف لما المستحقات صفر */
  #payBtn(c) {
    if (!this.#canPay) return null;
    return h("button", {
      class: `btn ${Number(c.balance) > 0 ? "btn--ghost" : "btn--text"} ccard__pay`, type: "button", text: "تسجيل دفعة",
      dataset: { focusKey: `pay:${c.id}` }, attrs: { "aria-label": `تسجيل دفعة: ${c.name}` },
      on: { click: () => openPaymentModal(this.#app, this.#app.store.customer(c.id) ?? c) },
    });
  }

  #nameLink(c, cls) {
    const special = Billing.isSpecial(c) && starMark(Billing.tierName(c, this.#app.store.state.settings));
    return h("a", { class: cls, href: `#/customer/${c.id}`, dataset: { focusKey: `row:${c.id}` }, attrs: c.id === this.#params.id ? { "aria-current": "true" } : null },
      h("strong", { class: "ccard__name", text: c.name }), special);
  }

  #card(c) {
    return h("li", { class: `ccard ${c.id === this.#params.id ? "is-selected" : ""} ${c._pending ? "is-pending" : ""}` },
      h("div", { class: "ccard__r1" }, this.#nameLink(c, "ccard__link"), customerStatus(c, this.#cycleOpen)),
      h("div", { class: "ccard__r2" },
        h("span", { class: "ccard__meta" },
          h("span", {}, "حساب ", h("span", { class: "num", text: String(Fmt.account(c)) })),
          c.panel && h("span", {}, " · طبلون ", h("span", { class: "num", text: c.panel })),
          c._pending && h("span", { class: "ccard__sync", text: " · بانتظار المزامنة" })),
        dueText(c.balance, "ccard__due"),
        this.#payBtn(c)));
  }

  #row(c) {
    const last = c.read_this_cycle ? Fmt.num(c.current_value) : c.last_value != null ? Fmt.num(c.last_value) : "—";
    return h("div", { class: `ctable__row ccard ${c._pending ? "is-pending" : ""}`, attrs: { role: "row" } },
      h("span", { class: "ctable__name", attrs: { role: "cell" } }, this.#nameLink(c, "ccard__link")),
      h("span", { class: "num", attrs: { role: "cell" }, text: String(Fmt.account(c)) }),
      h("span", { class: "num", attrs: { role: "cell" }, text: c.panel || "—" }),
      h("span", { attrs: { role: "cell" } }, customerStatus(c, this.#cycleOpen)),
      h("span", { class: "num", attrs: { role: "cell" }, text: last }),
      h("span", { attrs: { role: "cell" } }, dueText(c.balance, "ccard__due")),
      h("span", { attrs: { role: "cell" } }, this.#payBtn(c)));
  }

  #resetFilters() {
    ui.query = "";
    this.#search.value = "";
    this.#setFilter("all");
    this.#search.focus();
  }

  /** توزيع مشتركين على طبلون دفعة واحدة: اسم الطبلون + اختيار الأسماء */
  #assignPanels() {
    const { store, api } = this.#app;
    let m;
    const chosen = new Set();
    const panelBox = panelInput(store, ui.panel && ui.panel !== "__none" ? ui.panel : "", "panel");
    const panelIn = panelBox.querySelector("input");
    const search = h("input", { class: "input", attrs: { type: "search", placeholder: "بحث بالاسم أو رقم الحساب", "aria-label": "بحث" } });
    const onlyFree = h("input", { attrs: { type: "checkbox" } });
    const list = h("ul", { class: "panel-pick" });
    const count = h("span", { class: "muted small" });
    const all = store.state.customers.filter((c) => c.status !== "archived" && !c._temp).sort(byName);
    const draw = () => {
      const rows = smartFilter(all, search.value).filter((c) => !onlyFree.checked || !c.panel);
      mount(list, rows.slice(0, 300).map((c) => {
        const cb = h("input", { attrs: { type: "checkbox", "aria-label": c.name }, checked: chosen.has(c.id),
          on: { change: (e) => { if (e.target.checked) chosen.add(c.id); else chosen.delete(c.id); count.textContent = `المحدد: ${chosen.size}`; } } });
        return h("li", {}, h("label", { class: "panel-pick__row" }, cb,
          h("span", { class: "panel-pick__name", text: `${c.name}` }), h("span", { class: "muted small", text: `#${Fmt.account(c)}${c.panel ? ` · طبلون ${c.panel}` : ""}` })));
      }));
      count.textContent = `المحدد: ${chosen.size}`;
    };
    search.addEventListener("input", draw);
    onlyFree.addEventListener("change", draw);
    const err = h("p", { class: "field__error" });
    const save = h("button", { class: "btn btn--primary", type: "button", text: "حفظ" });
    save.addEventListener("click", () => busy(save, async () => {
      if (!chosen.size) { err.textContent = "يُرجى تحديد مشترك واحد على الأقل"; return; }
      const panel = Fmt.digits(panelIn.value).trim();
      try {
        const r = await api.rpc("set_customers_panel", { p_ids: [...chosen], p_panel: panel });
        await store.refresh();
        m.close(true);
        Toast.ok(panel ? `تم نقل ${r.updated} مشترك إلى طبلون ${panel}` : `تمت إزالة ${r.updated} مشترك من الطبلون`);
      } catch (e) { err.textContent = e.network ? "يتطلب الحفظ اتصالاً بالإنترنت" : e.message; }
    }));
    draw();
    m = new Modal({
      title: "توزيع المشتركين على الطبلونات", size: "lg",
      body: h("div", { class: "stack" },
        h("label", { class: "field" }, h("span", { class: "field__label", text: "رقم الطبلون" }), panelBox,
          h("span", { class: "field__hint", text: "اكتب رقم الطبلون (جديد أو موجود)، ثم حدّد مشتركيه. اتركه فارغاً لإزالة المحددين من طبلوناتهم." })),
        search,
        h("label", { class: "toggle" }, onlyFree, h("span", { class: "toggle__track" }, h("span", { class: "toggle__thumb" })), h("span", { class: "toggle__label", text: "المشتركون بدون طبلون فقط" })),
        count, list, err),
      footer: [h("button", { class: "btn btn--ghost", type: "button", text: "إلغاء", on: { click: () => m.close() } }), save],
    });
    m.open();
  }

  #showDetail(id) {
    this.#detail = new CustomerDetail(this.#app, id, {
      onBack: () => this.#app.router.go(`/customers${ui.filter !== "all" ? `?f=${ui.filter}` : ""}`),
      // العريض فيه عنوان الصفحة h1 بالشريط العلوي، فاسم المشترك h2. غير ذلك التفاصيل صفحة لحالها واسمه h1
      heading: () => (window.matchMedia("(min-width: 1024px) and (min-height: 500px)").matches ? "h2" : "h1"),
    });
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
