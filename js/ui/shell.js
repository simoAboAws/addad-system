// الهيكل العام: قائمة جانبية (كمبيوتر)، شريط ضيق (آيباد)، شريط سفلي + زر عائم (جوال)
import { installButton } from "../core/install.js";
import { h, icon, clear, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";

export class Shell {
  #app;
  #el;
  #main;
  #title;
  #sync;
  #bell;
  #navLinks = [];
  #view = null;
  #banner;
  #brandImg;
  #topLogo;
  #themeBtn;
  #bottom;
  #puck;
  #onTheme = () => this.#drawTheme();

  constructor(app) {
    this.#app = app;
    this.#build();
    app.store.addEventListener("change", () => this.#refreshChrome());
    app.outbox.addEventListener("change", () => this.#refreshSync());
  }

  get element() { return this.#el; }

  navItems() {
    const s = this.#app.store;
    if (s.isPlatform) {
      return [
        { path: "/platform", label: "الشركات", icon: "building", bottom: true },
        { path: "/more", label: "المزيد", icon: "more", bottom: true, mobileOnly: true },
      ];
    }
    const items = [];
    if (s.isAdmin) items.push({ path: "/", label: "الرئيسية", icon: "home", bottom: true });
    if (s.isAdmin || s.can("customers") || s.can("payments")) items.push({ path: "/customers", label: "المشتركون", icon: "users", bottom: true });
    // زر القراءة بنص الشريط السفلي (بدل الزر العائم)
    items.push({ path: "/round", label: "القراءة", sideLabel: "القراءات", icon: "gauge", bottom: true, accent: true });
    if (s.isAdmin) {
      items.push({ path: "/messages", label: "الرسائل", icon: "message", bottom: true });
      items.push({ path: "/cashbox", label: "الصندوق", icon: "wallet" });
      items.push({ path: "/reports", label: "التقارير", icon: "chart" });
      items.push({ path: "/staff", label: "الموظفون", icon: "userPlus" });
      if (s.features.expenses) items.push({ path: "/expenses", label: "المصاريف", icon: "fuel" });
      if (s.features.loss) items.push({ path: "/loss", label: "كشف الفاقد", icon: "activity" });
      items.push({ path: "/notifications", label: "الإشعارات", icon: "bell" });
      items.push({ path: "/settings", label: "الإعدادات", icon: "settings" });
    } else if (s.can("export")) {
      items.push({ path: "/reports", label: "التقارير", icon: "chart" });
    }
    items.push({ path: "/more", label: "المزيد", icon: "more", bottom: true, mobileOnly: true });
    return items;
  }

  #build() {
    const s = this.#app.store;
    const items = this.navItems();
    const navLink = (it, cls) => {
      const label = cls === "sidebar" ? it.sideLabel ?? it.label : it.label;
      const a = h("a", { class: `${cls}__link ${it.mobileOnly ? "mobile-only" : ""} ${it.accent && cls === "bottombar" ? "bottombar__link--accent" : ""}`, href: "#" + it.path, attrs: { "data-path": it.path } },
        cls === "bottombar" ? h("span", { class: "bottombar__ico" }, icon(it.icon, 22)) : icon(it.icon, 22),
        h("span", { class: `${cls}__label`, text: label }));
      this.#navLinks.push(a);
      return a;
    };

    const brand = h("div", { class: "sidebar__brand" },
      this.#brandImg = h("img", { class: "brand-logo", src: "icons/favicon.svg", alt: "", width: 36, height: 36 }),
      h("div", { class: "sidebar__brand-text" },
        h("strong", { text: "عدّاد" }),
        h("span", { class: "sidebar__company", text: s.state.company?.name ?? (s.isPlatform ? "مطوّر المنصة" : "") })));

    const user = h("div", { class: "sidebar__user" },
      h("div", { class: "avatar", text: (s.profile?.full_name || s.profile?.username || "؟").trim().charAt(0) }),
      h("div", { class: "sidebar__user-text" },
        h("strong", { text: s.profile?.full_name || s.profile?.username }),
        h("span", { text: { platform_admin: "مطوّر المنصة", company_admin: "مدير", staff: "موظف" }[s.profile?.role] })),
      h("button", { class: "icon-btn", attrs: { title: "تسجيل الخروج", "aria-label": "تسجيل الخروج" }, on: { click: () => this.#app.logout() } }, icon("logout", 20)));

    const sidebar = h("aside", { class: "sidebar" }, brand,
      h("nav", { class: "sidebar__nav" }, items.filter((i) => !i.mobileOnly).map((it) => navLink(it, "sidebar"))),
      h("div", { class: "sidebar__foot" },
        installButton({ cls: "sidebar__link", label: "تثبيت التطبيق", labelCls: "sidebar__label", iconSize: 22 }),
        this.#themeBtn = h("button", { class: "sidebar__link", on: { click: () => this.#app.toggleTheme() } }),
        user));

    const bottomItems = items.filter((i) => i.bottom);
    // الدائرة اللي بتنزلق للقسم المضغوط (حركة بس عند الضغط، قرار 2/12)
    this.#puck = h("span", { class: "bottombar__puck", attrs: { "aria-hidden": "true" }, hidden: true });
    const bottom = this.#bottom = h("nav", { class: "bottombar" }, this.#puck, bottomItems.map((it) => navLink(it, "bottombar")));
    addEventListener("resize", () => this.#placePuck(false));

    this.#title = h("h1", { class: "topbar__title" });
    this.#sync = h("button", { class: "sync-badge", on: { click: () => this.#app.router.go("/outbox") } });
    this.#bell = h("a", { class: "icon-btn topbar__bell", href: "#/notifications", attrs: { "aria-label": "الإشعارات" } }, icon("bell", 22), h("span", { class: "dot" }));
    const topbar = h("header", { class: "topbar" },
      this.#topLogo = h("img", { class: "topbar__logo brand-logo", src: "icons/favicon.svg", alt: "", width: 30, height: 30 }),
      this.#title,
      h("div", { class: "topbar__actions" }, this.#sync, s.isAdmin && this.#bell));

    this.#banner = h("div", { class: "banner", hidden: true });
    this.#main = h("main", { class: "main", attrs: { id: "main" } });

    this.#el = h("div", { class: "shell" },
      sidebar, h("div", { class: "shell__content" }, topbar, this.#banner, this.#main), bottom);
    this.#refreshChrome();
    this.#refreshSync();
    this.#drawTheme();
    document.addEventListener("themechange", this.#onTheme);
  }

  /** زر الوضع: أيقونة ونص الوضع اللي رح ينتقل إله */
  #drawTheme() {
    const dark = this.#app.isDark;
    mount(this.#themeBtn, icon(dark ? "sun" : "moon", 22), h("span", { class: "sidebar__label", text: dark ? "الوضع الفاتح" : "الوضع الداكن" }));
    this.#themeBtn.setAttribute("aria-label", dark ? "التبديل إلى الوضع الفاتح" : "التبديل إلى الوضع الداكن");
  }

  setView(view, title) {
    this.#view?.destroy?.();
    this.#view = view;
    this.#title.textContent = title ?? "";
    document.title = title ? `${title} · عدّاد` : "عدّاد";
    const path = this.#app.router.path.split("?")[0];
    for (const a of this.#navLinks) {
      const p = a.dataset.path;
      a.classList.toggle("is-active", p === "/" ? path === "/" : path.startsWith(p) || (p === "/customers" && path.startsWith("/customer/")));
    }
    this.#placePuck(true);
    this.#main.scrollTop = 0;
    window.scrollTo(0, 0);
    mount(this.#main, view.element ?? view.render());
  }

  /** الدائرة تحت أيقونة القسم المفتوح: بتنزلق لعنده (بدون حركة أول مرة وعند تغيير المقاس) */
  #placePuck(animate) {
    const puck = this.#puck, bar = this.#bottom;
    if (!puck || !bar) return;
    const link = bar.querySelector(".bottombar__link.is-active");
    if (!link || !bar.offsetWidth) { puck.hidden = true; return; }
    const first = puck.hidden;
    puck.hidden = false;
    puck.classList.toggle("is-reading", link.classList.contains("bottombar__link--accent"));
    if (first || !animate) puck.classList.add("no-anim");
    puck.style.transform = `translateX(${Math.round(link.offsetLeft + link.offsetWidth / 2)}px) translateX(-50%)`;
    if (first || !animate) { void puck.offsetWidth; puck.classList.remove("no-anim"); }
  }

  #refreshChrome() {
    const s = this.#app.store;
    // شعار الشركة إذا موجود، وإلا شعار عدّاد
    const logo = s.state.company?.logo || "icons/favicon.svg";
    for (const img of [this.#brandImg, this.#topLogo]) if (img && img.getAttribute("src") !== logo) img.src = logo;
    this.#bell?.classList.toggle("has-dot", s.state.unread > 0);
    const c = s.state.company;
    const msgs = [];
    if (c && !s.writable) msgs.push({ cls: "danger", text: "انتهى الاشتراك، والنظام متاح للاطلاع فقط (العرض والتصدير). يُرجى التواصل مع مطوّر المنصة لتجديد الاشتراك." });
    else if (c?.expires_at) {
      const days = Math.ceil((new Date(c.expires_at) - new Date()) / 86400000);
      if (days <= 7 && s.isAdmin) msgs.push({ cls: "warn", text: `ينتهي الاشتراك بعد ${days} يوم (${Fmt.date(c.expires_at)}).` });
    }
    if (c && s.isAdmin) {
      const used = s.state.customers.filter((x) => x.status !== "archived").length;
      if (used >= c.max_customers * 0.9) msgs.push({ cls: "warn", text: `تم استخدام ${used} من ${c.max_customers} مشترك في باقتك.` + (used >= c.max_customers ? " بلغت الحد الأقصى، ولا يمكن إضافة مشتركين جدد." : "") });
    }
    if (!msgs.length) { this.#banner.hidden = true; return; }
    this.#banner.hidden = false;
    this.#banner.className = `banner banner--${msgs[0].cls}`;
    mount(this.#banner, icon("alert", 18), h("span", { text: msgs.map((m) => m.text).join(" ") }));
  }

  #refreshSync() {
    const { outbox, store } = this.#app;
    const n = outbox.pendingCount;
    const failed = outbox.failedCount;
    const online = store.state.online;
    let cls = "ok", text = "تمت المزامنة", ic = "cloud";
    if (failed) { cls = "danger"; text = `${failed} فشلت`; ic = "alert"; }
    else if (n) { cls = "warn"; text = `${n} قيد الانتظار`; ic = "refresh"; }
    else if (!online) { cls = "off"; text = "غير متصل"; ic = "wifiOff"; }
    this.#sync.className = `sync-badge sync-badge--${cls} ${outbox.syncing ? "is-syncing" : ""}`;
    mount(this.#sync, icon(ic, 16), h("span", { text }));
    this.#sync.setAttribute("aria-label", `حالة المزامنة: ${text}`);
  }

  destroy() {
    document.removeEventListener("themechange", this.#onTheme);
    this.#view?.destroy?.();
    clear(this.#el);
  }
}
