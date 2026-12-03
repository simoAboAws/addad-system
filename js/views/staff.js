// الموظفين: إضافة حساب، صلاحيات تفصيلية، إيقاف/تفعيل، تغيير كلمة المرور
import { h, icon, mount } from "../core/dom.js";
import { Modal, Toast, field, input, toggle, formData, busy, emptyState, sectionTitle, spinner, badge, errorState } from "../ui/components.js";

export const PERMS = [
  ["readings", "إدخال القراءات"],
  ["payments", "تسجيل الدفعات"],
  ["customers", "إضافة المشتركين وتعديل بياناتهم"],
  ["export", "التصدير والتقارير"],
];

export class StaffView {
  #app;
  #el;
  #list;
  #staff = [];

  constructor(app) {
    this.#app = app;
    this.#list = h("div", { class: "staff-list" }, h("div", { class: "center-pad" }, spinner()));
    const c = app.store.state.company;
    this.#el = h("div", { class: "page" },
      h("section", { class: "card" },
        sectionTitle("حسابات الموظفين", app.store.writable && h("button", { class: "btn btn--primary btn--sm", on: { click: () => this.#add() } }, icon("plus", 16), h("span", { text: "موظف جديد" }))),
        h("p", { class: "muted small", text: `الحد الأقصى في باقتك: ${c?.max_staff ?? "?"} موظفين.` }),
        this.#list));
    this.#load();
  }

  get element() { return this.#el; }

  async #load() {
    const { api, store } = this.#app;
    try {
      this.#staff = await api.select("profiles", (q) => q.eq("company_id", store.profile.company_id).eq("role", "staff").order("created_at"));
    } catch (e) {
      mount(this.#list, errorState(e, () => this.#load()));
      return;
    }
    if (!this.#staff.length) { mount(this.#list, emptyState("لا يوجد موظفون بعد. أنشئ حساباً لكل موظف بصلاحيات محددة.", "userPlus", this.#app.store.writable && h("button", { class: "btn btn--primary", type: "button", on: { click: () => this.#add() } }, icon("plus", 16), h("span", { text: "إضافة موظف" })))); return; }
    mount(this.#list, this.#staff.map((p) => this.#row(p)));
  }

  #row(p) {
    const perms = h("div", { class: "perm-toggles" }, PERMS.map(([k, label]) => {
      const t = toggle(k, p.permissions?.[k], label);
      t.querySelector("input").addEventListener("change", async (e) => {
        const permissions = { ...p.permissions, [k]: e.target.checked };
        try {
          await this.#app.api.rpc("update_staff", { p_user: p.id, p: { permissions } });
          p.permissions = permissions;
          Toast.ok("تم حفظ الصلاحية");
        } catch (err) { e.target.checked = !e.target.checked; Toast.error(err.message); }
      });
      return t;
    }));
    return h("div", { class: `staff-row ${p.active ? "" : "is-off"}` },
      h("div", { class: "staff-row__head" },
        h("div", { class: "avatar", text: (p.full_name || p.username).charAt(0) }),
        h("div", {}, h("strong", { text: p.full_name || p.username }), h("span", { class: "muted ltr handle", text: `@${p.username}` })),
        !p.active && badge("موقوف", "muted")),
      perms,
      h("div", { class: "row-actions" },
        h("button", { class: "btn btn--ghost btn--sm", on: { click: () => this.#resetPassword(p) } }, icon("key", 16), h("span", { text: "كلمة مرور جديدة" })),
        h("button", { class: `btn btn--sm ${p.active ? "btn--danger-ghost" : "btn--ok"}`, on: { click: (e) => busy(e.currentTarget, () => this.#setActive(p, !p.active)) } },
          h("span", { text: p.active ? "إيقاف الحساب" : "تفعيل الحساب" }))));
  }

  async #add() {
    const form = h("form", { class: "stack" },
      field("الاسم", input({ name: "full_name", placeholder: "مثال: سامي" })),
      field("اسم المستخدم (للدخول)", input({ name: "username", dir: "ltr", placeholder: "sami" }), { hint: "أحرف إنجليزية صغيرة وأرقام" }),
      field("كلمة المرور", input({ name: "password", dir: "ltr", placeholder: "8 خانات على الأقل" })),
      h("div", { class: "perm-toggles" }, PERMS.map(([k, label]) => toggle(k, k === "readings", label))));
    const err = h("p", { class: "field__error" });
    form.append(err);
    let m;
    const save = h("button", { class: "btn btn--primary", text: "إنشاء الحساب" });
    save.addEventListener("click", () => busy(save, async () => {
      const d = formData(form);
      try {
        await this.#app.api.invoke("admin-users", {
          action: "create_user", role: "staff", full_name: d.full_name, username: d.username.toLowerCase(), password: d.password,
          permissions: Object.fromEntries(PERMS.map(([k]) => [k, !!d[k]])),
        });
        m.close(true);
        Toast.ok(`تم إنشاء حساب ${d.username}. يتم تسجيل الدخول باسم المستخدم وكلمة المرور.`);
        this.#load();
      } catch (e) { err.textContent = e.message; }
    }));
    m = new Modal({ title: "موظف جديد", body: form, footer: [h("button", { class: "btn btn--ghost", text: "إلغاء", on: { click: () => m.close() } }), save] });
    m.open();
  }

  async #resetPassword(p) {
    const pw = await Modal.prompt({ title: `كلمة مرور جديدة لـ ${p.full_name || p.username}`, label: "كلمة المرور (8 خانات على الأقل)", confirmText: "تغيير" });
    if (!pw) return;
    try {
      await this.#app.api.invoke("admin-users", { action: "reset_password", user_id: p.id, password: pw });
      Toast.ok("تم تغيير كلمة المرور");
    } catch (e) { Toast.error(e.message); }
  }

  async #setActive(p, active) {
    try {
      await this.#app.api.rpc("update_staff", { p_user: p.id, p: { active } });
      Toast.ok(active ? "تم تفعيل الحساب" : "تم إيقاف الحساب");
      this.#load();
    } catch (e) { Toast.error(e.message); }
  }
}
