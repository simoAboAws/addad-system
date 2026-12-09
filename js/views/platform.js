// لوحة مطوّر المنصة: الشركات، الباقات، الاشتراك، مفتاح tweetsms (كتابة فقط)، حسابات المدراء
import { h, icon, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { logoEditor } from "./settings.js";
import { Exporter } from "../core/exporter.js";
import { Modal, Toast, field, input, select, formData, busy, emptyState, spinner, badge, sectionTitle, errorState } from "../ui/components.js";

const SUBS = [["trial", "تجربة"], ["monthly", "شهري"], ["yearly", "سنوي"], ["lifetime", "دائم"]];
const SUB_LABEL = Object.fromEntries(SUBS);

export class PlatformView {
  #app;
  #el;
  #list;
  #errors;
  #ratings;
  #rateTab = "all";
  #rateRows = [];
  #names = {};

  constructor(app) {
    this.#app = app;
    this.#list = h("div", { class: "company-list" }, h("div", { class: "center-pad" }, spinner()));
    this.#errors = h("div", {}, h("div", { class: "center-pad" }, spinner()));
    this.#ratings = h("div", {}, h("div", { class: "center-pad" }, spinner()));
    this.#el = h("div", { class: "page" },
      h("section", { class: "card" },
        sectionTitle("الشركات", h("button", { class: "btn btn--primary btn--sm", on: { click: () => this.#create() } }, icon("plus", 16), h("span", { text: "شركة جديدة" }))),
        this.#list),
      h("section", { class: "card" }, sectionTitle("تقييمات المستخدمين"), this.#ratings),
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
      if (!groups.size) { mount(this.#errors, emptyState("لا توجد أخطاء مسجّلة", "checkCircle")); return; }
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
      mount(this.#errors, errorState(e, () => this.#loadErrors()));
    }
  }

  // ---------- تقييمات المستخدمين (3/12): للتسويق بموافقة أصحابها ----------
  async #loadRatings() {
    try {
      this.#rateRows = await this.#app.api.rpc("platform_ratings");
      this.#drawRatings();
    } catch (e) {
      mount(this.#ratings, errorState(e, () => this.#loadRatings()));
    }
  }

  #drawRatings() {
    const rows = this.#rateRows;
    if (!rows.length) { mount(this.#ratings, emptyState("لا توجد تقييمات بعد. يظهر التقييم للمدير بعد إرسال رسائل كل دورة.", "star")); return; }
    const avg = rows.reduce((a, r) => a + r.stars, 0) / rows.length;
    const publishable = (r) => r.consent && r.stars >= 4 && !!r.comment;
    const TABS = [["all", "الكل", () => true], ["pub", "قابلة للنشر", publishable], ["low", "منخفضة", (r) => r.stars <= 3]];
    const shown = rows.filter((TABS.find((t) => t[0] === this.#rateTab) ?? TABS[0])[2]);
    const stars = (n) => h("span", { class: "stars", attrs: { "aria-label": `${n} من 5` } }, [1, 2, 3, 4, 5].map((k) => icon("star", 15, k <= n ? "is-on" : "")));
    const copy = (r) => {
      const text = `«${r.comment}»
${r.person}، ${r.company}`;
      navigator.clipboard?.writeText(text).then(() => Toast.ok("تم نسخ التقييم، وهو جاهز للنشر"), () => Toast.error("تعذّر النسخ"));
    };
    mount(this.#ratings,
      h("div", { class: "rate-sum" },
        h("strong", { class: "rate-sum__avg", text: avg.toFixed(1) }), stars(Math.round(avg)),
        h("span", { class: "muted", text: `${rows.length} تقييم · ${rows.filter(publishable).length} قابلة للنشر` })),
      h("div", { class: "filter-chips" }, TABS.map(([id, label, test]) => h("button", { class: `chip chip--sm ${id === this.#rateTab ? "is-active" : ""}`, type: "button",
        on: { click: () => { this.#rateTab = id; this.#drawRatings(); } } }, h("span", { text: label }), h("span", { class: "chip__count", text: String(rows.filter(test).length) })))),
      !shown.length ? emptyState("لا توجد تقييمات ضمن هذا التصنيف", "star") :
        h("ul", { class: "rate-list" }, shown.map((r) => h("li", { class: `rate-item ${r.stars <= 2 ? "is-low" : ""}` },
          h("div", { class: "rate-item__head" }, stars(r.stars), h("time", { class: "muted small", text: Fmt.dateTime(r.created_at) })),
          r.comment && h("p", { class: "rate-item__text", text: r.comment }),
          h("p", { class: "muted small", text: [r.person, r.company, r.cycle_no && `الدورة ${r.cycle_no}`, r.consent ? "وافق على النشر" : "لم يوافق على النشر"].filter(Boolean).join(" · ") }),
          publishable(r) && h("button", { class: "btn btn--ghost btn--sm", type: "button", on: { click: () => copy(r) } }, icon("share", 16), h("span", { text: "نسخ للنشر" }))))));
  }

  async #clearErrors() {
    if (!(await Modal.confirm({ title: "مسح سجل الأخطاء", text: "سيتم حذف جميع الأخطاء المسجّلة نهائياً.", danger: true, confirmText: "مسح" }))) return;
    try {
      await this.#app.api.rpc("clear_client_errors");
      Toast.ok("تم مسح السجل");
      this.#loadErrors();
    } catch (e) { Toast.error(e.message); }
  }

  get element() { return this.#el; }

  async #load() {
    try {
      const rows = await this.#app.api.rpc("platform_companies");
      this.#names = Object.fromEntries(rows.map((c) => [c.id, c.name]));
      this.#loadErrors();
      this.#loadRatings();
      mount(this.#list, rows.length ? rows.map((c) => this.#card(c)) : emptyState("لا توجد شركات بعد. ابدأ بإضافة أول شركة.", "building", h("button", { class: "btn btn--primary", type: "button", on: { click: () => this.#create() } }, icon("plus", 16), h("span", { text: "إضافة شركة" }))));
    } catch (e) {
      mount(this.#list, errorState(e, () => this.#load()));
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
    // تنبيه التجديد: باقي 14 يوم أو أقل
    const left = c.expires_at ? Math.round((new Date(c.expires_at) - new Date(Fmt.isoDate())) / 86400000) : null;
    const soon = left != null && left >= 0 && left <= 14 ? left : null;
    return h("article", { class: "company-card" },
      h("div", { class: "company-card__head" },
        h("div", {}, h("h3", { text: c.name }), h("p", { class: "muted", text: `${c.plan_name} · ${SUB_LABEL[c.subscription]}${c.expires_at ? " · حتى " + Fmt.date(c.expires_at) : ""}` })),
        c.status !== "active" ? badge("موقوفة", "danger") : expired ? badge("منتهٍ (للاطلاع فقط)", "warn")
          : soon != null ? badge(soon === 0 ? "ينتهي اليوم" : `ينتهي خلال ${soon} يوم`, "warn") : badge("فعّالة", "ok")),
      this.#usage("المشتركون", c.customers_count, c.max_customers),
      this.#usage("الموظفون", c.staff_count, c.max_staff),
      h("p", { class: `small status-line status-line--${c.sms_connected ? "ok" : "bad"}` }, icon(c.sms_connected ? "checkCircle" : "xCircle", 16),
        h("span", { text: c.sms_connected ? `خدمة الرسائل مفعّلة (${c.sms_sender ?? "دون اسم مرسل"})` : "خدمة الرسائل غير مفعّلة" })),
      h("p", { class: "muted small", text: `المديرون: ${(c.admins ?? []).map((a) => `${a.full_name || ""} (@${a.username})${a.active ? "" : " موقوف"}`).join("، ") || "—"}` }),
      // تنظيم 3/12: زرّان رئيسيان، والباقي في «إجراءات أخرى» والحذف بآخرها
      h("div", { class: "detail__actions" },
        h("button", { class: "btn btn--ghost", on: { click: () => this.#edit(c) } }, icon("edit", 18), h("span", { text: "الاشتراك" })),
        h("button", { class: "btn btn--ghost", on: { click: (e) => busy(e.currentTarget, () => this.#update(c.id, { max_customers: c.max_customers + 50 }, "تمت زيادة الحد بمقدار 50 مشتركاً")) } }, icon("arrowUp", 18), h("span", { text: "+50 مشترك" })),
        h("button", { class: "icon-btn icon-btn--soft", type: "button", attrs: { "aria-label": "إجراءات أخرى", "aria-haspopup": "dialog" }, on: { click: () => this.#menu(c) } }, icon("more", 22))));
  }

  #menu(c) {
    let m;
    const item = (ic, label, fn, danger = false) => h("button", { class: `menu-item ${danger ? "menu-item--danger" : ""}`, type: "button", on: { click: () => { m.close(); fn(); } } }, icon(ic, 20), h("span", { text: label }));
    m = new Modal({
      title: c.name, size: "sm",
      body: h("div", { class: "list-menu" },
        h("div", { class: "list-menu__group" },
          item("key", "مفتاح خدمة الرسائل", () => this.#sms(c)),
          item("activity", "فحص ربط الرسائل", () => this.#testSms(c)),
          item("users", "المديرون", () => this.#admins(c)),
          item("star", "الشعار", () => this.#logo(c))),
        h("p", { class: "list-menu__label", text: "منطقة الخطر" }),
        h("div", { class: "list-menu__group" }, item("trash", "حذف الشركة نهائياً", () => this.#purge(c), true))),
    });
    m.open();
  }

  #companyFields(c = {}) {
    return [
      field("اسم الشركة *", input({ name: "name", value: c.name })),
      field("الباقة", input({ name: "plan_name", value: c.plan_name ?? "أساسية" })),
      field("حد المشتركين", input({ name: "max_customers", value: c.max_customers ?? 150, inputmode: "numeric", dir: "ltr" })),
      field("حد الموظفين", input({ name: "max_staff", value: c.max_staff ?? 3, inputmode: "numeric", dir: "ltr" })),
      field("نوع الاشتراك", select("subscription", SUBS, c.subscription ?? "monthly")),
      field("تاريخ الانتهاء", input({ name: "expires_at", type: "date", value: c.expires_at ?? "" }), { hint: "اتركه فارغاً لاشتراك دون تاريخ انتهاء" }),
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
      field("اسم المستخدم *", input({ name: "admin_username", dir: "ltr" }), { hint: "أحرف إنجليزية صغيرة دون مسافات" }),
      field("كلمة المرور *", input({ name: "admin_password", dir: "ltr" }), { hint: "8 خانات على الأقل" }),
      h("h4", { class: "field--full", text: "tweetsms (اختياري، ويمكن إضافته لاحقاً)" }),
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
        Toast.ok(`تم إنشاء الشركة. يسجّل المدير الدخول باسم المستخدم ${d.admin_username}`);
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
      if (await this.#update(c.id, { ...d, max_customers: Number(d.max_customers), max_staff: Number(d.max_staff) }, "تم الحفظ")) m.close();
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
      h("p", { class: "muted", text: c.sms_connected ? "يوجد مفتاح محفوظ، ولا يمكن عرضه مجدداً لأي جهة. أدخل مفتاحاً جديداً فقط في حال الرغبة في استبداله." : "لا يوجد مفتاح محفوظ." }),
      field("API key جديد", input({ name: "api_key", dir: "ltr", type: "password", autocomplete: "new-password" })),
      field("اسم المرسل", input({ name: "sender", dir: "ltr", value: c.sms_sender ?? "" })),
      h("p", { class: "muted small", text: "نوصي بتفعيل المصادقة الثنائية على حساب tweetsms." }));
    let m;
    const save = h("button", { class: "btn btn--primary", text: "حفظ" });
    save.addEventListener("click", () => busy(save, async () => {
      const d = formData(form);
      try {
        await this.#app.api.rpc("platform_set_sms_secret", { p_company: c.id, p_api_key: d.api_key, p_sender: d.sender });
        Toast.ok("تم الحفظ");
        m.close();
        this.#load();
      } catch (e) { Toast.error(e.message); }
    }));
    m = new Modal({ title: `خدمة الرسائل · ${c.name}`, body: form, size: "sm", footer: [h("button", { class: "btn btn--ghost", text: "إلغاء", on: { click: () => m.close() } }), save] });
    m.open();
  }

  #logo(c) {
    const m = new Modal({ title: `شعار ${c.name}`, size: "sm", body: logoEditor(this.#app, c.id, c.logo, () => this.#load()) });
    m.open();
  }

  /** فحص ربط الرسائل بدون إرسال وبدون رصيد: الموقع ← الدالة ← القاعدة ← tweetsms */
  async #testSms(c) {
    const out = h("ul", { class: "check-list" }, h("li", { class: "muted", text: "جارٍ الفحص…" }));
    const m = new Modal({ title: `فحص ربط الرسائل · ${c.name}`, size: "sm", body: h("div", { class: "stack" },
      h("p", { class: "muted small", text: "يقتصر الفحص على الاستعلام عن رصيد الحساب لدى tweetsms، دون إرسال أي رسالة أو استهلاك أي رصيد." }), out) });
    m.open();
    const row = (ok, title, detail) => h("li", { class: `check check--${ok === null ? "skip" : ok ? "ok" : "bad"}` },
      h("span", { class: "check__icon" }, icon(ok === null ? "helpCircle" : ok ? "checkCircle" : "xCircle", 20)),
      h("div", {}, h("strong", { text: title }), detail && h("p", { class: "muted small ltr-text", text: detail })));
    let r;
    try {
      r = await this.#app.api.invoke("send-sms", { action: "test", company_id: c.id });
    } catch (e) {
      mount(out, row(false, "الموقع ← دالة send-sms", `${e.message}. يُرجى التأكد من نشر الدالة باسم send-sms ومن تعطيل خيار Verify JWT.`));
      return;
    }
    const p = r.provider;
    const parsed = p?.parsed;
    // إذا رد المفتاح الصح نفس رد المفتاح الوهمي، ما منقدر نحكم
    const same = p?.reached && r.fake_key_response !== null && r.fake_key_response === p.response;
    const providerRow = !p ? row(null, "الدالة ← tweetsms", "لم يتم الفحص لعدم وجود مفتاح")
      : !p.reached ? row(false, "الدالة ← tweetsms", `تعذّر الاتصال: ${p.error}`)
      : parsed && !parsed.ok ? row(false, "الدالة ← tweetsms", `ردّ tweetsms: ${parsed.message} (الرد: ${p.response})`)
      : same ? row(null, "الدالة ← tweetsms: غير محسوم", `ردّ tweetsms بالنتيجة «${p.response}» على مفتاحك وعلى مفتاح وهمي بالشكل نفسه، لذا لا يكشف الرد صحة المفتاح. جرّب إرسال رسالة إلى رقمك: إذا كانت النتيجة «الرصيد غير كافٍ (-113)» فالمفتاح صحيح.`)
      : row(true, "الدالة ← tweetsms", `المفتاح صحيح · الرصيد: ${parsed?.balance ?? p.response} رسالة (HTTP ${p.http_status}، ${p.ms}ms)`);
    const hint = !p?.reached ? null : parsed && !parsed.ok ? "يُرجى تصحيح المفتاح من «مفتاح خدمة الرسائل» ثم إعادة الفحص."
      : same ? "تتغيّر البصمة عند تغيير المفتاح، وبذلك يمكنك التأكد من حفظه." : "الربط يعمل بشكل سليم.";
    // رسالة تجربة: الطريقة الأكيدة لفحص المفتاح
    const phoneIn = input({ name: "phone", type: "tel", inputmode: "tel", dir: "ltr", placeholder: "059xxxxxxx" });
    const sendOut = h("div", {});
    const sendBtn = h("button", { class: "btn btn--ghost btn--sm", type: "button" }, icon("send", 16), h("span", { text: "إرسال رسالة تجربة" }));
    sendBtn.addEventListener("click", () => busy(sendBtn, async () => {
      if (!phoneIn.value.trim()) { Toast.error("يُرجى إدخال رقم الجوال"); return; }
      try {
        const t = await this.#app.api.invoke("send-sms", { action: "test_send", company_id: c.id, phone: phoneIn.value.trim() });
        const keyOk = t.sent || /\(-113\)|\(-115\)|\(-116\)|\(-2\)/.test(t.error ?? "");
        mount(sendOut, row(t.sent ? true : keyOk ? true : false,
          t.sent ? "تم إرسال الرسالة" : keyOk ? "المفتاح صحيح (لم تُرسل الرسالة)" : "تعذّر الإرسال",
          `${t.sent ? `رقم الرسالة: ${t.id}` : t.error} · الرقم: ${t.to}`));
      } catch (e) { mount(sendOut, row(false, "رسالة التجربة", e.message)); }
    }));
    const sendBox = p?.reached && h("div", { class: "stack" },
      h("p", { class: "small", text: "للتحقق الكامل: أرسل رسالة تجريبية إلى رقمك. في حال عدم توفر رصيد ستظهر النتيجة «الرصيد غير كافٍ (-113)»، وهذا يعني أن المفتاح صحيح، دون خصم أي رصيد." }),
      h("div", { class: "row-actions" }, phoneIn, sendBtn), sendOut);
    mount(out,
      row(true, "الموقع ← دالة send-sms", "الدالة منشورة وتعمل"),
      row(r.db_ok && r.key_saved, "الدالة ← قاعدة البيانات",
        !r.db_ok ? `خطأ: ${r.db_error}` : r.key_saved ? `المفتاح محفوظ (${r.key_length} خانة، بصمة ${r.key_fingerprint}) · المرسل: ${r.sender ?? "—"}` : "لا يوجد مفتاح محفوظ لهذه الشركة. يُرجى إضافته من «مفتاح خدمة الرسائل»."),
      providerRow,
      hint && h("p", { class: "muted small", text: hint }),
      sendBox);
  }

  /** حذف شركة نهائياً: معاينة، نسخة احتياطية Excel (افتراضياً)، وتأكيد بكتابة اسم الشركة */
  async #purge(c) {
    const { api } = this.#app;
    let preview = null;
    try { preview = await api.rpc("company_purge_preview", { p_company: c.id }); } catch (e) { Toast.error(e.network ? "يتطلب الحذف اتصالاً بالإنترنت" : e.message); return; }
    let m;
    const nameIn = h("input", { class: "input", attrs: { type: "text", autocomplete: "off", "aria-label": "اسم الشركة للتأكيد" } });
    const backup = h("input", { attrs: { type: "checkbox" }, name: "backup", checked: true });
    const err = h("p", { class: "field__error" });
    const go = h("button", { class: "btn btn--danger", type: "button", disabled: true }, icon("trash", 18), h("span", { text: "حذف الشركة نهائياً" }));
    nameIn.addEventListener("input", () => { go.disabled = nameIn.value.trim() !== c.name.trim(); err.textContent = ""; });
    go.addEventListener("click", () => busy(go, async () => {
      try {
        if (backup.checked) await this.#backup(c);
        const r = await api.invoke("admin-users", { action: "delete_company", company_id: c.id, confirm_name: nameIn.value.trim() });
        m.close(true);
        Toast.ok(`تم حذف شركة «${r.name}» نهائياً، مع ${r.users_deleted} حساب دخول`);
        this.#load();
      } catch (e) { err.textContent = e.network ? "يتطلب الحذف اتصالاً بالإنترنت" : e.message; }
    }));
    const stat = (n, label) => h("div", { class: "msg-stat" }, h("strong", { text: String(n) }), h("span", { text: label }));
    m = new Modal({
      title: `حذف شركة «${c.name}» نهائياً`, size: "sm",
      body: h("div", { class: "stack" },
        h("div", { class: "alert alert--danger alert--icon" }, icon("alert", 18),
          h("span", { text: "سيُحذف كل ما يخص الشركة: المشتركون والقراءات والدفعات والدفتر والرسائل والإعدادات ومفتاح الرسائل، وحسابات الدخول للمدير والموظفين. لا يمكن التراجع عن ذلك." })),
        h("div", { class: "msg-stats" }, stat(preview.customers, "مشترك"), stat(preview.users, "حساب دخول"), stat(preview.readings, "قراءة"), stat(preview.payments, "دفعة")),
        h("label", { class: "toggle" }, backup, h("span", { class: "toggle__track" }, h("span", { class: "toggle__thumb" })),
          h("span", { class: "toggle__label", text: "تنزيل نسخة احتياطية Excel بكل بيانات الشركة قبل الحذف" })),
        h("label", { class: "field" }, h("span", { class: "field__label" }, "للتأكيد، اكتب اسم الشركة: ", h("strong", { text: c.name })), nameIn),
        err),
      footer: [h("button", { class: "btn btn--ghost", type: "button", text: "إلغاء", on: { click: () => m.close(false) } }), go],
    });
    m.open();
  }

  /** نسخة احتياطية Excel لكل جداول الشركة (القيم المركّبة بتنكتب JSON) */
  async #backup(c) {
    const data = await this.#app.api.rpc("company_export", { p_company: c.id });
    const NAMES = { customers: "المشتركون", cycles: "الدورات", readings: "القراءات", reading_edits: "تعديلات القراءات", meter_changes: "تغيير العدادات", ledger: "الدفتر",
      payments: "الدفعات", messages: "الرسائل", disconnections: "الفصل والتوصيل", price_history: "سجل الأسعار", price_tiers: "فئات الأسعار",
      company_settings: "الإعدادات", expenses: "المصاريف", cash_closings: "مطابقة الصندوق", main_meter_readings: "العداد الرئيسي" };
    const flat = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v !== null && typeof v === "object" ? JSON.stringify(v) : v]));
    const sheets = {};
    for (const [k, label] of Object.entries(NAMES)) sheets[label] = (data[k] ?? []).map(flat);
    await Exporter.writeWorkbook(sheets, `نسخة-احتياطية-${c.name}-${Fmt.isoDate()}.xlsx`);
  }

  async #admins(c) {
    const api = this.#app.api;
    const list = h("ul", { class: "simple-list" }, (c.admins ?? []).map((a) => h("li", { class: "admin-row" },
      h("span", {}, h("strong", { text: a.full_name || a.username }), h("span", { class: "muted ltr handle", text: `@${a.username}` })),
      h("div", { class: "row-actions" },
        h("button", { class: "btn btn--sm btn--ghost", text: "كلمة المرور", on: { click: async () => {
          const pw = await Modal.prompt({ title: `كلمة مرور جديدة لـ ${a.username}`, label: "8 خانات على الأقل", confirmText: "تغيير" });
          if (!pw) return;
          try { await api.invoke("admin-users", { action: "reset_password", user_id: a.id, password: pw }); Toast.ok("تم تغيير كلمة المرور"); } catch (e) { Toast.error(e.message); }
        } } }),
        h("button", { class: "btn btn--sm btn--ghost", text: a.active ? "إيقاف" : "تفعيل", on: { click: async () => {
          try { await api.invoke("admin-users", { action: "set_active", user_id: a.id, active: !a.active }); Toast.ok(a.active ? "تم إيقاف الحساب" : "تم تفعيل الحساب"); m.close(); this.#load(); } catch (e) { Toast.error(e.message); }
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
        Toast.ok("تمت إضافة المدير"); m.close(); this.#load();
      } catch (e) { Toast.error(e.message); }
    }));
    const m = new Modal({ title: `مديرو ${c.name}`, body: h("div", { class: "stack" }, list, h("h4", { text: "إضافة مدير" }), form, add) });
    m.open();
  }
}
