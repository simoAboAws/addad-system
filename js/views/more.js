// «المزيد» (G2 §3): مجموعات المال / الإدارة / الجهاز / الحساب، وفي الذيل توقيع «بواسطة عدّاد» مع رقم الإصدار
import { h, icon } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { installButton } from "../core/install.js";
import { openOffSync } from "./offsync.js";
import { signature, ROLE_LABEL } from "../ui/shell.js";

export class MoreView {
  #el;
  #app;

  constructor(app) {
    this.#app = app;
    const s = app.store;
    const groups = app.shell.navGroups().filter((g) => g.key !== "daily");
    const row = (inner) => h("li", {}, inner);
    const link = (path, label, ic) => row(h("a", { class: "menu-item", href: "#" + path }, icon(ic, 24), h("span", { text: label }), icon("g-chev", 16, "menu-item__chev")));
    const section = (title, ...items) => h("section", { class: "menu-group", attrs: { "aria-label": title } },
      h("h2", { class: "menu-group__title", text: title }), h("ul", { class: "menu" }, items));
    const c = s.state.company;
    const version = document.querySelector('meta[name="app-version"]')?.content?.replace(/^addad-/, "") ?? "";

    this.#el = h("div", { class: "page more" },
      groups.map((g) => section(g.title, g.items.map((i) => link(i.path, i.label, i.icon)))),
      section("الجهاز",
        !s.isPlatform && link("/outbox", "المزامنة", "g-sync"),
        !s.isPlatform && row(h("button", { class: "menu-item", type: "button", on: { click: () => openOffSync(app) } },
          icon("zap", 24), h("span", { text: "نقل البيانات بين الأجهزة دون إنترنت" }), icon("g-chev", 16, "menu-item__chev"))),
        row(installButton({ cls: "menu-item", label: "تثبيت التطبيق", iconSize: 24 })),
        row(this.#themeChoice())),
      h("section", { class: "menu-group menu-group--account", attrs: { "aria-label": "الحساب" } },
        h("h2", { class: "menu-group__title", text: "الحساب" }),
        h("p", { class: "account-line" },
          h("strong", { text: s.profile?.full_name || s.profile?.username }),
          h("span", { class: "account-line__meta" }, ROLE_LABEL[s.profile?.role] ?? "", " · ", h("span", { class: "num", text: s.profile?.username ?? "" })),
          c?.expires_at && h("span", { class: "account-line__meta" }, "الاشتراك حتى ", h("span", { class: "num", text: Fmt.date(c.expires_at) })),
          s.state.lastSync && h("span", { class: "account-line__meta" }, "آخر مزامنة: ", h("span", { class: "num", text: Fmt.dateTime(s.state.lastSync) }))),
        h("ul", { class: "menu" },
          row(h("button", { class: "menu-item menu-item--danger", type: "button", on: { click: () => app.logout() } }, icon("logout", 24), h("span", { text: "تسجيل الخروج" }))))),
      signature(version));
  }

  /** «المظهر»: فاتح / داكن كمجموعة اختيار واحدة تُدار بالأسهم (G3 3-د) */
  #themeChoice() {
    const app = this.#app;
    const opts = [["light", "فاتح"], ["dark", "داكن"]];
    const btns = opts.map(([v, label]) => h("button", {
      class: "seg__opt", type: "button", text: label,
      attrs: { role: "radio", "data-value": v },
      on: { click: () => pick(v) },
    }));
    const draw = () => {
      const cur = app.isDark ? "dark" : "light";
      for (const b of btns) {
        const on = b.dataset.value === cur;
        b.setAttribute("aria-checked", String(on));
        b.tabIndex = on ? 0 : -1;
      }
    };
    const pick = (v) => { if ((v === "dark") !== app.isDark) app.toggleTheme(); setTimeout(draw, 0); };
    const group = h("div", { class: "seg", attrs: { role: "radiogroup", "aria-labelledby": "more-theme" },
      on: { keydown: (e) => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
        e.preventDefault();
        const i = btns.indexOf(document.activeElement);
        const next = btns[(i + 1) % btns.length];
        next.focus(); pick(next.dataset.value);
      } } }, btns);
    draw();
    return h("div", { class: "menu-item menu-item--static" }, icon("g-thm", 24), h("span", { attrs: { id: "more-theme" }, text: "المظهر" }), group);
  }

  get element() { return this.#el; }
}
