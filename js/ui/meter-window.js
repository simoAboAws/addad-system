// نافذة العدّاد (G4 §4): القراءة بأسطوانات مثل العداد الميكانيكي، والخانة العشرية بلون مميّز، ومؤشر كتابة.
// الأسطوانات تمثيل بصري فقط (aria-hidden)، والقيمة الكاملة نص واحد مقروء لقارئ الشاشة.
// مش <input>: لوحة الأرقام الخاصة هي الإدخال، وحقل حقيقي على الآيفون بيطلّع شريط «تم» فوق اللوحة.
import { h, mount } from "../core/dom.js";

export class MeterWindow {
  #el;
  #drums;
  #sr;
  #label;
  #value = "";

  /** editable: خانة الإدخال بالجولة (تاخد التركيز). غير ذلك: عرض قراءة محفوظة */
  constructor({ label = "القراءة الحالية", editable = true } = {}) {
    this.#label = label;
    this.#drums = h("span", { class: "meter-win__drums", attrs: { "aria-hidden": "true" } });
    this.#sr = h("span", { class: "sr-only" });
    this.#el = h("div", {
      class: `meter-win ${editable ? "meter-win--input" : ""}`,
      attrs: editable ? { role: "textbox", tabindex: "0", "aria-label": label, "aria-readonly": "false" } : { role: "img", "aria-label": label },
    }, this.#drums, this.#sr);
    this.#editable = editable;
    this.set("");
  }

  #editable;

  get element() { return this.#el; }
  get value() { return this.#value; }

  /** قيمة بالأرقام اللاتينية كما انكتبت ("1563.5"، "12."، "") */
  set(value, { warn = false } = {}) {
    this.#value = String(value ?? "");
    const [int, dec] = this.#value.split(".");
    const cells = [...(int ?? "")].map((d) => h("i", { class: "meter-win__cell", text: d }));
    if (this.#value.includes(".")) {
      cells.push(h("i", { class: "meter-win__dot", text: "." }));
      for (const d of dec ?? "") cells.push(h("i", { class: "meter-win__cell meter-win__cell--dec", text: d }));
    }
    if (this.#editable) cells.push(h("i", { class: "meter-win__cell meter-win__cursor" }));
    mount(this.#drums, cells);
    this.#el.classList.toggle("is-warn", !!warn);
    if (warn) this.#el.setAttribute("aria-invalid", "true"); else this.#el.removeAttribute("aria-invalid");
    const spoken = this.#value && this.#value !== "." ? this.#value : "فارغة";
    this.#sr.textContent = spoken;
    if (!this.#editable) this.#el.setAttribute("aria-label", `${this.#label} ${spoken}`);
  }

  /** «دوران» بعد الحفظ (260ms): أرقام القراءة المحفوظة بتطلع خلية لفوق وبتفضى. ما بتأخّر الإدخال */
  rollFrom(prev) {
    if (!prev || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ghost = h("span", { class: "meter-win__drums meter-win__ghost", attrs: { "aria-hidden": "true" } },
      [...prev].map((d) => h("i", { class: d === "." ? "meter-win__dot" : "meter-win__cell", text: d })));
    this.#el.append(ghost);
    ghost.addEventListener("animationend", () => ghost.remove(), { once: true });
    setTimeout(() => ghost.remove(), 600);
  }
}
