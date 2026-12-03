// «المزيد» على الجوال: باقي الأقسام، الوضع الداكن، الخروج
import { h, icon } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { installButton } from "../core/install.js";
import { openOffSync } from "./offsync.js";
import { openWhatsNew, guideLabel } from "./whatsnew.js";

export class MoreView {
  #el;

  constructor(app) {
    const s = app.store;
    const items = app.shell.navItems().filter((i) => !i.bottom && !i.mobileOnly);
    const link = (path, label, ic) => h("a", { class: "menu-item", href: "#" + path }, icon(ic, 22), h("span", { text: label }), icon("chevronLeft", 18, "menu-item__chev"));
    const c = s.state.company;
    this.#el = h("div", { class: "page more" },
      h("section", { class: "card profile-card" },
        h("div", { class: "avatar avatar--lg", text: (s.profile?.full_name || s.profile?.username || "؟").charAt(0) }),
        h("div", {},
          h("strong", { text: s.profile?.full_name || s.profile?.username }),
          h("p", { class: "muted ltr", text: `@${s.profile?.username}` }),
          c && h("p", { class: "muted", text: `${c.name}${c.expires_at ? " · الاشتراك حتى " + Fmt.date(c.expires_at) : ""}` }))),
      h("nav", { class: "card menu" },
        items.map((i) => link(i.path, i.label, i.icon)),
        !s.isPlatform && link("/outbox", "المزامنة والعمليات المعلّقة", "refresh"),
        !s.isPlatform && h("button", { class: "menu-item", on: { click: () => openOffSync(app) } }, icon("zap", 22), h("span", { text: "المزامنة دون اتصال بالإنترنت" }), icon("chevronLeft", 18, "menu-item__chev"))),
      h("div", { class: "card menu" },
        !s.isPlatform && h("button", { class: "menu-item", on: { click: () => openWhatsNew(app) } }, icon("star", 22), h("span", { text: guideLabel(app) }), icon("chevronLeft", 18, "menu-item__chev")),
        installButton({ cls: "menu-item menu-item--install", label: "تثبيت التطبيق على جهازك", iconSize: 22 }),
        h("button", { class: "menu-item", on: { click: () => app.toggleTheme() } }, icon("moon", 22), h("span", { text: "الوضع الداكن / الفاتح" })),
        h("button", { class: "menu-item menu-item--danger", on: { click: () => app.logout() } }, icon("logout", 22), h("span", { text: "تسجيل الخروج" }))),
      h("p", { class: "muted small center", text: s.state.lastSync ? `آخر مزامنة: ${Fmt.dateTime(s.state.lastSync)}` : "" }));
  }

  get element() { return this.#el; }
}
