// شاشة الدخول: عدّاد مؤشره بيلف مع الكتابة، تيار بيضوي لمبة عند النجاح، و«تماس» عند الخطأ
import { installButton } from "../core/install.js";
import { h, svgEl, icon } from "../core/dom.js";
import { busy } from "../ui/components.js";

export class LoginView {
  #app;
  #onSuccess;
  #needle;
  #scene;
  #error;

  constructor(app, onSuccess) {
    this.#app = app;
    this.#onSuccess = onSuccess;
  }

  #meter() {
    const ticks = [];
    for (let i = 0; i <= 20; i++) {
      const a = (-120 + i * 12) * (Math.PI / 180);
      const r1 = i % 5 === 0 ? 68 : 73, r2 = 80;
      ticks.push(svgEl("line", {
        x1: 100 + r1 * Math.sin(a), y1: 100 - r1 * Math.cos(a), x2: 100 + r2 * Math.sin(a), y2: 100 - r2 * Math.cos(a),
        class: i % 5 === 0 ? "meter__tick meter__tick--major" : "meter__tick",
      }));
    }
    this.#needle = svgEl("g", { class: "meter__needle" },
      svgEl("path", { d: "M100 34 L108 82 L102 82 L106 104 L94 76 L100 76 L96 34 Z", class: "meter__bolt" }));
    return svgEl("svg", { viewBox: "0 0 200 200", class: "meter", "aria-hidden": "true" },
      svgEl("defs", {},
        svgEl("radialGradient", { id: "meterGlow", cx: "50%", cy: "50%", r: "50%" },
          svgEl("stop", { offset: "0%", "stop-color": "#FFB020", "stop-opacity": "0.35" }),
          svgEl("stop", { offset: "100%", "stop-color": "#FFB020", "stop-opacity": "0" }))),
      svgEl("circle", { cx: 100, cy: 100, r: 98, class: "meter__glow", fill: "url(#meterGlow)" }),
      svgEl("circle", { cx: 100, cy: 100, r: 88, class: "meter__ring" }),
      svgEl("path", { d: "M 30.7 140 A 80 80 0 1 1 169.3 140", class: "meter__arc" }),
      ...ticks,
      this.#needle,
      svgEl("circle", { cx: 100, cy: 100, r: 9, class: "meter__hub" }),
      svgEl("text", { x: 100, y: 150, class: "meter__label", "text-anchor": "middle" }, "kWh"));
  }

  #wire() {
    return svgEl("svg", { viewBox: "0 0 320 70", class: "wire", "aria-hidden": "true" },
      svgEl("path", { d: "M20 10 C 20 50, 80 50, 140 40 S 250 20, 270 38", class: "wire__base" }),
      svgEl("path", { d: "M20 10 C 20 50, 80 50, 140 40 S 250 20, 270 38", class: "wire__current" }),
      svgEl("g", { class: "bulb", transform: "translate(270 22)" },
        svgEl("circle", { cx: 16, cy: 16, r: 22, class: "bulb__halo" }),
        svgEl("path", { d: "M16 2a12 12 0 0 0-7 21.7V28h14v-4.3A12 12 0 0 0 16 2z", class: "bulb__glass" }),
        svgEl("path", { d: "M10 31h12M11 35h10", class: "bulb__base" })),
      svgEl("g", { class: "spark", transform: "translate(140 40)" },
        svgEl("path", { d: "M0 -14 L4 -3 L14 -6 L6 2 L12 12 L0 5 L-12 12 L-6 2 L-14 -6 L-4 -3 Z", class: "spark__star" })));
  }

  #turn(len) {
    const deg = Math.min(240, len * 14) - 120;
    this.#needle.style.transform = `rotate(${deg}deg)`;
  }

  render() {
    const user = h("input", {
      class: "input input--ltr", name: "username",
      attrs: { type: "text", autocomplete: "username", autocapitalize: "none", autocorrect: "off", spellcheck: "false", required: true, dir: "ltr", placeholder: "username" },
    });
    const pass = h("input", {
      class: "input input--ltr", name: "password",
      attrs: { type: "password", autocomplete: "current-password", required: true, dir: "ltr", placeholder: "••••••••" },
    });
    const eye = h("button", {
      class: "input-addon", type: "button", attrs: { "aria-label": "إظهار كلمة المرور" },
      on: { click: () => { pass.type = pass.type === "password" ? "text" : "password"; } },
    }, icon("lock", 18));
    const onType = () => { this.#turn(user.value.length + pass.value.length); this.#scene.classList.remove("is-error"); this.#error.textContent = ""; };
    user.addEventListener("input", onType);
    pass.addEventListener("input", onType);

    this.#error = h("p", { class: "login__error", attrs: { role: "alert" } });
    const btn = h("button", { class: "btn btn--primary btn--block btn--lg", type: "submit", text: "تسجيل الدخول" });

    const form = h("form", {
      class: "login__form", attrs: { novalidate: true },
      on: {
        submit: (e) => {
          e.preventDefault();
          if (!user.value.trim() || !pass.value) { this.#fail("يُرجى إدخال اسم المستخدم وكلمة المرور"); return; }
          busy(btn, async () => {
            try {
              const session = await this.#app.api.signIn(user.value.trim(), pass.value);
              this.#scene.classList.add("is-success");
              this.#turn(17);
              // حركة النجاح والتحميل من السيرفر بنفس الوقت (مش ورا بعض)
              await this.#onSuccess(session, new Promise((r) => setTimeout(r, 600)));
            } catch (err) {
              this.#fail(err.message);
            }
          });
        },
      },
    },
    h("label", { class: "field" }, h("span", { class: "field__label", text: "اسم المستخدم" }), user),
    h("label", { class: "field" }, h("span", { class: "field__label", text: "كلمة المرور" }), h("div", { class: "input-wrap" }, pass, eye)),
    this.#error, btn);

    this.#scene = h("div", { class: "login__scene" }, this.#meter(), this.#wire());
    this.#turn(0);

    return h("div", { class: "login" },
      h("div", { class: "login__card" },
        h("div", { class: "login__head" },
          h("h1", { class: "login__title", text: "عدّاد" }),
          h("p", { class: "login__subtitle", text: "منصة إدارة المولدات والمشتركين" })),
        this.#scene,
        form,
        installButton({ cls: "btn btn--ghost btn--block login__install" })),
      h("p", { class: "login__foot", text: "يتم إنشاء الحسابات من قِبل مدير الشركة. في حال نسيان كلمة المرور، يُرجى التواصل مع المدير." }));
  }

  #fail(msg) {
    this.#error.textContent = msg;
    this.#scene.classList.remove("is-error");
    void this.#scene.offsetWidth;
    this.#scene.classList.add("is-error");
    this.#turn(0);
    navigator.vibrate?.([30, 40, 30]);
  }
}
