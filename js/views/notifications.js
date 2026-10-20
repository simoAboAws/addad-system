// الإشعارات + سجل التدقيق (مين، شو، قبل وبعد، الوقت)
import { h, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { emptyState, spinner, sectionTitle, Toast } from "../ui/components.js";

const ENTITY = { customers: "زبون", readings: "قراءة", payments: "دفعة", company_settings: "الإعدادات", profiles: "حساب", cycles: "دورة", disconnections: "فصل/توصيل", companies: "الشركة", expenses: "مصروف", main_meter_readings: "العداد الرئيسي" };
const ACTION = { insert: "إضافة", update: "تعديل", delete: "حذف" };
const ICON = { reading_edit: "✏️", payment: "💰", readings_complete: "✅", overdue: "⏰", sms_failed: "⚠️", conflict: "⚡", abnormal: "📈", readings_batch: "📋" };
const HIDDEN_KEYS = new Set(["id", "company_id", "created_at", "updated_at", "created_by", "entered_by", "client_uuid", "customer_id", "cycle_id"]);

export class NotificationsView {
  #app;
  #el;
  #tab = "notes";
  #body;
  #profiles = {};

  constructor(app) {
    this.#app = app;
    this.#body = h("div", {});
    const tabs = h("div", { class: "tabs" }, [["notes", "الإشعارات"], ["audit", "سجل التدقيق"]].map(([id, label]) =>
      h("button", { class: `tabs__btn ${id === this.#tab ? "is-active" : ""}`, text: label, on: { click: (e) => {
        this.#tab = id;
        tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("is-active", b === e.currentTarget));
        this.#load();
      } } })));
    this.#el = h("div", { class: "page" }, h("section", { class: "card" }, tabs, this.#body));
    this.#load();
  }

  get element() { return this.#el; }

  async #load() {
    mount(this.#body, h("div", { class: "center-pad" }, spinner()));
    const { api, store } = this.#app;
    const cid = store.profile.company_id;
    try {
      const people = await api.select("profiles", (q) => q.eq("company_id", cid), "id, full_name, username");
      this.#profiles = Object.fromEntries(people.map((p) => [p.id, p.full_name || p.username]));
      if (this.#tab === "notes") {
        const rows = await api.select("notifications", (q) => q.eq("company_id", cid).order("created_at", { ascending: false }).limit(100));
        this.#drawNotes(rows);
        if (rows.some((r) => !r.read_at)) {
          await api.rpc("mark_notifications_read", {});
          store.setState({ unread: 0 });
        }
      } else {
        const rows = await api.select("audit_log", (q) => q.eq("company_id", cid).order("created_at", { ascending: false }).limit(150));
        this.#drawAudit(rows);
      }
    } catch (e) {
      mount(this.#body, h("p", { class: "muted center-pad", text: e.network ? "بحاجة نت" : e.message }));
      if (!e.network) Toast.error(e.message);
    }
  }

  #drawNotes(rows) {
    if (!rows.length) { mount(this.#body, emptyState("ما في إشعارات", "bell")); return; }
    mount(this.#body, h("ul", { class: "notif-list" }, rows.map((n) => h("li", { class: `notif ${n.read_at ? "" : "is-unread"}` },
      h("span", { class: "notif__icon", text: ICON[n.kind] ?? "🔔" }),
      h("div", { class: "notif__text" },
        n.data?.customer_id ? h("a", { href: `#/customer/${n.data.customer_id}` }, h("strong", { text: n.title })) : h("strong", { text: n.title }),
        n.body && h("span", { class: "muted", text: n.body })),
      h("time", { class: "muted small", text: Fmt.ago(n.created_at) })))));
  }

  #drawAudit(rows) {
    if (!rows.length) { mount(this.#body, emptyState("السجل فاضي", "list")); return; }
    mount(this.#body, sectionTitle("آخر 150 عملية"), h("ul", { class: "audit-list" }, rows.map((r) => {
      const who = r.actor ? this.#profiles[r.actor] ?? "حساب آخر" : "النظام";
      const name = r.after?.name ?? r.before?.name;
      return h("li", { class: "audit" },
        h("div", { class: "audit__head" },
          h("strong", { text: `${who}: ${ACTION[r.action] ?? r.action} ${ENTITY[r.entity] ?? r.entity}${name ? " · " + name : ""}` }),
          h("time", { class: "muted small", text: Fmt.dateTime(r.created_at) })),
        r.action === "update" && h("div", { class: "audit__diff" }, this.#diff(r.before, r.after)));
    })));
  }

  #diff(b, a) {
    if (!b || !a) return null;
    return Object.keys(a).filter((k) => !HIDDEN_KEYS.has(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k])).slice(0, 6).map((k) =>
      h("span", { class: "diff" }, h("code", { text: k }), ": ", h("del", { text: short(b[k]) }), " ← ", h("ins", { text: short(a[k]) })));
  }
}

function short(v) {
  const s = v !== null && typeof v === "object" ? JSON.stringify(v) : String(v ?? "—");
  return s.length > 60 ? s.slice(0, 57) + "…" : s;
}
