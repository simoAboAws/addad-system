// الهيكل العام (G2 §3، G3 2-أ، G4 §4): هوية الشركة في الهيكل، و«عدّاد» توقيع صغير.
//   جوال < 600: شريط علوي (الشعار والاسم، المزامنة، الجرس) + شريط سفلي بخمسة بنود بوزن واحد
//   آيباد عمودي 600–1023: شريط ضيق 88 (شعار + بنود العمل اليومي + المزيد)
//   عريض ≥ 1024: قائمة جانبية كاملة بمجموعات (المال، الإدارة) وذيل (التثبيت، المظهر، الحساب، التوقيع)
import { installButton } from "../core/install.js";
import { h, icon, clear, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { BrandCache } from "../core/brand.js";
import { Modal } from "./components.js";

export const ROLE_LABEL = { platform_admin: "مطوّر المنصة", company_admin: "مدير الشركة", staff: "موظف" };

/** توقيع المنصة «بواسطة عدّاد» (الرمز المبسّط 16 + نص 14) */
export function signature(extra = null) {
  return h("p", { class: "signature" },
    h("img", { class: "signature__mark", src: "icons/favicon.svg", alt: "", width: 16, height: 16 }),
    h("span", { text: "بواسطة عدّاد" }),
    extra && h("span", { class: "signature__extra num", text: extra }));
}

/** إطار شعار الشركة ثابت النسبة (بلا قصّ)، أو رمز عدّاد لمطوّر المنصة. بلا شعار: لا شي (الاسم وحده) */
function brandLogo(src, size, cls) {
  if (!src) return null;
  return h("span", { class: `brand-frame ${cls}` }, h("img", { src, alt: "", width: size, height: size, decoding: "async" }));
}

export class Shell {
  #app;
  #el;
  #main;
  #pageHead;
  #pageTitle;
  #topTitle;
  #topBrand;
  #sideHead;
  #railHead;
  #sync;
  #bell;
  #navLinks = [];
  #view = null;
  #banner;
  #themeBtn;
  #mounted = false;
  #onTheme = () => this.#drawTheme();
  #onStore = () => this.#refreshChrome();
  #onOutbox = () => this.#refreshSync();
  #onNet = () => this.#refreshSync();

  constructor(app) {
    this.#app = app;
    this.#build();
    app.store.addEventListener("change", this.#onStore);
    app.outbox.addEventListener("change", this.#onOutbox);
    window.addEventListener("online", this.#onNet);
    window.addEventListener("offline", this.#onNet);
  }

  get element() { return this.#el; }

  /** المجموعات (G2 §3): العمل اليومي بلا عنوان، ثم «المال»، ثم «الإدارة». الإشعارات بالجرس فقط */
  navGroups() {
    const s = this.#app.store;
    if (s.isPlatform) return [{ key: "daily", title: null, items: [{ path: "/platform", label: "الشركات", icon: "building" }] }];
    const daily = [], money = [], admin = [];
    if (s.isAdmin) daily.push({ path: "/", label: "الرئيسية", icon: "g-home" });
    daily.push({ path: "/round", label: "القراءات", icon: "g-meter" });
    if (s.isAdmin || s.can("customers") || s.can("payments")) daily.push({ path: "/customers", label: "المشتركون", icon: "g-users" });
    if (s.isAdmin) {
      daily.push({ path: "/messages", label: "الرسائل", icon: "g-msg" });
      money.push({ path: "/cashbox", label: "الصندوق", icon: "g-box" });
      if (s.features.expenses) money.push({ path: "/expenses", label: "المصاريف", icon: "fuel" });
      money.push({ path: "/reports", label: "التقارير", icon: "g-rep" });
      admin.push({ path: "/staff", label: "الموظفون", icon: "g-users" });
      if (s.features.loss) admin.push({ path: "/loss", label: "كشف الفاقد", icon: "activity" });
      admin.push({ path: "/settings", label: "الإعدادات", icon: "g-set" });
    } else if (s.can("export")) {
      money.push({ path: "/reports", label: "التقارير", icon: "g-rep" });
    }
    return [
      { key: "daily", title: null, items: daily },
      { key: "money", title: "المال", items: money },
      { key: "admin", title: "الإدارة", items: admin },
    ].filter((g) => g.items.length);
  }

  /** الشريط السفلي (G2 §3): المدير الرئيسية · المشتركون · القراءات · الرسائل · المزيد؛ الموظف القراءات أولاً */
  bottomItems() {
    const daily = this.navGroups()[0].items;
    const by = (p) => daily.find((i) => i.path === p);
    const order = this.#app.store.isAdmin ? ["/", "/customers", "/round", "/messages"] : ["/platform", "/round", "/customers"];
    return [...order.map(by).filter(Boolean), { path: "/more", label: "المزيد", icon: "g-dots" }];
  }

  #link(it, cls) {
    const a = h("a", { class: `${cls}__link`, href: "#" + it.path, attrs: { "data-path": it.path } },
      icon(it.icon, cls === "sidebar" ? 20 : 24), h("span", { class: `${cls}__label`, text: it.label }));
    this.#navLinks.push(a);
    return a;
  }

  #build() {
    const s = this.#app.store;
    const groups = this.navGroups();

    // القائمة الجانبية الكاملة (عريض ≥ 1024)
    this.#sideHead = h("div", { class: "sidebar__head" });
    this.#themeBtn = h("button", { class: "sidebar__link", type: "button", on: { click: () => this.#app.toggleTheme() } });
    const sidebar = h("nav", { class: "sidebar", attrs: { "aria-label": "القائمة الرئيسية" } },
      this.#sideHead,
      groups.map((g) => h("div", { class: "sidebar__group" },
        g.title && h("p", { class: "sidebar__group-title", text: g.title }),
        g.items.map((it) => this.#link(it, "sidebar")))),
      h("div", { class: "sidebar__foot" },
        installButton({ cls: "sidebar__link", label: "تثبيت التطبيق", labelCls: "sidebar__label", iconSize: 20 }),
        this.#themeBtn,
        h("button", { class: "sidebar__link", type: "button", on: { click: () => this.#openAccount() } },
          icon("g-acc", 20), h("span", { class: "sidebar__label", text: "الحساب والخروج" })),
        signature()));

    // الشريط الضيق (آيباد عمودي): العمل اليومي + المزيد
    this.#railHead = h("div", { class: "rail__head" });
    const rail = h("nav", { class: "rail", attrs: { "aria-label": "القائمة الرئيسية" } },
      this.#railHead,
      [...groups[0].items, { path: "/more", label: "المزيد", icon: "g-dots" }].map((it) => this.#link(it, "rail")));

    // الشريط السفلي (جوال)
    const bottom = h("nav", { class: "bottombar", attrs: { "aria-label": "القائمة الرئيسية" } },
      this.bottomItems().map((it) => this.#link(it, "bottombar")));

    // الشريط العلوي
    this.#topBrand = h("div", { class: "topbar__brand" });
    this.#topTitle = h("h1", { class: "topbar__title", attrs: { tabindex: "-1" } });
    this.#sync = h("button", { class: "sync-badge", type: "button", on: { click: () => this.#app.router.go("/outbox") } });
    this.#bell = !s.isAdmin ? null : h("a", { class: "icon-btn topbar__bell", href: "#/notifications", attrs: { "aria-label": "الإشعارات" } },
      icon("g-bell", 20), h("span", { class: "topbar__dot", attrs: { "aria-hidden": "true" } }));
    const who = h("p", { class: "topbar__who" },
      h("strong", { text: s.profile?.full_name || s.profile?.username || "" }),
      h("span", { text: ROLE_LABEL[s.profile?.role] ?? "" }));
    const topbar = h("header", { class: "topbar" },
      h("button", { class: "skip", type: "button", text: "تخطَّ إلى المحتوى", on: { click: () => this.#focusTitle() } }),
      this.#topBrand, this.#topTitle,
      h("div", { class: "topbar__end" }, this.#sync, this.#bell, who));

    this.#banner = h("div", { class: "banner", hidden: true, attrs: { role: "status" } });
    this.#pageTitle = h("h1", { class: "page-head__title", attrs: { tabindex: "-1" } });
    this.#pageHead = h("div", { class: "page-head" }, this.#pageTitle);
    this.#main = h("main", { class: "main", attrs: { id: "main" } });

    this.#el = h("div", { class: `shell ${s.isPlatform ? "shell--platform" : ""}` },
      sidebar, rail,
      h("div", { class: "shell__content" }, topbar, this.#banner, this.#pageHead, this.#main),
      bottom);
    this.#refreshChrome();
    this.#refreshSync();
    this.#drawTheme();
    document.addEventListener("themechange", this.#onTheme);
  }

  /** زر المظهر: «المظهر» مع الخيار الحالي، والضغط بيبدّل بين فاتح وداكن */
  #drawTheme() {
    const dark = this.#app.isDark;
    mount(this.#themeBtn, icon("g-thm", 20), h("span", { class: "sidebar__label", text: `المظهر: ${dark ? "داكن" : "فاتح"}` }));
    this.#themeBtn.setAttribute("aria-label", `المظهر: ${dark ? "داكن" : "فاتح"}. التبديل إلى ${dark ? "الفاتح" : "الداكن"}`);
  }

  #openAccount() {
    const s = this.#app.store;
    const c = s.state.company;
    let m;
    const body = h("dl", { class: "account" },
      h("div", {}, h("dt", { text: "الاسم" }), h("dd", { text: s.profile?.full_name || "—" })),
      h("div", {}, h("dt", { text: "اسم المستخدم" }), h("dd", { class: "num", text: s.profile?.username ?? "" })),
      h("div", {}, h("dt", { text: "الدور" }), h("dd", { text: ROLE_LABEL[s.profile?.role] ?? "" })),
      c?.expires_at && h("div", {}, h("dt", { text: "الاشتراك حتى" }), h("dd", { class: "num", text: Fmt.date(c.expires_at) })));
    m = new Modal({ title: "الحساب", size: "sm", body,
      footer: [
        h("button", { class: "btn btn--ghost", type: "button", text: "إغلاق", on: { click: () => m.close() } }),
        h("button", { class: "btn btn--danger-outline", type: "button", text: "تسجيل الخروج", on: { click: () => { m.close(); this.#app.logout(); } } }),
      ] });
    m.open();
  }

  /** view.ownHeader: الصفحة بترسم عنوانها بنفسها (مثل القراءات) */
  setView(view, title) {
    this.#view?.destroy?.();
    this.#view = view;
    this.#topTitle.textContent = title ?? "";
    this.#pageTitle.textContent = title ?? "";
    this.#pageHead.hidden = !!view.ownHeader;
    this.#el.dataset.view = view.viewName ?? "";
    document.title = title ? `${title} · عدّاد` : "عدّاد";
    const path = this.#app.router.path.split("?")[0];
    for (const a of this.#navLinks) {
      const p = a.dataset.path;
      const on = p === "/" ? path === "/" : path.startsWith(p) || (p === "/customers" && path.startsWith("/customer/"));
      a.classList.toggle("is-active", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    }
    window.scrollTo(0, 0);
    mount(this.#main, view.element ?? view.render());
    // تغيير الصفحة: التركيز لعنوانها (G3 3-د)، إلا أول فتح
    if (this.#mounted) {
      const t = view.focusTarget?.();
      if (t) t.focus({ preventScroll: true }); else this.#focusTitle();
    }
    this.#mounted = true;
  }

  #focusTitle() {
    const t = [this.#topTitle, this.#pageTitle].find((x) => x.offsetParent !== null && !x.closest("[hidden]"));
    t?.focus({ preventScroll: true });
  }

  #refreshChrome() {
    const s = this.#app.store;
    const c = s.state.company;
    if (c && !s.isPlatform) BrandCache.save(c);
    // الهوية: شعار الشركة واسمها، أو رمز عدّاد واسمه لمطوّر المنصة
    const name = s.isPlatform ? "عدّاد" : c?.name ?? "";
    const logo = s.isPlatform ? "icons/mark.svg" : c?.logo || null;
    const key = `${name}|${logo?.length ?? 0}|${logo?.slice(-32) ?? ""}`;
    if (this.#topBrand.dataset.key !== key) {
      this.#topBrand.dataset.key = key;
      mount(this.#topBrand, brandLogo(logo, 32, "brand-frame--32"), h("span", { class: "topbar__company", text: name }));
      mount(this.#sideHead, brandLogo(logo, 56, "brand-frame--56"), h("strong", { class: "sidebar__company", text: name }));
      mount(this.#railHead, brandLogo(logo, 40, "brand-frame--40") ?? h("span", { class: "rail__initial", text: name.trim().charAt(0) || "؟" }));
      this.#railHead.setAttribute("title", name);
    }
    this.#bell?.classList.toggle("has-dot", s.state.unread > 0);
    this.#bell?.setAttribute("aria-label", s.state.unread > 0 ? `الإشعارات، ${s.state.unread} غير مقروءة` : "الإشعارات");

    const msgs = [];
    let lock = false;
    if (c && !s.writable) { lock = true; msgs.push("الاشتراك منتهٍ، والنظام متاح للاطلاع فقط (العرض والتصدير). يُرجى التواصل مع مطوّر المنصة لتجديد الاشتراك."); }
    else if (c?.expires_at) {
      const days = Math.ceil((new Date(c.expires_at) - new Date()) / 86400000);
      if (days <= 7 && s.isAdmin) msgs.push(`ينتهي الاشتراك بعد ${days} يوم (${Fmt.date(c.expires_at)}).`);
    }
    if (c && s.isAdmin) {
      const used = s.state.customers.filter((x) => x.status !== "archived").length;
      if (used >= c.max_customers * 0.9) msgs.push(`تم استخدام ${used} من ${c.max_customers} مشترك في باقتك.` + (used >= c.max_customers ? " بلغت الحد الأقصى، ولا يمكن إضافة مشتركين جدد." : ""));
    }
    if (!msgs.length) { this.#banner.hidden = true; return; }
    this.#banner.hidden = false;
    this.#banner.className = `banner ${lock ? "banner--lock" : "banner--warn"}`;
    mount(this.#banner, icon(lock ? "g-lock" : "alert", 16), h("span", { text: msgs.join(" ") }));
  }

  /** شارة المزامنة (G4 §4): متزامن = أيقونة فقط؛ معلّقة؛ دون اتصال؛ خطأ */
  #refreshSync() {
    const { outbox, store } = this.#app;
    const n = outbox.pendingCount;
    const failed = outbox.failedCount;
    const online = store.state.online && navigator.onLine !== false;
    const pending = n ? [h("span", { class: "num", text: String(n) }), " معلّقة"] : [];
    let state = "ok", ic = "g-sync", parts = [], label = "متزامن";
    if (failed) { state = "error"; ic = "alert"; parts = ["تعذّرت المزامنة"]; label = `تعذّرت مزامنة ${failed} عملية`; }
    else if (!online) { state = "off"; ic = "g-cof"; parts = n ? ["دون اتصال · ", ...pending] : ["دون اتصال"]; label = n ? `دون اتصال، ${n} معلّقة` : "دون اتصال"; }
    else if (n) { state = "pending"; parts = pending; label = `${n} معلّقة`; }
    this.#sync.className = `sync-badge sync-badge--${state} ${outbox.syncing ? "is-syncing" : ""}`;
    // تحت عرض 360: الأيقونة والعدد فقط، والنص الكامل بـ aria-label
    mount(this.#sync, icon(ic, 20), parts.length > 0 && h("span", { class: "sync-badge__text" }, parts),
      (n > 0 || failed > 0) && h("span", { class: "sync-badge__count num", attrs: { "aria-hidden": "true" }, text: String(failed || n) }));
    this.#sync.setAttribute("aria-label", `المزامنة: ${label}`);
  }

  destroy() {
    document.removeEventListener("themechange", this.#onTheme);
    this.#app.store.removeEventListener("change", this.#onStore);
    this.#app.outbox.removeEventListener("change", this.#onOutbox);
    window.removeEventListener("online", this.#onNet);
    window.removeEventListener("offline", this.#onNet);
    this.#view?.destroy?.();
    clear(this.#el);
  }
}
