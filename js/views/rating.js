// تقييم التطبيق (3/12): بيطلع للمدير بعد إرسال رسائل كل دورة، مرة وحدة بالدورة على الجهاز.
// بيقدر يقيّم أو يضغط «لاحقاً». التقييم بيوصل لمطوّر المنصة، والنشر للتسويق بموافقته بس.
import { h, icon } from "../core/dom.js";
import { Modal, Toast, busy } from "../ui/components.js";

const key = (cycleId) => `addad.rating.${cycleId}`;
const asked = (cycleId) => { try { return !!localStorage.getItem(key(cycleId)); } catch { return true; } };
const markAsked = (cycleId) => { try { localStorage.setItem(key(cycleId), "1"); } catch { /* تخزين غير متاح */ } };
const LABELS = ["", "ضعيف", "مقبول", "جيد", "جيد جداً", "ممتاز"];

/** بعد إرسال رسائل الدورة بنجاح. الاختبارات الآلية بتتخطاه إلا مع ?rating */
export function maybeAskRating(app, cycle) {
  if (!cycle?.id || app.store.isPlatform || asked(cycle.id)) return;
  if (navigator.webdriver && !location.search.includes("rating")) return;
  markAsked(cycle.id);
  setTimeout(() => openRating(app, cycle), 900);
}

export function openRating(app, cycle) {
  let m;
  let stars = 0;
  const label = h("p", { class: "rate__label", attrs: { "aria-live": "polite" } });
  const btns = [1, 2, 3, 4, 5].map((n) => h("button", { class: "rate__star", type: "button", attrs: { role: "radio", "aria-checked": "false", "aria-label": `${n} من 5` },
    on: { click: () => pick(n) } }, icon("star", 34)));
  const comment = h("textarea", { class: "input", attrs: { rows: 3, maxlength: "1000", placeholder: "ما الذي أعجبك؟ وما الذي يمكن تحسينه؟ (اختياري)", "aria-label": "ملاحظاتك" } });
  const consent = h("input", { attrs: { type: "checkbox", name: "consent" } });
  const err = h("p", { class: "field__error" });
  const send = h("button", { class: "btn btn--primary", type: "button", text: "إرسال التقييم", disabled: true });
  function pick(n) {
    stars = n;
    btns.forEach((b, i) => { b.classList.toggle("is-on", i < n); b.setAttribute("aria-checked", String(i === n - 1)); });
    label.textContent = LABELS[n];
    send.disabled = false;
  }
  send.addEventListener("click", () => busy(send, async () => {
    try {
      await app.api.rpc("submit_rating", { p_cycle: cycle.id, p_stars: stars, p_comment: comment.value.trim() || null, p_consent: consent.checked });
      m.close(true);
      Toast.ok("شكراً لك على تقييمك، فرأيك يساعدنا على تطوير «عدّاد»");
    } catch (e) { err.textContent = e.network ? "يتطلب إرسال التقييم اتصالاً بالإنترنت" : e.message; }
  }));
  m = new Modal({
    title: "ما تقييمك لتطبيق «عدّاد»؟", size: "sm",
    body: h("div", { class: "rate" },
      h("p", { class: "muted", text: `تم إرسال رسائل الدورة ${cycle.number ?? ""}. نسعد بمعرفة رأيك في تجربتك مع التطبيق.` }),
      h("div", { class: "rate__stars", attrs: { role: "radiogroup", "aria-label": "التقييم" } }, btns),
      label,
      comment,
      h("label", { class: "rate__consent" }, consent, h("span", { text: "أوافق على نشر تقييمي واسمي لأغراض تسويقية" })),
      err),
    footer: [h("button", { class: "btn btn--ghost", type: "button", text: "لاحقاً", on: { click: () => m.close(false) } }), send],
  });
  m.element.classList.add("modal--rating");
  m.open();
}
