// معاينة الفاتورة أثناء الكتابة فقط. الرقم المعتمد بيرجع من قاعدة البيانات ولا بينعاد حسابه.

const r4 = (x) => Math.round(x * 10000) / 10000;

export class Billing {
  /** التقريب لأقرب شيكل، 0.50 بالزبط بينزل */
  static roundHalfDown(x) {
    return Math.ceil(r4(x) - 0.5);
  }

  /**
   * الاستهلاك ≤ حد الكيلو (مثلاً 0.7) → المبلغ الثابت (مثلاً 25 ₪).
   * غير هيك → الاستهلاك × سعر الكيلو، وبعدين التقريب.
   * @returns {{consumption, actual, min, final, minApplied}}
   */
  static preview({ value, previous, meterChange = false, price, minKwh, minAmount }) {
    const consumption = r4(meterChange ? value : value - previous);
    const actual = r4(consumption * price);
    const minApplied = consumption <= Number(minKwh);
    const final = Billing.roundHalfDown(minApplied ? Number(minAmount) : actual);
    return { consumption, actual, min: Number(minAmount), final, minApplied };
  }

  static minArgs(settings) {
    // الحد الأدنى موقوف (مثلاً عطل بالمولد): حد -1 يعني ما بينطبق أبداً، نفس السيرفر
    if (settings.min_enabled === false) return { minKwh: -1, minAmount: Number(settings.min_amount ?? 25) };
    return { minKwh: Number(settings.min_kwh ?? 0.7), minAmount: Number(settings.min_amount ?? 25) };
  }

  /** سعر الكيلو للمشترك: فئته الاستثنائية إذا عنده، وإلا «استثنائي» الأساسي، وإلا السعر العام */
  static priceFor(customer, settings) {
    const tier = customer.price_tier_id && settings.price_tiers?.find((t) => t.id === customer.price_tier_id);
    if (tier) return Number(tier.price);
    return Number(customer.is_special ? settings.price_special : settings.price_general);
  }

  /** اسم فئة السعر للعرض (أو null للسعر العام) */
  static tierName(customer, settings) {
    if (customer.price_tier_id) return settings?.price_tiers?.find((t) => t.id === customer.price_tier_id)?.name ?? "فئة استثنائية";
    return customer.is_special ? "استثنائي" : null;
  }

  /** عنده سعر استثنائي (الأساسي أو فئة)؟ للنجمة والفلتر */
  static isSpecial(customer) {
    return !!(customer.is_special || customer.price_tier_id);
  }
}

// عدد أجزاء الرسالة: العربي 70 حرف لوحدة، و67 لكل جزء بالمتعددة
const GSM = /^[\n\r -~£¥èéùìòÇØøÅå_ÆæßÉ¤¡ÄÖÑÜ§¿äöñüà@$]*$/;

export class Sms {
  static parts(text) {
    const len = [...String(text)].length;
    if (len === 0) return 0;
    if (GSM.test(text)) return len <= 160 ? 1 : Math.ceil(len / 153);
    return len <= 70 ? 1 : Math.ceil(len / 67);
  }

  static info(text) {
    const len = [...String(text)].length;
    const unicode = !GSM.test(text);
    return { len, unicode, parts: Sms.parts(text), perPart: unicode ? (len <= 70 ? 70 : 67) : (len <= 160 ? 160 : 153) };
  }

  /** نفس منطق render_template بالقاعدة (للمعاينة بالإعدادات فقط) */
  static render(tpl, vars) {
    return String(tpl).replace(/\r/g, "").split("\n")
      .filter((line) => !(line.includes("{الدين_السابق}") && Number(vars["الدين_السابق"] ?? 0) === 0))
      .map((line) => line.replace(/\{([^}]+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)))
      .join("\n");
  }

  // رقم الدورة ما عاد بالرسالة (بتعتمد على القراءة السابقة والحالية)، بس المتغيّر لسا مدعوم بالقوالب القديمة
  static VARS = ["الفاتورة", "القراءة_الحالية", "القراءة_السابقة", "الدين_السابق", "المجموع", "رقم_التحويل"];
}
