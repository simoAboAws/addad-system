// تنسيق الأرقام والتواريخ (أرقام إنجليزية 123)

const DAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const MONTHS = ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول"];

export class Fmt {
  // القراءات ممكن تكون 3 خانات بعد الفاصلة (287.803) وما بتتقرّب بالعرض
  static #num = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3, useGrouping: false });
  static #money = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

  static DAYS = DAYS;
  static MONTHS = MONTHS;

  static num(x) {
    if (x === null || x === undefined || x === "") return "—";
    return Fmt.#num.format(Number(x));
  }

  /** 25 → "25 ₪"، -10 → "-10 ₪" */
  static money(x, withSign = false) {
    if (x === null || x === undefined) return "—";
    const n = Number(x);
    const s = Fmt.#money.format(Math.abs(n));
    const sign = n < 0 ? "-" : withSign && n > 0 ? "+" : "";
    return `${sign}${s} ₪`;
  }

  /** رقم الحساب، أو «مؤقت» لمشترك جديد لسا ما تزامن (السيرفر بيعطي الرقم الرسمي) */
  static account(c) {
    return c?.account_no ?? "مؤقت";
  }

  /** قيمة خام بدون فواصل (للحقول والرسائل) */
  static plain(x) {
    return String(Math.round(Number(x) * 1000) / 1000);
  }

  static date(d) {
    if (!d) return "—";
    const x = d instanceof Date ? d : new Date(d);
    return `${x.getDate()}/${x.getMonth() + 1}/${x.getFullYear()}`;
  }

  static shortDate(d) {
    if (!d) return "—";
    const x = d instanceof Date ? d : new Date(d);
    return `${x.getDate()}/${x.getMonth() + 1}`;
  }

  static dayDate(d) {
    if (!d) return "—";
    const x = typeof d === "string" && d.length === 10 ? new Date(d + "T12:00:00") : new Date(d);
    return `${DAYS[x.getDay()]} ${x.getDate()}/${x.getMonth() + 1}`;
  }

  static time(d) {
    const x = new Date(d);
    return `${String(x.getHours()).padStart(2, "0")}:${String(x.getMinutes()).padStart(2, "0")}`;
  }

  static dateTime(d) {
    if (!d) return "—";
    return `${Fmt.date(d)} ${Fmt.time(d)}`;
  }

  static ago(d) {
    if (!d) return "";
    const s = (Date.now() - new Date(d).getTime()) / 1000;
    if (s < 60) return "الآن";
    if (s < 3600) return `منذ ${Math.floor(s / 60)} د`;
    if (s < 86400) return `منذ ${Math.floor(s / 3600)} س`;
    const days = Math.floor(s / 86400);
    return days === 1 ? "أمس" : `منذ ${days} يوم`;
  }

  static percent(a, b) {
    if (!b) return "0%";
    return `${Math.round((a / b) * 100)}%`;
  }

  static isoDate(d = new Date()) {
    const x = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return x.toISOString().slice(0, 10);
  }

  /**
   * مبلغ مكتوب باليد: 1,000 و 1٬000 و 12,500.5 = فاصل آلاف، و 12,5 أو 12٫5 = فاصلة عشرية.
   * (Fmt.digits لحاله بيحوّل كل فاصلة لنقطة، فـ 1,000 كانت بتصير 1)
   */
  static amount(s) {
    const t = Fmt.digits(String(s ?? "").replace(/[\s\u066C\u00A0]/g, "").replace(/,(?=\d{3}(\D|$))/g, (m, _g, i, all) =>
      /^\d{1,3}(,\d{3})+([.\u066B]\d+)?$/.test(all) ? "" : m));
    return t.trim() === "" ? NaN : Number(t);
  }

  /**
   * مفتاح بحث: بيتجاهل الهمزات (أ إ آ ٱ ← ا، ؤ ← و، ئ ← ي)، والتاء المربوطة (ة ← ه)، والألف المقصورة (ى ← ي)،
   * والتشكيل والتطويل، وحالة الأحرف الإنجليزية. «ابو سمره» = «أبو سمرة»
   */
  static searchKey(s) {
    return Fmt.digits(String(s ?? "")).toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
      .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
      .replace(/\s+/g, " ").trim();
  }

  /** رقم جوال فلسطيني بصيغة 05xxxxxxxx (بيقبل 970/972 و5xxxxxxxx). فاضي = "" ، وغلط = null */
  static mobile(v) {
    let d = Fmt.digits(String(v ?? "")).replace(/\D/g, "");
    if (!d) return "";
    if (/^00(970|972)\d{9}$/.test(d)) d = d.slice(2);
    if (/^(970|972)\d{9}$/.test(d)) d = "0" + d.slice(3);
    if (/^5\d{8}$/.test(d)) d = "0" + d;
    return /^05\d{8}$/.test(d) ? d : null;
  }

  /** يحوّل الأرقام العربية/الفارسية لإنجليزية */
  static digits(s) {
    return String(s ?? "")
      .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660))
      .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0))
      .replace(/[٫,]/g, ".");
  }
}
