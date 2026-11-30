// مكوّنات الواجهة المشتركة: تنبيهات، نوافذ، نماذج، لوحة أرقام
import { h, icon, clear, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";

// ---------- الإشعارات (G3 3-أ) ----------
// طابور واحد: إشعار واحد ظاهر، والبقية بالطابور (حد 3، والأقدم بيسقط). نفس المفتاح = تحديث النص والمؤقت بدل التكرار.
// النجاح والمعلومة 4 ثوانٍ، والخطأ بيضل لحد ما يتسكّر. المؤقت بيوقف مع المرور أو التركيز.
// قارئ الشاشة: منطقتان ثابتتان (polite للنجاح، alert للخطأ)، والإشعار ما بياخد التركيز.
// فوق حوار مفتوح: المنطقة بتنتقل لجوّا الحوار (طبقة top layer) وبتظهر فوق حافته العليا.
export class Notices {
  static #queue = [];
  static #current = null; // { key, text, type, timeout, action, el, timer }
  static #region = null;
  static #live = null;

  static #host() {
    if (!Notices.#region) {
      Notices.#region = document.getElementById("toasts") ?? document.body.appendChild(h("div", { id: "toasts" }));
      Notices.#region.className = "toasts";
      Notices.#region.removeAttribute("aria-live");
      Notices.#live = {
        polite: h("div", { class: "sr-only", attrs: { role: "status" } }),
        alert: h("div", { class: "sr-only", attrs: { role: "alert" } }),
      };
      document.body.append(Notices.#live.polite, Notices.#live.alert);
    }
    return Notices.#region;
  }

  /** @returns {HTMLElement|null} عنصر الإشعار الظاهر (أو null إذا انحط بالطابور) */
  static show(text, { type = "info", timeout, action = null, key = null } = {}) {
    Notices.#host();
    const n = { key: key ?? `${type}:${text}`, text, type, action, timeout: timeout ?? (type === "error" ? 0 : 4000) };
    const cur = Notices.#current;
    if (cur && cur.key === n.key) { Object.assign(cur, n); Notices.#draw(cur); return cur.el; }
    const q = Notices.#queue.findIndex((x) => x.key === n.key);
    if (q >= 0) { Notices.#queue[q] = n; return null; }
    if (!cur) { Notices.#present(n); return n.el; }
    Notices.#queue.push(n);
    if (Notices.#queue.length > 3) Notices.#queue.shift();
    // الظاهر مؤقّت: بيكمّل وقته. الظاهر ثابت (خطأ): بيضل لحد ما يتسكّر، إلا إذا انعرض 4 ثوانٍ على الأقل فبيفسح للجديد
    if (!cur.timeout && Date.now() - cur.since >= 4000) Notices.#dismiss(cur);
    return null;
  }

  static ok(t) { return Notices.show(t, { type: "ok" }); }
  static error(t) { return Notices.show(t, { type: "error" }); }

  /** إخفاء إشعار معيّن (مثلاً «جارٍ الإرسال…» بعد ما يخلص) */
  static dismiss(el) {
    if (Notices.#current?.el === el) Notices.#dismiss(Notices.#current);
    else Notices.#queue = Notices.#queue.filter((x) => x.el !== el);
  }

  static #present(n) {
    Notices.#current = n;
    n.since = Date.now();
    n.el = h("div", { class: `toast toast--${n.type}` });
    n.el.addEventListener("pointerenter", () => Notices.#pause(n));
    n.el.addEventListener("pointerleave", () => Notices.#arm(n));
    n.el.addEventListener("focusin", () => Notices.#pause(n));
    n.el.addEventListener("focusout", () => Notices.#arm(n));
    Notices.#region.append(n.el);
    Notices.#draw(n);
    requestAnimationFrame(() => n.el.classList.add("is-in"));
    // مساحة الإشعار الظاهر: المحتوى والعنصر المركّز ما بيختفوا تحته (scroll-padding، WCAG 2.4.11)
    Notices.#reserve(n.el.offsetHeight);
  }

  static #reserve(px) { document.documentElement.style.setProperty("--notice-h", `${Math.round(px)}px`); }

  static #draw(n) {
    const err = n.type === "error";
    n.el.className = `toast toast--${n.type} ${n.el.classList.contains("is-in") ? "is-in" : ""}`;
    mount(n.el,
      icon(err ? "st-lt" : n.type === "ok" ? "st-ok" : n.type === "warn" ? "alert" : "g-bell", 20, "toast__icon"),
      h("span", { class: "toast__text", text: n.text }),
      n.action && h("button", { class: "toast__action", type: "button", text: n.action.label, on: { click: () => { n.action.run(); Notices.#dismiss(n); } } }),
      (err || !n.timeout) && h("button", { class: "toast__close", type: "button", attrs: { "aria-label": "إغلاق الإشعار" }, on: { click: () => Notices.#dismiss(n) } }, icon("g-x", 20)));
    const live = Notices.#live[err ? "alert" : "polite"];
    live.textContent = "";
    setTimeout(() => { live.textContent = n.text; }, 60);
    Notices.#arm(n);
  }

  static #pause(n) { clearTimeout(n.timer); }

  static #arm(n) {
    clearTimeout(n.timer);
    if (n.timeout) n.timer = setTimeout(() => Notices.#dismiss(n), n.timeout);
  }

  static #dismiss(n) {
    clearTimeout(n.timer);
    if (Notices.#current !== n) return;
    Notices.#current = null;
    n.el.classList.remove("is-in");
    setTimeout(() => {
      n.el.remove();
      const next = Notices.#queue.shift();
      if (next) Notices.#present(next); else Notices.#reserve(0);
    }, 160);
  }

  /** المنطقة بتتبع أعلى حوار مفتوح (عشان تضل فوقه)، وإلا بترجع للصفحة */
  static reparent() {
    const region = Notices.#host();
    const top = [...document.querySelectorAll("dialog.modal[open]")].pop()?.querySelector(".modal__panel");
    const target = top ?? document.body;
    if (region.parentElement !== target) target.append(region);
  }
}

/** الاسم القديم: كل الشاشات بتستعمل Toast.show / ok / error */
export { Notices as Toast };

// ---------- الحوار / اللوحة السفلية (على <dialog> الأصلي) ----------
// showModal بيعطي حبس التركيز وEsc وطبقة فوق الكل. الجوال: لوحة من تحت، والآيباد والكمبيوتر: حوار بالنص.
// التركيز: أول حقل (آيباد/كمبيوتر)، أو عنوان الحوار على الجوال (بدون ما تطلع لوحة المفاتيح)، أو «إلغاء» بالخطر.
// عند الإغلاق بيرجع التركيز للزر اللي فتحه. الصنف modal والحالة is-open ثابتين (الاختبارات بتعتمد عليهم).
let dialogSeq = 0;
export class Modal {
  #el;
  #title;
  #resolve;
  #onClose;
  #opener = null;
  #initial = null;
  #closed = false;
  #onViewport = null;

  /**
   * subtitle: سطر تحت العنوان (مثل «حساب 1052 · المستحقات 186.4 ₪»).
   * isDirty: النقر خارج اللوحة ما بيسكّرها إذا تغيّرت القيم (G3 2-و)، والإغلاق بالزر أو Esc بيضل.
   * alert: حوار خطر (role=alertdialog).
   */
  constructor({ title, body, footer = null, size = "md", onClose = null, dismissible = true, subtitle = null, isDirty = null, alert = false }) {
    this.#onClose = onClose;
    const id = `dlg-${++dialogSeq}`;
    const closeBtn = dismissible && h("button", { class: "icon-btn modal__close", type: "button", attrs: { "aria-label": "إغلاق" }, on: { click: () => this.close() } }, icon("g-x", 22));
    this.#title = h("h2", { class: "modal__title", text: title, attrs: { id, tabindex: "-1" } });
    const sub = subtitle && h("p", { class: "modal__sub", attrs: { id: `${id}-sub` } }, subtitle);
    this.#el = h("dialog", { class: "modal", attrs: { "aria-labelledby": id, "aria-describedby": sub ? `${id}-sub` : null, role: alert ? "alertdialog" : null } },
      h("div", { class: "modal__backdrop", on: { click: () => dismissible && !isDirty?.() && this.close() } }),
      h("div", { class: `modal__panel modal__panel--${size}` },
        h("div", { class: "modal__head" }, h("div", { class: "modal__heading" }, this.#title, sub), closeBtn),
        h("div", { class: "modal__body" }, body),
        footer && h("div", { class: "modal__foot" }, footer)));
    // Esc = إلغاء (إذا مسموح)، والإغلاق دايماً عبر close() عشان الوعد والتركيز
    this.#el.addEventListener("cancel", (e) => { e.preventDefault(); if (dismissible) this.close(); });
  }

  /** العنصر اللي بياخد التركيز أول ما ينفتح الحوار (مثلاً «إلغاء» بحوار الخطر) */
  focusFirst(el) { this.#initial = el; return this; }

  open() {
    this.#opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.append(this.#el);
    document.body.classList.add("has-modal");
    if (typeof this.#el.showModal === "function") this.#el.showModal(); else this.#el.setAttribute("open", "");
    Notices.reparent();
    this.#watchKeyboard();
    const wide = window.matchMedia("(min-width: 600px) and (min-height: 500px)").matches;
    const field = this.#el.querySelector(".modal__body input:not([readonly]):not([type=hidden]), .modal__body select, .modal__body textarea");
    (this.#initial ?? (wide ? field : null) ?? this.#title).focus({ preventScroll: true });
    requestAnimationFrame(() => this.#el.classList.add("is-open"));
    return new Promise((r) => { this.#resolve = r; });
  }

  close(value = null) {
    if (this.#closed) return;
    this.#closed = true;
    // الإغلاق فوراً (الصفحة بترجع تفاعلية وما بتضل خاملة)، والحوار بيضل مرسوم لحركة الخروج بس
    const a = document.activeElement;
    const restore = !a || a === document.body || this.#el.contains(a);
    this.#el.classList.add("is-closing");
    this.#el.classList.remove("is-open");
    if (this.#el.open) this.#el.close?.();
    if (restore && !document.querySelector("dialog.modal[open]")) Modal.#restoreFocus(this.#opener);
    Notices.reparent();
    if (this.#onViewport) { window.visualViewport?.removeEventListener("resize", this.#onViewport); window.visualViewport?.removeEventListener("scroll", this.#onViewport); }
    setTimeout(() => {
      this.#el.remove();
      if (!document.querySelector("dialog.modal[open]")) document.body.classList.remove("has-modal");
    }, 160);
    this.#onClose?.(value);
    this.#resolve?.(value);
  }

  get element() { return this.#el; }

  /**
   * الزر اللي فتح الحوار ممكن ينعاد رسمه أثناء الحوار (مثلاً صف المشترك بعد الدفعة).
   * data-focus-key على الزر بيخلّينا نلاقي نسخته الجديدة ونرجّع التركيز إلها (G3 3-د).
   */
  static #restoreFocus(opener) {
    if (!opener) return;
    let el = opener.isConnected ? opener : null;
    const key = opener.dataset?.focusKey;
    if (!el && key) el = document.querySelector(`[data-focus-key="${CSS.escape(key)}"]`);
    el?.focus({ preventScroll: true });
  }

  /** اللوحة السفلية بترتفع فوق لوحة مفاتيح النظام (visualViewport) فصف الإجراء ما بيختفي تحتها */
  #watchKeyboard() {
    const vv = window.visualViewport;
    if (!vv) return;
    this.#onViewport = () => {
      const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      this.#el.style.setProperty("--kb", `${Math.round(kb)}px`);
    };
    vv.addEventListener("resize", this.#onViewport);
    vv.addEventListener("scroll", this.#onViewport);
    this.#onViewport();
  }

  static confirm({ title, text, confirmText = "تأكيد", danger = false, details = null }) {
    let m;
    const body = h("div", { class: "stack" }, text && h("p", { class: "muted", text }), details);
    const cancel = h("button", { class: "btn btn--ghost", type: "button", text: "إلغاء", on: { click: () => m.close(false) } });
    const footer = [
      cancel,
      h("button", { class: `btn ${danger ? "btn--danger" : "btn--primary"}`, type: "button", text: confirmText, on: { click: () => m.close(true) } }),
    ];
    m = new Modal({ title, body, footer, size: "sm" });
    if (danger) m.focusFirst(cancel);
    return m.open();
  }

  /**
   * حوار خطر بكتابة قيمة للتأكيد (G3 3-ب، G4 «حوار الخطر»): قائمة ما سيحدث، حقل التأكيد، «إلغاء» (التركيز الأولي)
   * وزر الخطر معطّل مع سببه لحد التطابق. run() بيرجع { error } فالخطأ بيظهر داخل الحوار.
   */
  static typeToConfirm({ title, lines = [], expect, label, inputLabel, why, confirmText, run, numeric = true }) {
    let m;
    const err = h("p", { class: "field__error", attrs: { role: "alert" } });
    const input = h("input", { class: "input num", attrs: { type: "text", autocomplete: "off", "aria-label": inputLabel, inputmode: numeric ? "numeric" : null, dir: numeric ? "ltr" : null } });
    const whyEl = h("p", { class: "danger-dialog__why", text: why });
    const go = h("button", { class: "btn btn--danger", type: "button", disabled: true, text: confirmText, attrs: { "aria-describedby": null } });
    const cancel = h("button", { class: "btn btn--ghost", type: "button", text: "إلغاء", on: { click: () => m.close(null) } });
    const norm = (v) => Fmt.digits(String(v)).trim();
    input.addEventListener("input", () => {
      const ok = norm(input.value) === norm(expect);
      go.disabled = !ok;
      whyEl.hidden = ok;
      err.textContent = "";
    });
    go.addEventListener("click", () => busy(go, async () => {
      const r = await run();
      if (r?.error) { err.textContent = r.error; return; }
      m.close(r ?? true);
    }));
    m = new Modal({
      title, size: "sm", alert: true,
      body: h("div", { class: "danger-dialog" },
        h("ul", { class: "danger-dialog__list" }, lines.filter(Boolean).map((l) => h("li", {}, l))),
        h("label", { class: "field" }, h("span", { class: "field__label" }, label), input),
        err),
      footer: [cancel, h("div", { class: "danger-dialog__go" }, go, whyEl)],
    });
    m.element.querySelector(".modal__foot")?.classList.add("modal__foot--stack");
    m.focusFirst(cancel);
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
    // شبكة 3×4 بترتيب الهاتف (LTR ثابت)، مفتاح 48 (قرار المالك) وفجوة 8، والحذف بأيقونة و aria-label «حذف»
    const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"];
    this.#el = h("div", { class: "numpad", attrs: { role: "group", "aria-label": "لوحة الأرقام" } },
      keys.map((k) => h("button", {
        class: `numpad__key ${k === "⌫" ? "numpad__key--del" : ""}`, type: "button",
        attrs: { "aria-label": k === "⌫" ? "حذف" : k },
        on: { click: () => this.press(k) },
      }, k === "⌫" ? icon("g-bs", 24) : k)));
    this.#keyHandler = (e) => {
      if (e.target.closest?.("input, textarea, select") || document.querySelector(".modal")) return;
      // Enter على زر أو رابط مركّز = ضغطه هو، مش «حفظ»
      if (e.key === "Enter" && e.target.closest?.("button, a")) return;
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

/** شارة حالة بلا حاوية ملوّنة (G4 §4): أيقونة 14–16 + نص بلون الحالة، فالحالة ما بتنقل باللون وحده */
const STATUS_MARK = {
  unread: ["st-un", "لم تتم القراءة"],
  read: ["st-ok", "تمت القراءة"],
  paid: ["st-ok", "مسدَّد"],
  partial: ["st-pt", "مسدَّد جزئياً"],
  late: ["st-lt", "متأخر عن السداد"],
  cut: ["st-cut", "مفصول"],
  due: ["st-un", "مستحق"],
  archived: ["g-box", "مؤرشف"],
  pending: ["g-sync", "بانتظار المزامنة"],
};

/** حالة المشترك بشارة واحدة، بالأولوية: مفصول، مؤرشف، متأخر، مسدَّد جزئياً، لم تتم القراءة، مسدَّد، مستحق */
export function customerStatusKind(c, cycleOpen = true) {
  if (c.status === "disconnected") return "cut";
  if (c.status === "archived") return "archived";
  if (c.pay_status === "late") return "late";
  if (c.pay_status === "partial") return "partial";
  if (cycleOpen && !c.read_this_cycle) return "unread";
  if (c.pay_status === "paid") return "paid";
  return Number(c.balance) > 0 ? "due" : "paid";
}
export function customerStatus(c, cycleOpen = true) {
  return statusMark(customerStatusKind(c, cycleOpen));
}

/** المستحقات بأرقام جدولية: دين (ink)، صفر (ink2)، رصيد دائن (ok + نص) */
export function dueText(balance, cls = "") {
  const b = Number(balance);
  if (b < 0) return h("span", { class: `due due--credit ${cls}` }, h("span", { class: "num", text: Fmt.money(-b) }), h("span", { class: "due__note", text: " رصيد دائن" }));
  return h("span", { class: `due num ${b > 0 ? "" : "due--zero"} ${cls}`, text: Fmt.money(Math.max(0, b)) });
}
export function statusMark(kind) {
  const [ic, label] = STATUS_MARK[kind] ?? STATUS_MARK.unread;
  return h("span", { class: `status status--${kind}` }, icon(ic, 16), h("span", { text: label }));
}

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
