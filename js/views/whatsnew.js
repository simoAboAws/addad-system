// الدليل داخل التطبيق، بخطوات (التالي / السابق / تخطي)، مرة وحدة على كل جهاز، وبيرجع من «المزيد»:
// - الشركات القديمة: «ما الجديد» بعد تحديث إعادة التنظيم (3/12): لكل قسم كيف كان وكيف أصبح.
// - الشركات الجديدة (أُنشئت بعد التحديث): «دليل الاستخدام» تعريفي بخطوات العمل من البداية.
import { h, icon, mount } from "../core/dom.js";
import { Modal } from "../ui/components.js";

const KEY = "addad.whatsnew";
// غيّر الرقم مع كل إصدار فيه دليل جديد
export const WHATSNEW_VERSION = "2026-12-redesign";

// الشركة اللي انعملت من هالتاريخ وطالع ما شافت الشكل القديم، فبتاخد الدليل التعريفي
const RELEASE_DATE = "2026-12-04";

const INTRO = [
  { ic: "star", title: "مرحباً بك في «عدّاد»",
    intro: "يساعدك «عدّاد» على إدارة المشتركين وقراءات العدادات والفواتير والتحصيل في مكان واحد. تعرّف على طريقة العمل في خطوات قصيرة." },
  { ic: "settings", title: "ابدأ بالإعدادات", admin: true,
    intro: "من «المزيد» ثم «الإعدادات»، حدّد سعر الكيلو ويوم القراءة ومهلة السداد ونصوص الرسائل. يمكنك تعديلها لاحقاً في أي وقت." },
  { ic: "users", title: "أضف المشتركين",
    intro: "من صفحة «المشتركون» اضغط زر «+» الأصفر لإضافة مشترك، أو استورد قائمتك دفعة واحدة من ملف Excel من «الإعدادات». استخدم الشرائح أعلى القائمة للتصفية، ويدل الشريط الملوّن بجانب البطاقة على حالة السداد." },
  { ic: "gauge", title: "سجّل القراءات",
    intro: "اضغط «القراءة» في الشريط السفلي، وأدخل الرقم الظاهر على العداد، ثم «حفظ والتالي» للانتقال إلى المشترك التالي. تعمل القراءات دون اتصال بالإنترنت، وتُرفع تلقائياً عند عودة الاتصال." },
  { ic: "home", title: "تابع الدورة من الرئيسية", admin: true,
    intro: "تعرض الرئيسية مراحل الدورة بالترتيب: القراءات، ثم الرسائل، ثم التحصيل. ويرشدك الزر الأصفر دائماً إلى الخطوة التالية." },
  { ic: "message", title: "أرسل الفواتير", admin: true,
    intro: "بعد اكتمال القراءات، افتح «الرسائل» واضغط «معاينة وإرسال رسائل الدورة» لإرسال فاتورة كل مشترك إلى جواله برسالة نصية." },
  { ic: "wallet", title: "سجّل الدفعات",
    intro: "افتح صفحة المشترك واضغط «تسجيل دفعة». يتحدّث رصيده فوراً، ويمكن إرسال إيصال له برسالة نصية." },
  { ic: "checkCircle", title: "يمكنك العودة إلى هذا الدليل في أي وقت",
    intro: "من صفحة «المزيد» ثم «دليل الاستخدام». نتمنى لك عملاً موفقاً." },
];

const SLIDES = [
  { ic: "star", title: "مرحباً بك في الإصدار الجديد من «عدّاد»",
    intro: "أعدنا تنظيم صفحات التطبيق لتصل إلى ما تحتاجه بخطوات أقل ووضوح أكبر، مع الحفاظ على الشكل الذي اعتدت عليه. تعرّف على أبرز التغييرات في خطوات قصيرة." },
  { ic: "home", title: "الرئيسية", admin: true,
    before: "عدة بطاقات وأزرار متفرقة، ورسم بياني في الصفحة الرئيسية.",
    after: "شريط يوضّح مراحل الدورة (القراءات، الرسائل، التحصيل) مع زر واحد للخطوة التالية، ولوحة واحدة لنسبة التحصيل والمتبقي. انتقل الرسم البياني إلى «التقارير»." },
  { ic: "menu", title: "الشريط السفلي",
    before: "أيقونات ثابتة دون إبراز واضح للقسم الحالي.",
    after: "تنتقل دائرة إلى القسم الذي تضغط عليه لتعرف مكانك مباشرة. الحركة عند الضغط فقط." },
  { ic: "users", title: "المشتركون",
    before: "قوائم منسدلة للتصفية والترتيب، وعدة أزرار أعلى القائمة.",
    after: "شرائح تصفية سريعة مع العدد، وزر «⋯» للترتيب والطبلون والتصدير، وزر «+» الأصفر لإضافة مشترك. يدل الشريط الملوّن بجانب البطاقة على حالة السداد: أخضر مسدَّد، برتقالي مسدَّد جزئياً، أحمر متأخر، رمادي مستحق." },
  { ic: "wallet", title: "صفحة المشترك",
    before: "تسعة أزرار متتالية، منها الحذف والفصل.",
    after: "زرّان رئيسيان: «تسجيل دفعة» و«اتصال». بقية الإجراءات في زر «⋯»، والإجراءات الحساسة في آخرها. وتظهر آخر عشر حركات مع خيار عرض الكل." },
  { ic: "message", title: "الرسائل والصندوق", admin: true,
    before: "أربعة مربعات أرقام في كل صفحة، ونموذج الرسالة الجماعية ظاهر دائماً.",
    after: "سطر تقدّم واحد لرسائل الدورة، والرسالة الجماعية تُفتح عند الحاجة. وفي الصندوق لوحة واحدة للمجموع مع سطر لكل طريقة دفع." },
  { ic: "settings", title: "الإعدادات والإشعارات", admin: true,
    before: "صفحة إعدادات طويلة، وإشعارات في قائمة واحدة متصلة.",
    after: "شريط أعلى الإعدادات للانتقال إلى أي قسم مباشرة، والأقسام الأكثر استخداماً أولاً. والإشعارات مجمّعة حسب اليوم." },
  { ic: "checkCircle", title: "يمكنك العودة إلى هذا الدليل في أي وقت",
    intro: "من صفحة «المزيد» ثم «ما الجديد في عدّاد». نتمنى لك عملاً موفقاً." },
];

const seen = () => { try { return localStorage.getItem(KEY) === WHATSNEW_VERSION; } catch { return true; } };
const markSeen = () => { try { localStorage.setItem(KEY, WHATSNEW_VERSION); } catch { /* تخزين غير متاح */ } };

/** شركة جديدة (أُنشئت بعد التحديث)؟ بتاخد الدليل التعريفي بدل «كان / أصبح» */
export function isNewCompany(app) {
  const created = app.store.state.company?.created_at;
  return !!created && String(created).slice(0, 10) >= RELEASE_DATE;
}

export const guideLabel = (app) => isNewCompany(app) ? "دليل الاستخدام" : "ما الجديد في عدّاد";

/** يفتح الدليل مرة وحدة بعد التحديث. الاختبارات الآلية (webdriver) بتتخطاه إلا مع ?whatsnew */
export function maybeShowWhatsNew(app) {
  if (app.store.isPlatform || seen()) return;
  const forced = location.search.includes("whatsnew");
  if (navigator.webdriver && !forced) return;
  setTimeout(() => openWhatsNew(app), 600);
}

export function openWhatsNew(app) {
  const intro = isNewCompany(app);
  const slides = (intro ? INTRO : SLIDES).filter((s) => !s.admin || app.store.isAdmin);
  let i = 0;
  let m;
  const body = h("div", { class: "wn" });
  const back = h("button", { class: "btn btn--ghost", type: "button", text: "السابق" });
  const next = h("button", { class: "btn btn--primary", type: "button" });
  const skip = h("button", { class: "btn btn--ghost wn__skip", type: "button", text: "تخطي" });
  const draw = () => {
    const s = slides[i];
    mount(body,
      h("div", { class: "wn__icon" }, icon(s.ic, 30)),
      h("h3", { class: "wn__title", text: s.title }),
      s.intro && h("p", { class: "wn__intro", text: s.intro }),
      s.before && h("div", { class: "wn__cmp" },
        h("div", { class: "wn__box wn__box--before" }, h("span", { class: "wn__tag", text: "كان" }), h("p", { text: s.before })),
        h("div", { class: "wn__box wn__box--after" }, h("span", { class: "wn__tag", text: "أصبح" }), h("p", { text: s.after }))),
      h("div", { class: "wn__dots", attrs: { "aria-label": `الخطوة ${i + 1} من ${slides.length}` } },
        slides.map((_, k) => h("span", { class: `wn__dot ${k === i ? "is-on" : ""}` }))));
    back.hidden = i === 0;
    skip.hidden = i === slides.length - 1;
    next.textContent = i === slides.length - 1 ? "ابدأ الاستخدام" : "التالي";
  };
  back.addEventListener("click", () => { i = Math.max(0, i - 1); draw(); });
  next.addEventListener("click", () => { if (i < slides.length - 1) { i++; draw(); } else m.close(); });
  skip.addEventListener("click", () => m.close());
  draw();
  m = new Modal({ title: guideLabel(app), size: "sm", body, footer: [skip, h("span", { class: "wn__spacer" }), back, next], onClose: markSeen });
  m.element.classList.add("modal--whatsnew");
  m.open();
}
