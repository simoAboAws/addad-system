// مكوّنات الواجهة المشتركة: تنبيهات، نوافذ، نماذج، لوحة أرقام
import { h, icon, clear } from "../core/dom.js";
import { Fmt } from "../core/format.js";

// ---------- Toast ----------
export class Toast {
  static show(text, { type = "info", timeout = 3500, action = null } = {}) {
    const host = document.getElementById("toasts");
    const el = h("div", { class: `toast toast--${type}`, attrs: { role: "status" } },
      h("span", { class: "toast__text", text }),
      action && h("button", { class: "toast__action", text: action.label, on: { click: () => { action.run(); el.remove(); } } }));
    host.append(el);
    // ما بنخلي أكثر من تنبيهين فوق بعض
    const all = [...host.children];
    all.slice(0, Math.max(0, all.length - 2)).forEach((t) => t.remove());
    requestAnimationFrame(() => el.classList.add("is-in"));
    if (timeout) setTimeout(() => { el.classList.remove("is-in"); setTimeout(() => el.remove(), 300); }, timeout);
    return el;
  }
  static ok(t) { return Toast.show(t, { type: "ok" }); }
  static error(t) { return Toast.show(t, { type: "error", timeout: 6000 }); }
}

// ---------- Modal / Bottom sheet ----------
export class Modal {
  #el;
  #resolve;
  #onClose;

  constructor({ title, body, footer = null, size = "md", onClose = null, dismissible = true }) {
    this.#onClose = onClose;
    const closeBtn = dismissible && h("button", { class: "icon-btn", attrs: { "aria-label": "إغلاق" }, on: { click: () => this.close() } }, icon("x"));
    this.#el = h("div", { class: "modal", attrs: { role: "dialog", "aria-modal": "true" } },
      h("div", { class: "modal__backdrop", on: { click: () => dismissible && this.close() } }),
      h("div", { class: `modal__panel modal__panel--${size}` },
        h("div", { class: "modal__head" }, h("h2", { class: "modal__title", text: title }), closeBtn),
        h("div", { class: "modal__body" }, body),
        footer && h("div", { class: "modal__foot" }, footer)));
    this.#keyHandler = (e) => { if (e.key === "Escape" && dismissible) this.close(); };
  }

  #keyHandler;

  open() {
    document.body.append(this.#el);
    document.body.classList.add("has-modal");
    document.addEventListener("keydown", this.#keyHandler);
    requestAnimationFrame(() => this.#el.classList.add("is-open"));
    const first = this.#el.querySelector("input:not([readonly]), select, textarea");
    if (first && window.matchMedia("(min-width: 768px)").matches) setTimeout(() => first.focus(), 50);
    return new Promise((r) => { this.#resolve = r; });
  }

  close(value = null) {
    document.removeEventListener("keydown", this.#keyHandler);
    this.#el.classList.remove("is-open");
    setTimeout(() => {
      this.#el.remove();
      if (!document.querySelector(".modal")) document.body.classList.remove("has-modal");
    }, 200);
    this.#onClose?.(value);
    this.#resolve?.(value);
  }

  get element() { return this.#el; }

  static confirm({ title, text, confirmText = "تأكيد", cancelText = "إلغاء", danger = false, details = null }) {
    let m;
    const body = h("div", { class: "stack" }, text && h("p", { class: "muted", text }), details);
    const footer = [
      h("button", { class: "btn btn--ghost", text: cancelText, on: { click: () => m.close(false) } }),
      h("button", { class: `btn ${danger ? "btn--danger" : "btn--primary"}`, text: confirmText, on: { click: () => m.close(true) } }),
    ];
    m = new Modal({ title, body, footer, size: "sm" });
    return m.open();
  }

  /** نافذة بسؤال نصي (مثلاً سبب إجباري) */
  static prompt({ title, label, placeholder = "", required = true, confirmText = "حفظ", multiline = false }) {
    let m;
    const input = multiline
      ? h("textarea", { class: "input", attrs: { rows: 3, placeholder } })
      : h("input", { class: "input", attrs: { type: "text", placeholder } });
    const err = h("p", { class: "field__error" });
    const submit = () => {
      const v = input.value.trim();
      if (required && !v) { err.textContent = "هذا الحقل مطلوب"; input.focus(); return; }
      m.close(v);
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !multiline) submit(); });
    m = new Modal({
      title, size: "sm",
      body: h("label", { class: "field" }, h("span", { class: "field__label", text: label }), input, err),
      footer: [
        h("button", { class: "btn btn--ghost", text: "إلغاء", on: { click: () => m.close(null) } }),
        h("button", { class: "btn btn--primary", text: confirmText, on: { click: submit } }),
      ],
    });
    return m.open();
  }
}

// ---------- حقول النماذج ----------
export function field(label, input, { hint = null, error = null, cls = "" } = {}) {
  return h("label", { class: `field ${cls}` },
    h("span", { class: "field__label", text: label }),
    input,
    hint && h("span", { class: "field__hint", text: hint }),
    error);
}

export function input({ name, type = "text", value = "", placeholder = "", required = false, inputmode = null, step = null, min = null, autocomplete = "off", dir = null, maxlength = null }) {
  return h("input", {
    class: "input", name,
    attrs: { type, placeholder, required, inputmode, step, min, autocomplete, dir, maxlength },
    value: value ?? "",
  });
}

export function select(name, options, value) {
  return h("select", { class: "input", name },
    options.map(([v, label]) => h("option", { value: v, text: label, selected: String(v) === String(value) })));
}

export function toggle(name, checked, label) {
  return h("label", { class: "toggle" },
    h("input", { attrs: { type: "checkbox" }, name, checked: !!checked }),
    h("span", { class: "toggle__track" }, h("span", { class: "toggle__thumb" })),
    h("span", { class: "toggle__label", text: label }));
}

export function formData(form) {
  const out = {};
  for (const el of form.querySelectorAll("input[name], select[name], textarea[name]")) {
    if (el.type === "checkbox") out[el.name] = el.checked;
    else if (el.type === "radio") { if (el.checked) out[el.name] = el.value; }
    else out[el.name] = el.value.trim();
  }
  return out;
}

/** زر مع حالة تحميل */
export async function busy(btn, fn) {
  if (btn.disabled) return;
  const label = btn.textContent;
  btn.disabled = true;
  btn.classList.add("is-busy");
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.classList.remove("is-busy");
    if (!btn.firstElementChild) btn.textContent = label;
  }
}

// ---------- لوحة أرقام كبيرة ----------
export class NumPad {
  #value = "";
  #onChange;
  #el;
  #maxDecimals;

  constructor({ onChange, onEnter = null, maxDecimals = 2 }) {
    this.#onChange = onChange;
    this.#maxDecimals = maxDecimals;
    const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"];
    this.#el = h("div", { class: "numpad", attrs: { role: "group", "aria-label": "لوحة الأرقام" } },
      keys.map((k) => h("button", {
        class: `numpad__key ${k === "⌫" ? "numpad__key--del" : ""}`, type: "button",
        attrs: { "aria-label": k === "⌫" ? "مسح" : k },
        on: { click: () => this.press(k) },
      }, k === "⌫" ? icon("backspace", 26) : k)));
    this.#keyHandler = (e) => {
      if (e.target.closest?.("input, textarea, select") || document.querySelector(".modal")) return;
      if (/^[0-9]$/.test(e.key)) this.press(e.key);
      else if (e.key === "." || e.key === ",") this.press(".");
      else if (e.key === "Backspace") this.press("⌫");
      else if (e.key === "Enter" && onEnter) onEnter();
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", this.#keyHandler);
  }

  #keyHandler;

  get element() { return this.#el; }
  get value() { return this.#value; }

  set(v) {
    this.#value = v === null || v === undefined ? "" : String(v);
    this.#onChange(this.#value);
  }

  press(k) {
    let v = this.#value;
    if (k === "⌫") v = v.slice(0, -1);
    else if (k === ".") { if (!v.includes(".")) v = (v || "0") + "."; }
    else {
      const dec = v.split(".")[1];
      if (dec !== undefined && dec.length >= this.#maxDecimals) return;
      if (v.replace(".", "").length >= 9) return;
      v = v === "0" ? k : v + k;
    }
    this.#value = v;
    navigator.vibrate?.(8);
    this.#onChange(v);
  }

  destroy() {
    document.removeEventListener("keydown", this.#keyHandler);
  }
}

// ---------- عناصر عرض صغيرة ----------
export const PAY_STATUS = {
  paid: { label: "مسدَّد", cls: "ok" },
  partial: { label: "مسدَّد جزئياً", cls: "warn" },
  late: { label: "متأخر عن السداد", cls: "danger" },
  due: { label: "مستحق", cls: "info" },
};

export const COMPLIANCE = {
  good: { label: "ملتزم بالسداد" },
  medium: { label: "يتأخر أحياناً" },
  bad: { label: "متعثر" },
};

/** نقطة ملوّنة لدرجة الالتزام (بدل الإيموجي)، مع النص أو بدونه */
export function complianceMark(key, { withLabel = true } = {}) {
  const comp = COMPLIANCE[key];
  if (!comp) return null;
  return h("span", { class: `compliance compliance--${key}`, attrs: withLabel ? null : { title: comp.label, "aria-label": comp.label, role: "img" } },
    h("span", { class: "compliance__dot", attrs: { "aria-hidden": "true" } }),
    withLabel && h("span", { text: comp.label }));
}

export const METHODS = { cash: "نقدي", jawwal_pay: "جوال باي", palpay: "بال باي" };

export function badge(text, cls = "") {
  return h("span", { class: `badge badge--${cls}`, text });
}

export function statusBadge(c) {
  if (c.status === "disconnected") return badge("مفصول", "dark");
  if (c.status === "archived") return badge("مؤرشف", "muted");
  const s = PAY_STATUS[c.pay_status] ?? PAY_STATUS.due;
  return badge(s.label, s.cls);
}

/** حالة فاضية: أيقونة بدائرة + جملة + زر إجراء (اختياري) */
export function emptyState(text, iconName = "list", action = null) {
  return h("div", { class: "empty" }, h("span", { class: "empty__icon" }, icon(iconName, 26)), h("p", { text }), action);
}

/** هيكل تحميل بلمعة بدل الدائرة اللي بتلف (نفس شكل القوائم تقريباً) */
export function skeleton(rows = 3) {
  return h("div", { class: "skeleton", attrs: { role: "status", "aria-busy": "true", "aria-label": "جارٍ التحميل" } },
    Array.from({ length: rows }, () => h("div", { class: "skeleton__row" },
      h("span", { class: "skeleton__line skeleton__line--title" }), h("span", { class: "skeleton__pill" }),
      h("span", { class: "skeleton__line skeleton__line--sub" }))));
}

/** التحميل الافتراضي بكل الشاشات صار هيكل بلمعة */
export function spinner() {
  return skeleton();
}

/** حالة خطأ أنيقة جوّا القسم نفسه (الصفحة بتضل شغّالة)، مع زر إعادة المحاولة */
export function errorState(err, retry = null, offlineText = "تتطلب هذه الصفحة اتصالاً بالإنترنت") {
  const offline = !!err?.network;
  return h("div", { class: `error-state ${offline ? "error-state--offline" : ""}`, attrs: { role: "alert" } },
    h("span", { class: "error-state__icon" }, icon(offline ? "wifiOff" : "alert", 24)),
    h("strong", { text: offline ? "لا يوجد اتصال بالإنترنت" : "تعذّر تحميل البيانات" }),
    h("p", { text: offline ? `${offlineText}. ستُحدَّث البيانات تلقائياً عند عودة الاتصال.` : err?.message ?? String(err) }),
    retry && h("button", { class: "btn btn--ghost btn--sm", type: "button", on: { click: retry } }, icon("refresh", 16), h("span", { text: "إعادة المحاولة" })));
}

export function balanceText(balance) {
  const b = Number(balance);
  if (b > 0) return h("span", { class: "amount amount--debt", text: Fmt.money(b) });
  if (b < 0) return h("span", { class: "amount amount--credit", text: `${Fmt.money(-b)} رصيد دائن` });
  return h("span", { class: "amount amount--zero", text: "0 ₪" });
}

export function sectionTitle(text, extra = null) {
  return h("div", { class: "section-title" }, h("h3", {}, text), extra);
}

export function setLoading(container) {
  clear(container).append(h("div", { class: "center-pad" }, spinner()));
}
