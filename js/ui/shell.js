// الهيكل العام: قائمة جانبية (كمبيوتر)، شريط ضيق (آيباد)، شريط سفلي + زر عائم (جوال)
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
  #fab;
  #banner;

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
    items.push({ path: "/round", label: "القراءات", icon: "gauge", bottom: !s.isAdmin });
    if (s.isAdmin || s.can("customers") || s.can("payments")) items.push({ path: "/customers", label: "الزبائن", icon: "users", bottom: true });
    if (s.isAdmin) {
      items.push({ path: "/messages", label: "الرسائل", icon: "message", bottom: true });
      items.push({ path: "/cashbox", label: "الصندوق", icon: "wallet" });
      items.push({ path: "/reports", label: "التقارير", icon: "chart" });
      items.push({ path: "/staff", label: "الموظفين", icon: "userPlus" });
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
      const a = h("a", { class: `${cls}__link ${it.mobileOnly ? "mobile-only" : ""}`, href: "#" + it.path, attrs: { "data-path": it.path } },
        icon(it.icon, 22), h("span", { class: `${cls}__label`, text: it.label }));
      this.#navLinks.push(a);
      return a;
    };

    const brand = h("div", { class: "sidebar__brand" },
      h("img", { src: "icons/favicon.svg", alt: "", width: 36, height: 36 }),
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
        h("button", { class: "sidebar__link", on: { click: () => this.#app.toggleTheme() } }, icon("moon", 22), h("span", { class: "sidebar__label", text: "الوضع الداكن" })),
        user));

    const bottomItems = items.filter((i) => i.bottom);
    const bottom = h("nav", { class: "bottombar" }, bottomItems.map((it) => navLink(it, "bottombar")));

    this.#title = h("h1", { class: "topbar__title" });
    this.#sync = h("button", { class: "sync-badge", on: { click: () => this.#app.router.go("/outbox") } });
    this.#bell = h("a", { class: "icon-btn topbar__bell", href: "#/notifications", attrs: { "aria-label": "الإشعارات" } }, icon("bell", 22), h("span", { class: "dot" }));
    const topbar = h("header", { class: "topbar" },
      h("img", { class: "topbar__logo", src: "icons/favicon.svg", alt: "", width: 30, height: 30 }),
      this.#title,
      h("div", { class: "topbar__actions" }, this.#sync, s.isAdmin && this.#bell));

    this.#banner = h("div", { class: "banner", hidden: true });
    this.#main = h("main", { class: "main", attrs: { id: "main" } });
    this.#fab = (s.isAdmin || s.can("readings")) && !s.isPlatform
      ? h("a", { class: "fab", href: "#/round" }, icon("plus", 24), h("span", { text: "قراءة" }))
      : null;

    this.#el = h("div", { class: `shell ${bottomItems.length >= 5 ? "shell--fab-center" : ""}` },
      sidebar, h("div", { class: "shell__content" }, topbar, this.#banner, this.#main), bottom, this.#fab);
    this.#refreshChrome();
    this.#refreshSync();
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
    this.#fab?.classList.toggle("is-hidden", path.startsWith("/round"));
    this.#main.scrollTop = 0;
    window.scrollTo(0, 0);
    mount(this.#main, view.element ?? view.render());
  }

  #refreshChrome() {
    const s = this.#app.store;
    this.#bell?.classList.toggle("has-dot", s.state.unread > 0);
    const c = s.state.company;
    const msgs = [];
    if (c && !s.writable) msgs.push({ cls: "danger", text: "انتهى الاشتراك: النظام للقراءة فقط (بتقدر تشوف وتصدّر). تواصل مع مطوّر المنصة للتجديد." });
    else if (c?.expires_at) {
      const days = Math.ceil((new Date(c.expires_at) - new Date()) / 86400000);
      if (days <= 7 && s.isAdmin) msgs.push({ cls: "warn", text: `الاشتراك بينتهي بعد ${days} يوم (${Fmt.date(c.expires_at)}).` });
    }
    if (c && s.isAdmin) {
      const used = s.state.customers.filter((x) => x.status !== "archived").length;
      if (used >= c.max_customers * 0.9) msgs.push({ cls: "warn", text: `استخدمت ${used} من ${c.max_customers} مشترك بباقتك.` + (used >= c.max_customers ? " وصلت للحد، ما بتقدر تضيف أكثر." : "") });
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
    let cls = "ok", text = "متزامن", ic = "cloud";
    if (failed) { cls = "danger"; text = `${failed} فشلت`; ic = "alert"; }
    else if (n) { cls = "warn"; text = `${n} بالانتظار`; ic = "refresh"; }
    else if (!online) { cls = "off"; text = "بدون نت"; ic = "wifiOff"; }
    this.#sync.className = `sync-badge sync-badge--${cls} ${outbox.syncing ? "is-syncing" : ""}`;
    mount(this.#sync, icon(ic, 16), h("span", { text }));
    this.#sync.setAttribute("aria-label", `حالة المزامنة: ${text}`);
  }

  destroy() {
    this.#view?.destroy?.();
    clear(this.#el);
  }
}
