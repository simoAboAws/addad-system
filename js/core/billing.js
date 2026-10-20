// معاينة الفاتورة أثناء الكتابة فقط. الرقم المعتمد بيرجع من قاعدة البيانات ولا بينعاد حسابه.

const r4 = (x) => Math.round(x * 10000) / 10000;

export class Billing {
  /** التقريب لأقرب شيكل، 0.50 بالزبط بينزل */
  static roundHalfDown(x) {
    return Math.ceil(r4(x) - 0.5);
  }

  /** @returns {{consumption, actual, min, final, minApplied}} */
  static preview({ value, previous, meterChange = false, price, subscriptionFee, minRatio }) {
    const consumption = r4(meterChange ? value : value - previous);
    const actual = r4(consumption * price);
    const min = r4(subscriptionFee * minRatio);
    const final = Billing.roundHalfDown(Math.max(actual, min));
    return { consumption, actual, min, final, minApplied: min > actual };
  }

  static priceFor(customer, settings) {
    return Number(customer.is_special ? settings.price_special : settings.price_general);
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

  static VARS = ["رقم_الدورة", "الفاتورة", "القراءة_الحالية", "القراءة_السابقة", "الدين_السابق", "المجموع", "رقم_التحويل"];
}
