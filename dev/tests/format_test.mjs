// اختبار دوال التنسيق الصافية (بدون متصفح): node dev/tests/format_test.mjs
import assert from "node:assert/strict";
import { Fmt } from "../../js/core/format.js";

// مبالغ مكتوبة باليد: فاصل الآلاف ما بيصير فاصلة عشرية (خطأ 28/11: 1,000 كانت بتنحفظ 1 ₪)
const amounts = {
  "1,000": 1000, "1٬000": 1000, "١٬٠٠٠": 1000, "1,000,000": 1000000, "12,500.5": 12500.5,
  "12,5": 12.5, "12٫5": 12.5, "260": 260, "١٠٠٠": 1000, " 50 ": 50, "0.5": 0.5,
};
for (const [input, want] of Object.entries(amounts)) assert.equal(Fmt.amount(input), want, `Fmt.amount(${JSON.stringify(input)})`);
assert.ok(Number.isNaN(Fmt.amount("")), "فاضي");
assert.ok(Number.isNaN(Fmt.amount("abc")), "نص");

// القراءات: الفاصلة عشرية زي ما هي
assert.equal(Number(Fmt.digits("1415,5")), 1415.5);
assert.equal(Number(Fmt.digits("١٤١٥٫٥")), 1415.5);

console.log("FORMAT TESTS PASSED");
