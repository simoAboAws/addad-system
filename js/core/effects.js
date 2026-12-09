// أثر العملية المحفوظة على بيانات الزبون المعروضة (قبل ما توصل للسيرفر).
// بيستخدمه: المزامنة بدون نت (لما توصل عمليات من جهاز ثاني)، وإعادة تطبيق المعلّق بعد تحديث البيانات من السيرفر.
import { Billing } from "./billing.js";

// ترتيب جولة مؤقت للمشترك الجديد (آخر الجولة) لحد ما السيرفر يعطيه رقمه
const LAST_ROUTE = 999999;

/** هل العملية إنشاء مشترك جديد من الجهاز؟ */
export const isCreate = (item) => item?.fn === "save_customer" && !!item.args?.p?.new_id;

/** صف مشترك مؤقت (نفس شكل customer_overview) من بيانات النموذج، لحد ما يتزامن */
export function tempCustomerRow(store, p, createdAt = new Date().toISOString()) {
  const s = store.state.settings ?? {};
  const fee = p.charge_fee !== false && Number(s.new_sub_fee) > 0 ? Number(s.new_sub_fee) : 0;
  const balance = fee + (Number(p.opening_balance) || 0);
  const init = Number(p.initial_reading) || 0;
  return {
    id: p.new_id, company_id: store.profile?.company_id, account_no: null, name: p.name, national_id: p.national_id ?? "",
    phone: p.phone ?? "", meter_no: p.meter_no ?? "", address: p.address ?? "", is_special: !!p.is_special, price_tier_id: p.price_tier_id || null, panel: p.panel ?? "", status: "active",
    route_order: p.route_order ?? LAST_ROUTE, initial_reading: init, notes: p.notes ?? "", created_at: createdAt,
    balance, last_value: null, current_cycle_id: store.state.cycle?.id ?? null, read_this_cycle: false, current_reading_id: null,
    current_value: null, current_invoice: null, prev_value: init, prev_read_at: null, prev_new_meter: false, current_locked: false, paid_since_invoice: 0,
    pay_status: balance > 0 ? "due" : "paid", late_days: null, is_new: true, avg_consumption: null, compliance: null,
    _pending: true, _temp: true,
  };
}

export function applyEffect(store, item) {
  if (isCreate(item)) {
    if (store.customer(item.customer_id)) return false;
    store.upsertCustomer(tempCustomerRow(store, item.args.p, item.created_at));
    return true;
  }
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
  if (item.fn === "submit_opening_reading") {
    if (c.opening_read_at) return false;
    const v = Number(a.p_value);
    store.patchCustomer(c.id, { initial_reading: v, prev_value: v, opening_read_at: item.created_at ?? new Date().toISOString(), opening_read_by_name: item.by ?? null });
    return true;
  }
  if (item.fn === "edit_reading") {
    store.patchCustomer(c.id, { current_value: Number(a.p_value) });
    return true;
  }
  return false;
}
