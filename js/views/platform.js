// لوحة مطوّر المنصة: الشركات، الباقات، الاشتراك، مفتاح tweetsms (كتابة فقط)، حسابات المدراء
import { h, icon, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { logoEditor } from "./settings.js";
import { Modal, Toast, field, input, select, formData, busy, emptyState, spinner, badge, sectionTitle } from "../ui/components.js";

const SUBS = [["trial", "تجربة"], ["monthly", "شهري"], ["yearly", "سنوي"], ["lifetime", "دائم"]];
const SUB_LABEL = Object.fromEntries(SUBS);

export class PlatformView {
  #app;
  #el;
  #list;
  #errors;
  #names = {};

  constructor(app) {
    this.#app = app;
    this.#list = h("div", { class: "company-list" }, h("div", { class: "center-pad" }, spinner()));
    this.#errors = h("div", {}, h("div", { class: "center-pad" }, spinner()));
    this.#el = h("div", { class: "page" },
      h("section", { class: "card" },
        sectionTitle("الشركات", h("button", { class: "btn btn--primary btn--sm", on: { click: () => this.#create() } }, icon("plus", 16), h("span", { text: "شركة جديدة" }))),
        this.#list),
      h("section", { class: "card" },
        sectionTitle("أخطاء الأجهزة (آخر 30 يوم)", h("div", { class: "row-actions" },
          h("button", { class: "btn btn--ghost btn--sm", on: { click: () => this.#loadErrors() } }, icon("refresh", 16), h("span", { text: "تحديث" })),
          h("button", { class: "btn btn--danger-ghost btn--sm", on: { click: () => this.#clearErrors() } }, icon("trash", 16), h("span", { text: "مسح الكل" })))),
        this.#errors));
    this.#load();
  }

  // ---------- أخطاء الأجهزة: مجمّعة حسب الرسالة ----------
  async #loadErrors() {
    mount(this.#errors, h("div", { class: "center-pad" }, spinner()));
    try {
      const rows = await this.#app.api.select("client_errors", (q) => q.order("created_at", { ascending: false }).limit(300));
      const groups = new Map();
      for (const r of rows) {
        const g = groups.get(r.message) ?? { ...r, total: 0, users: new Set(), companies: new Set() };
        g.total += r.hits;
        g.users.add(r.user_id);
        if (r.company_id) g.companies.add(r.company_id);
        groups.set(r.message, g);
      }
      if (!groups.size) { mount(this.#errors, emptyState("ما في أخطاء ✅", "check")); return; }
      mount(this.#errors, h("ul", { class: "error-list" }, [...groups.values()].map((g) => h("li", { class: "error-item" },
        h("div", { class: "error-item__head" },
          h("strong", { class: "ltr", text: g.message }),
          badge(`${g.total} مرة`, g.total >= 10 ? "danger" : "warn")),
        h("p", { class: "muted small", text: [
          `آخر مرة: ${Fmt.dateTime(g.created_at)}`,
          [...g.companies].map((id) => this.#names[id] ?? "شركة").join("، ") || "مطوّر المنصة",
          `${g.users.size} مستخدم`, g.route && `الصفحة ${g.route}`, g.app_version,
        ].filter(Boolean).join(" · ") }),
        h("details", {}, h("summary", { class: "small", text: "التفاصيل" }),
          h("p", { class: "small muted ltr", text: g.user_agent ?? "" }),
          h("pre", { class: "error-item__stack ltr", text: g.stack || "—" }))))));
    } catch (e) {
      mount(this.#errors, h("p", { class: "muted", text: e.network ? "بحاجة نت" : e.message }));
    }
  }

  async #clearErrors() {
    if (!(await Modal.confirm({ title: "مسح سجل الأخطاء", text: "كل الأخطاء المسجّلة رح تنمسح.", danger: true, confirmText: "مسح" }))) return;
    try {
      await this.#app.api.rpc("clear_client_errors");
      Toast.ok("انمسح السجل");
      this.#loadErrors();
    } catch (e) { Toast.error(e.message); }
  }

  get element() { return this.#el; }

  async #load() {
    try {
      const rows = await this.#app.api.rpc("platform_companies");
      this.#names = Object.fromEntries(rows.map((c) => [c.id, c.name]));
      this.#loadErrors();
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
        h("button", { class: "btn btn--sm btn--ghost", on: { click: () => this.#logo(c) } }, icon("star", 16), h("span", { text: "الشعار" })),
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

  #logo(c) {
    const m = new Modal({ title: `شعار ${c.name}`, size: "sm", body: logoEditor(this.#app, c.id, c.logo, () => this.#load()) });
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
    const parsed = p?.parsed;
    // إذا رد المفتاح الصح نفس رد المفتاح الوهمي، ما منقدر نحكم
    const same = p?.reached && r.fake_key_response !== null && r.fake_key_response === p.response;
    const providerRow = !p ? row(null, "الدالة ← tweetsms", "ما انفحص لأنه ما في مفتاح")
      : !p.reached ? row(false, "الدالة ← tweetsms", `ما قدرنا نوصل: ${p.error}`)
      : parsed && !parsed.ok ? row(false, "الدالة ← tweetsms", `tweetsms رد: ${parsed.message} (الرد: ${p.response})`)
      : same ? row(null, "الدالة ← tweetsms: غير محسوم", `tweetsms رد «${p.response}» لمفتاحك ولمفتاح وهمي بنفس الشكل، فالرد ما بيكشف إذا المفتاح صح. جرّب إرسال رسالة لرقمك: إذا رجع «الرصيد غير كافٍ (-113)» فالمفتاح صح.`)
      : row(true, "الدالة ← tweetsms", `المفتاح صحيح ✅ · الرصيد: ${parsed?.balance ?? p.response} رسالة (HTTP ${p.http_status}، ${p.ms}ms)`);
    const hint = !p?.reached ? null : parsed && !parsed.ok ? "صحّح المفتاح من «مفتاح الرسائل» وأعد الفحص."
      : same ? "البصمة بتتغيّر لما تغيّر المفتاح، فبتعرف إنه انحفظ." : "الربط تمام ✅";
    // رسالة تجربة: الطريقة الأكيدة لفحص المفتاح
    const phoneIn = input({ name: "phone", type: "tel", inputmode: "tel", dir: "ltr", placeholder: "059xxxxxxx" });
    const sendOut = h("div", {});
    const sendBtn = h("button", { class: "btn btn--ghost btn--sm", type: "button" }, icon("send", 16), h("span", { text: "إرسال رسالة تجربة" }));
    sendBtn.addEventListener("click", () => busy(sendBtn, async () => {
      if (!phoneIn.value.trim()) { Toast.error("اكتب رقم الجوال"); return; }
      try {
        const t = await this.#app.api.invoke("send-sms", { action: "test_send", company_id: c.id, phone: phoneIn.value.trim() });
        const keyOk = t.sent || /\(-113\)|\(-115\)|\(-116\)|\(-2\)/.test(t.error ?? "");
        mount(sendOut, row(t.sent ? true : keyOk ? true : false,
          t.sent ? "انبعتت الرسالة ✅" : keyOk ? "المفتاح صحيح ✅ (الرسالة ما انبعتت)" : "ما انبعتت",
          `${t.sent ? `رقم الرسالة: ${t.id}` : t.error} · الرقم: ${t.to}`));
      } catch (e) { mount(sendOut, row(false, "رسالة التجربة", e.message)); }
    }));
    const sendBox = p?.reached && h("div", { class: "stack" },
      h("p", { class: "small", text: "للتأكد 100%: ابعت رسالة تجربة لرقمك. إذا ما في رصيد بيرجع «الرصيد غير كافٍ (-113)» وهاد معناه المفتاح صحيح، وما بينصرف شي." }),
      h("div", { class: "row-actions" }, phoneIn, sendBtn), sendOut);
    mount(out,
      row(true, "الموقع ← دالة send-sms", "الدالة منشورة وشغّالة"),
      row(r.db_ok && r.key_saved, "الدالة ← قاعدة البيانات",
        !r.db_ok ? `خطأ: ${r.db_error}` : r.key_saved ? `المفتاح محفوظ (${r.key_length} خانة، بصمة ${r.key_fingerprint}) · المرسل: ${r.sender ?? "—"}` : "ما في مفتاح محفوظ لهالشركة. أضفه من «مفتاح الرسائل»."),
      providerRow,
      hint && h("p", { class: "muted small", text: hint }),
      sendBox);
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
