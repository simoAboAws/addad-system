// زر «ثبّت التطبيق»: أندرويد والكمبيوتر بنافذة التثبيت الرسمية، والآيفون بخطوات «إضافة للشاشة الرئيسية».
// بيختفي لحاله إذا التطبيق مثبّت أو مفتوح من أيقونته.
import { h, icon, mount } from "./dom.js";
import { Modal, Toast } from "../ui/components.js";

class Installer extends EventTarget {
  #prompt = null;

  constructor() {
    super();
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      this.#prompt = e;
      this.dispatchEvent(new Event("change"));
    });
    window.addEventListener("appinstalled", () => {
      this.#prompt = null;
      this.dispatchEvent(new Event("change"));
      Toast.ok("تم تثبيت التطبيق بنجاح");
    });
  }

  static get standalone() {
    return window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
  }

  static get ios() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  }

  /** "prompt" | "ios" | null (مثبّت أو المتصفح ما بيدعم) */
  get mode() {
    if (Installer.standalone) return null;
    if (Installer.ios) return "ios";
    return this.#prompt ? "prompt" : null;
  }

  async install() {
    if (this.mode === "ios") return Installer.#iosSteps();
    const p = this.#prompt;
    if (!p) return;
    p.prompt();
    try { await p.userChoice; } catch { /* المستخدم سكّر النافذة */ }
    this.#prompt = null;
    this.dispatchEvent(new Event("change"));
  }

  static #iosSteps() {
    let m;
    const step = (...parts) => h("li", {}, ...parts);
    const body = h("div", { class: "stack" },
      h("ol", { class: "install-steps" },
        step("افتح الموقع من ", h("strong", { text: "Safari" }), "."),
        step("اضغط زر المشاركة ", icon("share", 20, "install-steps__icon"), " (أسفل منتصف الشاشة، أو أعلاها بجانب الرابط)."),
        step("مرّر للأسفل واختر ", h("strong", { text: "«إضافة إلى الشاشة الرئيسية»" }), " ", icon("plus", 20, "install-steps__icon"), "."),
        step("اضغط ", h("strong", { text: "«إضافة»" }), " في الأعلى، وسيظهر عدّاد على شاشتك الرئيسية.")),
      h("p", { class: "muted small", text: "بعد التثبيت، افتح عدّاد من أيقونته على الشاشة الرئيسية وليس من Safari، لتعمل إشعارات الجوال أيضاً." }));
    m = new Modal({ title: "تثبيت عدّاد على الآيفون", body,
      footer: h("button", { class: "btn btn--primary", text: "حسناً", on: { click: () => m.close() } }) });
    return m.open();
  }
}

export const installer = new Installer();

/** حاوية الزر: بتتحدّث لحالها (بيظهر لما يصير التثبيت متاح، وبيختفي بعده) */
export function installButton({ cls = "btn btn--ghost btn--block", label = "تثبيت التطبيق على جهازك", labelCls = null, iconSize = 20 } = {}) {
  const box = h("div", { class: "install-box" });
  let shown = false; // انعرض بالصفحة مرة على الأقل
  const draw = () => {
    const mode = installer.mode;
    if (shown && !box.isConnected) { installer.removeEventListener("change", draw); return; } // الصفحة انسكّرت
    shown ||= box.isConnected;
    mount(box, mode ? h("button", { class: cls, on: { click: () => installer.install() } },
      icon("download", iconSize), h("span", { class: labelCls, text: mode === "ios" ? "طريقة تثبيت التطبيق على الآيفون" : label })) : null);
    box.hidden = !mode;
  };
  installer.addEventListener("change", draw);
  draw();
  return box;
}
