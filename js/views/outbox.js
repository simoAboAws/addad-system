// صندوق الصادر: العمليات المحفوظة على الجهاز وحالتها
import { h, icon, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Modal, Toast, emptyState, badge, sectionTitle, busy } from "../ui/components.js";
import { openOffSync } from "./offsync.js";
import { openCustomerForm, discardTempCustomer } from "./actions.js";
import { isCreate } from "../core/effects.js";

export class OutboxView {
  #app;
  #el;
  #onChange;

  constructor(app) {
    this.#app = app;
    this.#el = h("div", { class: "page" });
    this.#onChange = () => this.#draw();
    app.outbox.addEventListener("change", this.#onChange);
    this.#draw();
  }

  get element() { return this.#el; }

  #draw() {
    const { outbox, store } = this.#app;
    const items = outbox.items.sort((a, b) => b.seq - a.seq);
    const syncBtn = h("button", { class: "btn btn--primary btn--sm", disabled: !store.state.online, on: { click: (e) => busy(e.currentTarget, async () => {
      await outbox.sync();
      await store.refresh().catch(() => {});
      Toast.ok("تمت المزامنة");
    }) } }, icon("refresh", 16), h("span", { text: "المزامنة الآن" }));
    mount(this.#el, h("section", { class: "card" },
      sectionTitle(h("span", { class: `conn-state conn-state--${store.state.online ? "on" : "off"}` },
        h("span", { class: "conn-state__dot", attrs: { "aria-hidden": "true" } }), store.state.online ? "متصل بالإنترنت" : "غير متصل بالإنترنت"), syncBtn),
      h("p", { class: "muted small", text: "تُحفظ القراءات والدفعات والمشتركون الجدد على الجهاز أولاً، ثم تُرفع إلى الخادم تلقائياً فور عودة الاتصال بالإنترنت، دون أي تكرار." }),
      h("button", { class: "btn btn--ghost btn--block offsync-open", type: "button", on: { click: () => openOffSync(this.#app) } },
        icon("zap", 20), h("span", { text: "المزامنة دون اتصال بالإنترنت (بين الأجهزة)" })),
      !items.length ? emptyState("تمت مزامنة جميع العمليات", "checkCircle") :
        h("ul", { class: "outbox-list" }, items.map((i) => h("li", { class: "outbox-item" },
          h("div", {}, h("strong", { text: i.label }), h("span", { class: "muted small", text: ` · ${Fmt.dateTime(i.created_at)}` }),
            i.error && h("p", { class: "text-danger small", text: i.error })),
          i.status === "failed" ? badge("فشلت", "danger")
            : outbox.waitsForCustomer(i) ? badge("بانتظار إضافة المشترك", "muted")
            : badge(i.imported ? "واردة من جهاز آخر" : "قيد الانتظار", "warn"),
          i.status === "failed" && h("div", { class: "row-actions" },
            // مشترك جديد رفضه الخادم: تصحيح البيانات بيعيد المحاولة لحاله
            isCreate(i) && store.customer(i.customer_id) && h("button", { class: "btn btn--sm btn--primary", text: "تعديل البيانات", on: { click: () => openCustomerForm(this.#app, store.customer(i.customer_id)) } }),
            h("button", { class: "btn btn--sm btn--ghost", text: "إعادة المحاولة", on: { click: () => outbox.retry(i.id) } }),
            h("button", { class: "btn btn--sm btn--danger-ghost", text: "حذف", on: { click: async () => {
              if (isCreate(i)) { await discardTempCustomer(this.#app, i.customer_id); return; }
              if (await Modal.confirm({ title: "حذف العملية", text: "ستُحذف العملية من هذا الجهاز ولن تصل إلى الخادم.", danger: true, confirmText: "حذف" })) {
                await outbox.discard(i.id);
                if (i.customer_id) store.refreshCustomer(i.customer_id).catch(() => {});
              }
            } } }))))),
      h("p", { class: "muted small", text: store.state.lastSync ? `آخر تحديث للبيانات: ${Fmt.dateTime(store.state.lastSync)}` : "" })));
  }

  destroy() {
    this.#app.outbox.removeEventListener("change", this.#onChange);
  }
}
