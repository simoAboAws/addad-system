// أثر العملية المحفوظة على بيانات الزبون المعروضة (قبل ما توصل للسيرفر).
// بيستخدمه: المزامنة بدون نت (لما توصل عمليات من جهاز ثاني)، وإعادة تطبيق المعلّق بعد تحديث البيانات من السيرفر.
import { Billing } from "./billing.js";

export function applyEffect(store, item) {
  const c = store.customer(item.customer_id);
  if (!c) return false;
  const a = item.args ?? {};
  if (item.fn === "submit_reading") {
    if (c.read_this_cycle || a.p_cycle !== store.state.cycle?.id) return false;
    const s = store.state.settings;
    const b = Billing.preview({ value: Number(a.p_value), previous: Number(c.prev_value), meterChange: !!a.p_meter_change,
      price: Billing.priceFor(c, s), ...Billing.minArgs(s) });
    store.patchCustomer(c.id, { read_this_cycle: true, current_value: Number(a.p_value), current_invoice: b.final,
      last_value: Number(a.p_value), balance: Number(c.balance) + b.final });
    return true;
  }
  if (item.fn === "record_payment") {
    const amt = Number(a.p_amount);
    const bal = Number(c.balance) - amt;
    store.patchCustomer(c.id, { balance: bal, paid_since_invoice: Number(c.paid_since_invoice ?? 0) + amt, pay_status: bal <= 0 ? "paid" : "partial" });
    return true;
  }
  if (item.fn === "edit_reading") {
    store.patchCustomer(c.id, { current_value: Number(a.p_value) });
    return true;
  }
  return false;
}
