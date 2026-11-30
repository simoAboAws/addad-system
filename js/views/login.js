// شاشة الدخول (G3 2-ز، G4): جهاز جديد = شعار «عدّاد»؛ جهاز يعرف الشركة = شعارها واسمها بارزان و«بواسطة عدّاد» بالذيل.
// خطأ واحد فوق الزر دون كشف أي الحقلين. بدون اتصال: الزر معطّل مع السبب. التركيز الأول على «اسم المستخدم».
import { installButton } from "../core/install.js";
import { h, icon, mount } from "../core/dom.js";
import { busy } from "../ui/components.js";
import { signature } from "../ui/shell.js";
import { BrandCache } from "../core/brand.js";

export class LoginView {
  #app;
  #onSuccess;
  #root;
  #error;
  #btn;
  #why;
  #onNet = () => this.#netState();

  constructor(app, onSuccess) {
    this.#app = app;
    this.#onSuccess = onSuccess;
  }

  render() {
    this.#root = h("main", { class: "login", attrs: { "aria-labelledby": "login-title" } });
    this.#draw();
    window.addEventListener("online", this.#onNet);
    window.addEventListener("offline", this.#onNet);
    return this.#root;
  }

  #draw() {
    const brand = BrandCache.read();
    const user = h("input", {
      class: "input num", name: "username", id: "login-user",
      attrs: { type: "text", autocomplete: "username", autocapitalize: "none", autocorrect: "off", spellcheck: "false", required: true, dir: "ltr", enterkeyhint: "next" },
    });
    const pass = h("input", {
      class: "input", name: "password", id: "login-pass",
      attrs: { type: "password", autocomplete: "current-password", required: true, dir: "ltr", enterkeyhint: "go" },
    });
    const eye = h("button", { class: "login__eye", type: "button", attrs: { "aria-label": "إظهار كلمة المرور", "aria-pressed": "false", "aria-controls": "login-pass" } }, icon("g-eye", 24));
    eye.addEventListener("click", () => {
      const show = pass.type === "password";
      pass.type = show ? "text" : "password";
      eye.setAttribute("aria-pressed", String(show));
      eye.setAttribute("aria-label", show ? "إخفاء كلمة المرور" : "إظهار كلمة المرور");
      mount(eye, icon(show ? "g-eye-off" : "g-eye", 24));
    });
    const clear = () => { this.#error.hidden = true; user.removeAttribute("aria-invalid"); pass.removeAttribute("aria-invalid"); };
    user.addEventListener("input", clear);
    pass.addEventListener("input", clear);

    this.#error = h("p", { class: "login__error", attrs: { role: "alert", id: "login-error" }, hidden: true });
    this.#btn = h("button", { class: "btn btn--primary login__submit", type: "submit", text: "تسجيل الدخول" });
    this.#why = h("p", { class: "login__why", hidden: true, text: "تسجيل الدخول يتطلب اتصالاً بالإنترنت." });

    const form = h("form", { class: "login__form", attrs: { novalidate: true, "aria-describedby": "login-error" } },
      h("div", { class: "field" }, h("label", { class: "field__label", attrs: { for: "login-user" }, text: "اسم المستخدم" }), user),
      h("div", { class: "field" }, h("label", { class: "field__label", attrs: { for: "login-pass" }, text: "كلمة المرور" }), h("div", { class: "login__pass" }, pass, eye)),
      this.#error, this.#btn, this.#why);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!user.value.trim() || !pass.value) { this.#fail("يُرجى إدخال اسم المستخدم وكلمة المرور.", !user.value.trim() ? user : pass); return; }
      if (navigator.onLine === false) { this.#netState(); return; }
      busy(this.#btn, async () => {
        try {
          const session = await this.#app.api.signIn(user.value.trim(), pass.value);
          this.#destroy();
          await this.#onSuccess(session, null);
        } catch (err) {
          this.#fail(err.network ? "تعذّر الاتصال بالخادم. تحقّق من الإنترنت ثم حاول مرة أخرى." : err.message, null);
        }
      });
    });

    // الهوية: الشركة إذا الجهاز بيعرفها، وإلا «عدّاد»
    const head = brand
      ? h("div", { class: "login__company" },
        brand.logo && h("span", { class: "brand-frame brand-frame--72" }, h("img", { src: brand.logo, alt: "" })),
        h("p", { class: "login__company-name", text: brand.name }),
        h("button", { class: "btn btn--text login__not", type: "button", text: "ليست شركتك؟", on: { click: () => { BrandCache.clear(); this.#draw(); } } }))
      : h("div", { class: "login__brand" }, h("img", { src: "icons/mark.svg", alt: "", width: 48, height: 48 }), h("p", { class: "login__wordmark", text: "عدّاد" }));

    mount(this.#root,
      h("div", { class: "login__col" },
        head,
        h("h1", { class: "login__title", attrs: { id: "login-title" }, text: "تسجيل الدخول" }),
        form,
        installButton({ cls: "btn btn--text login__install" }),
        h("p", { class: "login__foot", text: "تُنشأ الحسابات من قِبل مدير الشركة. إذا نسيت كلمة المرور، تواصل مع المدير." }),
        brand && signature()));
    this.#netState();
    // التركيز الأول على «اسم المستخدم» (G3 2-ز)
    requestAnimationFrame(() => { if (user.isConnected) user.focus({ preventScroll: true }); });
  }

  /** بدون اتصال وبلا جلسة: الزر معطّل والسبب ظاهر (لا يُخفى) */
  #netState() {
    if (!this.#btn) return;
    const off = navigator.onLine === false;
    this.#btn.disabled = off;
    this.#btn.setAttribute("aria-describedby", off ? "login-why" : "");
    this.#why.id = "login-why";
    this.#why.hidden = !off;
  }

  #fail(msg, field) {
    mount(this.#error, icon("st-lt", 18), h("span", { text: msg }));
    this.#error.hidden = false;
    if (field) { field.setAttribute("aria-invalid", "true"); field.focus(); }
    navigator.vibrate?.([30, 40, 30]);
  }

  #destroy() {
    window.removeEventListener("online", this.#onNet);
    window.removeEventListener("offline", this.#onNet);
  }
}
