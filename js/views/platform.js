// لوحة مطوّر المنصة: الشركات، الباقات، الاشتراك، مفتاح tweetsms (كتابة فقط)، حسابات المدراء
import { h, icon, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Modal, Toast, field, input, select, formData, busy, emptyState, spinner, badge, sectionTitle } from "../ui/components.js";

const SUBS = [["trial", "تجربة"], ["monthly", "شهري"], ["yearly", "سنوي"], ["lifetime", "دائم"]];
const SUB_LABEL = Object.fromEntries(SUBS);

export class PlatformView {
  #app;
  #el;
  #list;

  constructor(app) {
    this.#app = app;
    this.#list = h("div", { class: "company-list" }, h("div", { class: "center-pad" }, spinner()));
    this.#el = h("div", { class: "page" },
      h("section", { class: "card" },
        sectionTitle("الشركات", h("button", { class: "btn btn--primary btn--sm", on: { click: () => this.#create() } }, icon("plus", 16), h("span", { text: "شركة جديدة" }))),
        this.#list));
    this.#load();
  }

  get element() { return this.#el; }

  async #load() {
    try {
      const rows = await this.#app.api.rpc("platform_companies");
      mount(this.#list, rows.length ? rows.map((c) => this.#card(c)) : emptyState("لسا ما في شركات. أضف أول شركة.", "building"));
    } catch (e) {
      mount(this.#list, h("p", { class: "muted", text: e.network ? "بحاجة نت" : e.message }));
    }
  }

  #usage(label, used, max) {
    const pct = max ? Math.min(100, (used / max) * 100) : 0;
    const fill = h("span", { class: `progress__fill ${pct >= 100 ? "is-full" : pct >= 90 ? "is-warn" : ""}` });
    fill.style.width = `${pct}%`;
    return h("div", { class: "usage" }, h("div", { class: "usage__row" }, h("span", { text: label }), h("strong", { text: `${used}/${max}` })), h("div", { class: "progress" }, fill));
  }

  #card(c) {
    const expired = c.expires_at && c.expires_at < Fmt.isoDate();
    return h("article", { class: "company-card" },
      h("div", { class: "company-card__head" },
        h("div", {}, h("h3", { text: c.name }), h("p", { class: "muted", text: `${c.plan_name} · ${SUB_LABEL[c.subscription]}${c.expires_at ? " · لـ " + Fmt.date(c.expires_at) : ""}` })),
        c.status !== "active" ? badge("موقوفة", "danger") : expired ? badge("منتهي (قراءة فقط)", "warn") : badge("فعّالة", "ok")),
      this.#usage("المشتركين", c.customers_count, c.max_customers),
      this.#usage("الموظفين", c.staff_count, c.max_staff),
      h("p", { class: "small" }, c.sms_connected ? `الرسائل مربوطة ✅ (${c.sms_sender ?? "بدون اسم مرسل"})` : "الرسائل غير مربوطة ❌"),
      h("p", { class: "muted small", text: `المدراء: ${(c.admins ?? []).map((a) => `${a.full_name || ""} @${a.username}${a.active ? "" : " (موقوف)"}`).join("، ") || "—"}` }),
      h("div", { class: "row-actions" },
        h("button", { class: "btn btn--sm btn--ghost", on: { click: () => this.#edit(c) } }, icon("edit", 16), h("span", { text: "الباقة والاشتراك" })),
        h("button", { class: "btn btn--sm btn--ghost", on: { click: (e) => busy(e.currentTarget, () => this.#update(c.id, { max_customers: c.max_customers + 50 }, "انرفع الحد 50 مشترك")) } }, icon("arrowUp", 16), h("span", { text: "+50 مشترك" })),
        h("button", { class: "btn btn--sm btn--ghost", on: { click: () => this.#sms(c) } }, icon("key", 16), h("span", { text: "مفتاح الرسائل" })),
        h("button", { class: "btn btn--sm btn--ghost", on: { click: () => this.#testSms(c) } }, icon("activity", 16), h("span", { text: "فحص الربط" })),
        h("button", { class: "btn btn--sm btn--ghost", on: { click: () => this.#admins(c) } }, icon("users", 16), h("span", { text: "المدراء" }))));
  }

  #companyFields(c = {}) {
    return [
      field("اسم الشركة *", input({ name: "name", value: c.name })),
      field("الباقة", input({ name: "plan_name", value: c.plan_name ?? "أساسية" })),
      field("حد المشتركين", input({ name: "max_customers", value: c.max_customers ?? 150, inputmode: "numeric", dir: "ltr" })),
      field("حد الموظفين", input({ name: "max_staff", value: c.max_staff ?? 3, inputmode: "numeric", dir: "ltr" })),
      field("نوع الاشتراك", select("subscription", SUBS, c.subscription ?? "monthly")),
      field("تاريخ الانتهاء", input({ name: "expires_at", type: "date", value: c.expires_at ?? "" }), { hint: "فاضي = بدون انتهاء" }),
      field("جوال الشركة", input({ name: "phone", value: c.phone ?? "", dir: "ltr", inputmode: "tel" })),
    ];
  }

  async #create() {
    const err = h("p", { class: "field__error" });
    const nextMonth = new Date(); nextMonth.setMonth(nextMonth.getMonth() + 1);
    const form = h("form", { class: "form-grid" },
      ...this.#companyFields({ expires_at: Fmt.isoDate(nextMonth) }),
      h("h4", { class: "field--full", text: "حساب مدير الشركة" }),
      field("اسم المدير", input({ name: "admin_name" })),
      field("اسم المستخدم *", input({ name: "admin_username", dir: "ltr" }), { hint: "إنجليزي صغير، بدون مسافات" }),
      field("كلمة المرور *", input({ name: "admin_password", dir: "ltr" }), { hint: "8 خانات على الأقل" }),
      h("h4", { class: "field--full", text: "tweetsms (اختياري، بتقدر تضيفه بعدين)" }),
      field("API key", input({ name: "api_key", dir: "ltr", type: "password", autocomplete: "new-password" })),
      field("اسم المرسل (Sender)", input({ name: "sender", dir: "ltr" })),
      err);
    let m;
    const save = h("button", { class: "btn btn--primary", text: "إنشاء الشركة" });
    save.addEventListener("click", () => busy(save, async () => {
      const d = formData(form);
      try {
        await this.#app.api.invoke("admin-users", {
          action: "create_company",
          company: { name: d.name, plan_name: d.plan_name, max_customers: Number(d.max_customers), max_staff: Number(d.max_staff), subscription: d.subscription, expires_at: d.expires_at || null, phone: d.phone },
          admin: { username: d.admin_username.toLowerCase(), password: d.admin_password, full_name: d.admin_name },
          sms: d.api_key || d.sender ? { api_key: d.api_key, sender: d.sender } : null,
        });
        m.close(true);
        Toast.ok(`انعملت الشركة. المدير بيدخل باسم ${d.admin_username}`);
        this.#load();
      } catch (e) { err.textContent = e.message; }
    }));
    m = new Modal({ title: "شركة جديدة", body: form, size: "lg", footer: [h("button", { class: "btn btn--ghost", text: "إلغاء", on: { click: () => m.close() } }), save] });
    m.open();
  }

  async #edit(c) {
    const form = h("form", { class: "form-grid" }, ...this.#companyFields(c),
      field("الحالة", select("status", [["active", "فعّالة"], ["suspended", "موقوفة"]], c.status)),
      field("ملاحظات", h("textarea", { class: "input", name: "notes", value: c.notes ?? "", attrs: { rows: 2 } }), { cls: "field--full" }));
    let m;
    const save = h("button", { class: "btn btn--primary", text: "حفظ" });
    save.addEventListener("click", () => busy(save, async () => {
      const d = formData(form);
      if (await this.#update(c.id, { ...d, max_customers: Number(d.max_customers), max_staff: Number(d.max_staff) }, "انحفظ")) m.close();
    }));
    m = new Modal({ title: c.name, body: form, size: "lg", footer: [h("button", { class: "btn btn--ghost", text: "إلغاء", on: { click: () => m.close() } }), save] });
    m.open();
  }

  async #update(id, p, msg) {
    try {
      await this.#app.api.rpc("platform_update_company", { p_id: id, p });
      Toast.ok(msg);
      this.#load();
      return true;
    } catch (e) { Toast.error(e.message); return false; }
  }

  async #sms(c) {
    const form = h("form", { class: "stack" },
      h("p", { class: "muted", text: c.sms_connected ? "في مفتاح محفوظ ✅. المفتاح ما بيرجع يظهر لحدا. اكتب مفتاح جديد بس إذا بدك تستبدله." : "ما في مفتاح محفوظ." }),
      field("API key جديد", input({ name: "api_key", dir: "ltr", type: "password", autocomplete: "new-password" })),
      field("اسم المرسل", input({ name: "sender", dir: "ltr", value: c.sms_sender ?? "" })),
      h("p", { class: "muted small", text: "نصيحة: فعّل المصادقة الثنائية على حساب tweetsms." }));
    let m;
    const save = h("button", { class: "btn btn--primary", text: "حفظ" });
    save.addEventListener("click", () => busy(save, async () => {
      const d = formData(form);
      try {
        await this.#app.api.rpc("platform_set_sms_secret", { p_company: c.id, p_api_key: d.api_key, p_sender: d.sender });
        Toast.ok("انحفظ");
        m.close();
        this.#load();
      } catch (e) { Toast.error(e.message); }
    }));
    m = new Modal({ title: `رسائل ${c.name}`, body: form, size: "sm", footer: [h("button", { class: "btn btn--ghost", text: "إلغاء", on: { click: () => m.close() } }), save] });
    m.open();
  }

  /** فحص ربط الرسائل بدون إرسال وبدون رصيد: الموقع ← الدالة ← القاعدة ← tweetsms */
  async #testSms(c) {
    const out = h("ul", { class: "check-list" }, h("li", { class: "muted", text: "جار الفحص…" }));
    const m = new Modal({ title: `فحص ربط الرسائل · ${c.name}`, size: "sm", body: h("div", { class: "stack" },
      h("p", { class: "muted small", text: "الفحص بيطلب رصيد الحساب من tweetsms بس. ما بينبعت أي رسالة وما بينصرف رصيد." }), out) });
    m.open();
    const row = (ok, title, detail) => h("li", { class: `check check--${ok === null ? "skip" : ok ? "ok" : "bad"}` },
      h("span", { class: "check__icon", text: ok === null ? "❔" : ok ? "✅" : "❌" }),
      h("div", {}, h("strong", { text: title }), detail && h("p", { class: "muted small ltr-text", text: detail })));
    let r;
    try {
      r = await this.#app.api.invoke("send-sms", { action: "test", company_id: c.id });
    } catch (e) {
      mount(out, row(false, "الموقع ← دالة send-sms", `${e.message}. تأكد إن الدالة منشورة باسم send-sms وإن Verify JWT مطفي.`));
      return;
    }
    const p = r.provider;
    const looksBad = p?.reached && (p.http_status >= 400 || /invalid|error|wrong|غير صحيح|خطأ/i.test(p.response ?? ""));
    // إذا رد المفتاح الصح نفس رد المفتاح الوهمي، ما منقدر نحكم
    const same = p?.reached && r.fake_key_response !== null && r.fake_key_response === p.response;
    const providerRow = !p ? row(null, "الدالة ← tweetsms", "ما انفحص لأنه ما في مفتاح")
      : !p.reached ? row(false, "الدالة ← tweetsms", `ما قدرنا نوصل: ${p.error}`)
      : same ? row(null, "الدالة ← tweetsms: غير محسوم", `الموقع وصل لـ tweetsms (HTTP ${p.http_status})، بس رد «${p.response || "فاضي"}» لمفتاحك ولمفتاح وهمي بنفس الشكل. يعني صيغة طلب الرصيد مش صحيحة، فما منقدر نعرف إذا المفتاح صح.`)
      : row(!looksBad, "الدالة ← tweetsms", `رد مفتاحك: ${p.response || "(فاضي)"} · رد مفتاح وهمي: ${r.fake_key_response ?? "—"} (HTTP ${p.http_status}، ${p.ms}ms)`);
    mount(out,
      row(true, "الموقع ← دالة send-sms", "الدالة منشورة وشغّالة"),
      row(r.db_ok && r.key_saved, "الدالة ← قاعدة البيانات",
        !r.db_ok ? `خطأ: ${r.db_error}` : r.key_saved ? `المفتاح محفوظ (${r.key_length} خانة، بصمة ${r.key_fingerprint}) · المرسل: ${r.sender ?? "—"}` : "ما في مفتاح محفوظ لهالشركة. أضفه من «مفتاح الرسائل»."),
      providerRow,
      p?.reached && h("p", { class: "muted small", text: same
        ? "البصمة بتتغيّر لما تغيّر المفتاح، فبتعرف إنه انحفظ. أما صحة المفتاح بتنعرف بس لما نعرف صيغة tweetsms الصحيحة."
        : looksBad ? "tweetsms ميّز المفتاح ورد بخطأ: غالباً المفتاح غلط." : "tweetsms رد بشكل مختلف للمفتاح الصح عن الوهمي: الربط تمام ✅" }));
  }

  async #admins(c) {
    const api = this.#app.api;
    const list = h("ul", { class: "simple-list" }, (c.admins ?? []).map((a) => h("li", { class: "admin-row" },
      h("span", {}, h("strong", { text: a.full_name || a.username }), h("span", { class: "muted ltr", text: ` @${a.username}` })),
      h("div", { class: "row-actions" },
        h("button", { class: "btn btn--sm btn--ghost", text: "كلمة مرور", on: { click: async () => {
          const pw = await Modal.prompt({ title: `كلمة مرور جديدة لـ ${a.username}`, label: "8 خانات على الأقل", confirmText: "تغيير" });
          if (!pw) return;
          try { await api.invoke("admin-users", { action: "reset_password", user_id: a.id, password: pw }); Toast.ok("تغيّرت"); } catch (e) { Toast.error(e.message); }
        } } }),
        h("button", { class: "btn btn--sm btn--ghost", text: a.active ? "إيقاف" : "تفعيل", on: { click: async () => {
          try { await api.invoke("admin-users", { action: "set_active", user_id: a.id, active: !a.active }); Toast.ok("تم"); m.close(); this.#load(); } catch (e) { Toast.error(e.message); }
        } } })))));
    const form = h("form", { class: "form-grid" },
      field("الاسم", input({ name: "full_name" })),
      field("اسم المستخدم", input({ name: "username", dir: "ltr" })),
      field("كلمة المرور", input({ name: "password", dir: "ltr" })));
    const add = h("button", { class: "btn btn--primary btn--sm", text: "إضافة مدير", type: "button" });
    add.addEventListener("click", () => busy(add, async () => {
      const d = formData(form);
      try {
        await api.invoke("admin-users", { action: "create_user", role: "company_admin", company_id: c.id, full_name: d.full_name, username: d.username.toLowerCase(), password: d.password });
        Toast.ok("انضاف المدير"); m.close(); this.#load();
      } catch (e) { Toast.error(e.message); }
    }));
    const m = new Modal({ title: `مدراء ${c.name}`, body: h("div", { class: "stack" }, list, h("h4", { text: "مدير إضافي" }), form, add) });
    m.open();
  }
}
