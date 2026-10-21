// صندوق الصادر: العمليات المحفوظة على الجهاز وحالتها
import { h, icon, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Modal, Toast, emptyState, badge, sectionTitle, busy } from "../ui/components.js";
import { openOffSync } from "./offsync.js";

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
    }) } }, icon("refresh", 16), h("span", { text: "زامن هلأ" }));
    mount(this.#el, h("section", { class: "card" },
      sectionTitle(store.state.online ? "متصل بالإنترنت 🟢" : "بدون إنترنت 🟡", syncBtn),
      h("p", { class: "muted small", text: "القراءات والدفعات بتنحفظ على الجهاز أولاً، وبتوصل للسيرفر تلقائياً أول ما يرجع النت. ما في شي بيتكرر." }),
      h("button", { class: "btn btn--ghost btn--block offsync-open", type: "button", on: { click: () => openOffSync(this.#app) } },
        icon("zap", 20), h("span", { text: "مزامنة بدون إنترنت (بين الأجهزة)" })),
      !items.length ? emptyState("كل شي متزامن ✅", "check") :
        h("ul", { class: "outbox-list" }, items.map((i) => h("li", { class: "outbox-item" },
          h("div", {}, h("strong", { text: i.label }), h("span", { class: "muted small", text: ` · ${Fmt.dateTime(i.created_at)}` }),
            i.error && h("p", { class: "text-danger small", text: i.error })),
          i.status === "failed" ? badge("فشلت", "danger") : badge(i.imported ? "وصلت من جهاز ثاني" : "بالانتظار", "warn"),
          i.status === "failed" && h("div", { class: "row-actions" },
            h("button", { class: "btn btn--sm btn--ghost", text: "إعادة", on: { click: () => outbox.retry(i.id) } }),
            h("button", { class: "btn btn--sm btn--danger-ghost", text: "حذف", on: { click: async () => {
              if (await Modal.confirm({ title: "حذف العملية", text: "العملية رح تنحذف من هالجهاز وما رح توصل للسيرفر.", danger: true, confirmText: "حذف" })) {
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
