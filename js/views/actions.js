// عمليات مشتركة بين الشاشات: دفعة، زبون جديد/تعديل، تعديل قراءة، فصل/توصيل، تذكير
import { h, uuid } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Billing } from "../core/billing.js";
import { applyEffect } from "../core/effects.js";
import { Modal, Toast, field, input, toggle, select, formData, busy, METHODS, balanceText } from "../ui/components.js";

// ---------- تسجيل دفعة ----------
export async function openPaymentModal(app, customer) {
  const { store, outbox, api } = app;
  if (!store.writable) return Toast.error("انتهى الاشتراك، والنظام متاح للاطلاع فقط");
  const balance = Number(customer.balance);
  let method = "cash";
  const amount = input({ name: "amount", type: "text", inputmode: "decimal", placeholder: "0", dir: "ltr" });
  if (balance > 0) amount.value = Fmt.plain(balance);
  const ref = input({ name: "reference", placeholder: "رقم العملية (اختياري)", dir: "ltr" });
  const refField = field("رقم مرجعي", ref);
  refField.hidden = true;
  const methods = h("div", { class: "segmented", attrs: { role: "radiogroup" } },
    Object.entries(METHODS).map(([k, label]) => h("button", {
      type: "button", class: `segmented__btn ${k === method ? "is-active" : ""}`, text: label, dataset: { method: k },
      on: { click: (e) => {
        method = k;
        methods.querySelectorAll("button").forEach((b) => b.classList.toggle("is-active", b === e.currentTarget));
        refField.hidden = k === "cash";
      } },
    })));
  const receipt = toggle("receipt", store.state.settings?.receipt_sms, "إرسال إيصال SMS إلى المشترك");
  const err = h("p", { class: "field__error" });
  const form = h("form", { class: "stack" },
    h("div", { class: "pay-head" }, h("strong", { text: customer.name }), h("span", { class: "muted", text: `رقم الحساب ${Fmt.account(customer)}` }),
      h("div", {}, h("span", { class: "muted", text: "الرصيد: " }), balanceText(balance))),
    field("المبلغ (₪)", amount),
    balance > 0 && h("div", { class: "chips-row" },
      [balance, Math.ceil(balance / 2), 50, 100].filter((v, i, a) => v > 0 && a.indexOf(v) === i).map((v) =>
        h("button", { type: "button", class: "chip", text: Fmt.money(v), on: { click: () => { amount.value = Fmt.plain(v); } } }))),
    field("طريقة الدفع", methods),
    refField,
    field("ملاحظة", input({ name: "note", placeholder: "اختياري" })),
    customer.phone ? receipt : null,
    err);

  let modal;
  const save = h("button", { class: "btn btn--primary", text: "تسجيل الدفعة", type: "button" });
  save.addEventListener("click", () => busy(save, async () => {
    const amt = Fmt.amount(amount.value);
    if (!(amt > 0)) { err.textContent = "يُرجى إدخال مبلغ صحيح"; return; }
    // مبلغ أكبر من المستحق: غالباً خطأ كتابة (صفر زيادة)، فبنتأكد قبل التسجيل
    const due = Math.max(balance, 0);
    if (amt > due && !(await Modal.confirm({
      title: "تأكيد مبلغ الدفعة",
      text: due > 0
        ? `المبلغ المُدخل (${Fmt.money(amt)}) أكبر من الرصيد المستحق (${Fmt.money(due)}). سيُسجَّل الفرق (${Fmt.money(amt - due)}) رصيداً دائناً لصالح المشترك.`
        : `لا يوجد رصيد مستحق على المشترك. سيُسجَّل المبلغ (${Fmt.money(amt)}) رصيداً دائناً لصالحه.`,
      confirmText: `تسجيل ${Fmt.money(amt)}`,
    }))) return;
    const d = formData(form);
    const id = uuid();
    await outbox.add({
      id, kind: "payment", fn: "record_payment", customer_id: customer.id,
      label: `دفعة ${Fmt.money(amt)} من ${customer.name}`,
      args: { p_client_uuid: id, p_customer: customer.id, p_amount: amt, p_method: method, p_reference: d.reference ?? "", p_note: d.note ?? "", p_send_receipt: !!d.receipt, p_paid_at: new Date().toISOString() },
    });
    store.patchCustomer(customer.id, { balance: balance - amt, paid_since_invoice: Number(customer.paid_since_invoice ?? 0) + amt, pay_status: balance - amt <= 0 ? "paid" : "partial" });
    modal.close(true);
    if (navigator.onLine === false) { Toast.show("حُفظت الدفعة على الجهاز، وستتم مزامنتها تلقائياً عند عودة الاتصال بالإنترنت", { type: "warn" }); return; }
    const res = await outbox.waitFor(id);
    if (res.result?.status === "ok" || res.result?.status === "duplicate") {
      Toast.ok(`تم تسجيل الدفعة. الرصيد الجديد: ${Fmt.money(res.result.balance)}`);
      if (res.result.receipt_message_id) {
        api.invoke("send-sms", { action: "send", message_ids: [res.result.receipt_message_id] })
          .then((r) => r.failed && Toast.error("تعذّر إرسال الإيصال. يُرجى مراجعة مركز الرسائل"))
          .catch((e) => Toast.error(`تعذّر إرسال الإيصال: ${e.message}`));
      }
    } else if (res.timeout) Toast.show("الدفعة قيد الانتظار، وستتم مزامنتها تلقائياً", { type: "warn" });
  }));
  modal = new Modal({ title: "تسجيل دفعة", body: form, footer: [h("button", { class: "btn btn--ghost", text: "إلغاء", type: "button", on: { click: () => modal.close() } }), save] });
  return modal.open();
}

// ---------- زبون جديد / تعديل ----------
// المشترك الجديد بينحفظ على الجهاز أولاً (حتى بدون نت) وبيرتفع للسيرفر من صندوق الصادر.
// مشترك جديد لسا ما تزامن (_temp): التعديل بيصير على العملية المحفوظة نفسها.
export async function openCustomerForm(app, customer = null) {
  const { store, api, outbox } = app;
  if (!store.writable) return Toast.error("انتهى الاشتراك، والنظام متاح للاطلاع فقط");
  const op = customer?._temp ? outbox.createOf(customer.id) : null;
  const isNew = !customer || !!op;
  const c = op ? { ...customer, ...op.args.p } : customer ?? {};
  const s = store.state.settings ?? {};
  const err = h("p", { class: "field__error" });
  const form = h("form", { class: "form-grid" },
    field("الاسم *", input({ name: "name", value: c.name, required: true })),
    field("رقم الجوال", input({ name: "phone", type: "tel", value: c.phone, inputmode: "tel", dir: "ltr", placeholder: "059xxxxxxx" })),
    field("رقم الهوية", input({ name: "national_id", value: c.national_id ?? "", inputmode: "numeric", dir: "ltr", placeholder: "9 أرقام", maxlength: 9 }), { hint: "رقم ثابت لا يتكرر، ويسهّل البحث" }),
    field("رقم العداد", input({ name: "meter_no", value: c.meter_no, dir: "ltr" })),
    field("العنوان", input({ name: "address", value: c.address })),
    field("ترتيب الجولة", input({ name: "route_order", value: c.route_order ?? "", inputmode: "numeric", dir: "ltr" }), { hint: "ترتيب المشترك في جولة القراءات" }),
    field("رقم الطبلون", panelInput(store, c.panel), { hint: "تظهر للقارئ أسماء مشتركي الطبلون الذي يختاره فقط" }),
    isNew && field("قراءة العداد الحالية", input({ name: "initial_reading", value: Fmt.plain(c.initial_reading ?? 0), inputmode: "decimal", dir: "ltr" }), { hint: "تُحتسب الفاتورة الأولى ابتداءً من هذه القراءة" }),
    isNew && field("مستحقات سابقة (₪)", input({ name: "opening_balance", value: Fmt.plain(c.opening_balance ?? 0), inputmode: "decimal", dir: "ltr" }), { hint: "في حال وجود مبلغ مستحق سابقاً" }),
    store.isAdmin && field("فئة السعر", select("price_class", [
      ["general", `السعر العام (${Fmt.num(s.price_general)} ₪ للكيلو)`],
      ["special", `استثنائي (${Fmt.num(s.price_special)} ₪ للكيلو)`],
      ...(s.price_tiers ?? []).map((t) => [t.id, `${t.name} (${Fmt.num(t.price)} ₪ للكيلو)`]),
    ], c.price_tier_id && (s.price_tiers ?? []).some((t) => t.id === c.price_tier_id) ? c.price_tier_id : c.is_special ? "special" : "general"), { cls: "field--full", hint: "تُعدَّل الفئات وأسعارها من الإعدادات" }),
    isNew && h("div", { class: "field field--full" }, toggle("charge_fee", c.charge_fee ?? true, `إضافة رسوم اشتراك جديد (${Fmt.money(s.new_sub_fee)})`)),
    field("ملاحظات", h("textarea", { class: "input", name: "notes", value: c.notes ?? "", attrs: { rows: 2 } }), { cls: "field--full" }),
    op?.error && h("p", { class: "alert alert--danger field--full", text: `رفض الخادم إضافة المشترك: ${op.error}. يُرجى تصحيح البيانات ثم الحفظ لإعادة المحاولة.` }),
    err);

  let modal;
  const save = h("button", { class: "btn btn--primary", text: !customer ? "إضافة المشترك" : "حفظ التعديلات", type: "button" });
  save.addEventListener("click", () => busy(save, async () => {
    const d = formData(form);
    if (!d.name) { err.textContent = "الاسم مطلوب"; return; }
    const nid = Fmt.digits(d.national_id).replace(/\D/g, "");
    if (nid && nid.length !== 9) { err.textContent = "يجب أن يتكون رقم الهوية من 9 أرقام"; return; }
    const phone = Fmt.mobile(d.phone);
    if (phone === null) { err.textContent = "رقم الجوال غير صحيح. يجب أن يتكون من 10 أرقام ويبدأ بـ 05"; return; }
    const payload = {
      ...(isNew ? {} : { id: c.id }),
      name: d.name, national_id: nid, phone, meter_no: d.meter_no, address: d.address, notes: d.notes,
      panel: Fmt.digits(d.panel ?? "").trim(),
      route_order: d.route_order ? Number(Fmt.digits(d.route_order)) : undefined,
    };
    if (store.isAdmin) {
      payload.is_special = d.price_class === "special";
      payload.price_tier_id = d.price_class === "general" || d.price_class === "special" ? "" : d.price_class;
    }
    if (isNew) {
      Object.assign(payload, {
        initial_reading: Number(Fmt.digits(d.initial_reading)) || 0,
        opening_balance: Fmt.amount(d.opening_balance) || 0,
        charge_fee: d.charge_fee,
      });
      const row = await saveNewCustomer(app, payload, op, err);
      if (row) modal.close(row);
      return;
    }
    try {
      const res = await api.rpc("save_customer", { p: payload });
      const row = await store.refreshCustomer(res.customer.id);
      Toast.ok(isNew ? "تمت إضافة المشترك" : "تم حفظ التعديلات");
      modal.close(row);
    } catch (e) {
      err.textContent = e.network ? "تتطلب إضافة المشتركين وتعديل بياناتهم اتصالاً بالإنترنت" : e.message;
    }
  }));
  modal = new Modal({ title: isNew ? "مشترك جديد" : "تعديل بيانات المشترك", body: form, size: "lg", footer: [h("button", { class: "btn btn--ghost", text: "إلغاء", type: "button", on: { click: () => modal.close() } }), save] });
  return modal.open();
}

/** الطبلونات الموجودة (مرتّبة طبيعياً: 2 قبل 10) */
export function panelsOf(customers) {
  const coll = new Intl.Collator("ar", { numeric: true, sensitivity: "base" });
  return [...new Set(customers.map((c) => (c.panel ?? "").trim()).filter(Boolean))].sort(coll.compare);
}

/** حقل الطبلون مع اقتراح الطبلونات الموجودة */
export function panelInput(store, value = "", name = "panel") {
  const id = `panels-${Math.random().toString(36).slice(2, 8)}`;
  const inp = input({ name, value: value ?? "", placeholder: "مثال: 3" });
  inp.setAttribute("list", id);
  return h("span", { class: "panel-input" }, inp,
    h("datalist", { id }, panelsOf(store.state.customers).map((p) => h("option", { value: p }))));
}

/** إضافة مشترك جديد عبر صندوق الصادر. بيرجع صف المشترك، أو null إذا رفضه السيرفر (والسبب بـ err) */
async function saveNewCustomer(app, payload, op, err) {
  const { store, outbox } = app;
  const label = `مشترك جديد: ${payload.name}`;
  if (op) {
    // تصحيح مشترك جديد لسا ما تزامن: نفس المعرّف، والعملية بترجع للانتظار
    payload.new_id = op.customer_id;
    await outbox.update(op.id, { args: { p: payload }, label });
    rebuildTemp(app, op.customer_id);
    Toast.ok("تم حفظ التعديلات، وستُعاد محاولة إضافة المشترك");
    return store.customer(op.customer_id);
  }
  // حد الباقة: فحص أولي على الجهاز (السيرفر بيتحقق كمان وقت المزامنة)
  const max = store.state.company?.max_customers;
  if (max && store.state.customers.filter((x) => x.status !== "archived").length >= max) {
    err.textContent = `تم بلوغ الحد الأقصى للمشتركين في باقتك (${max}). يُرجى التواصل مع مطوّر المنصة لترقية الباقة`;
    return null;
  }
  const id = uuid();
  payload.new_id = id;
  const item = await outbox.add({ id, kind: "customer", fn: "save_customer", customer_id: id, label, args: { p: payload } }, { sync: false });
  applyEffect(store, item);
  const offlineMsg = "حُفظ المشترك على الجهاز برقم حساب مؤقت، وستتم مزامنته تلقائياً عند عودة الاتصال بالإنترنت";
  if (navigator.onLine === false) { Toast.show(offlineMsg, { type: "warn", timeout: 6000 }); return store.customer(id); }
  outbox.sync();
  const res = await outbox.waitFor(id);
  if (res.error && !res.error.network) {
    // رفض السيرفر والنموذج لسا مفتوح: بنشيل العملية وبنعرض السبب للتصحيح
    await outbox.discard(id);
    store.removeCustomer(id);
    err.textContent = res.error.message;
    return null;
  }
  if (res.result) {
    const row = await store.refreshCustomer(id).catch(() => null);
    Toast.ok("تمت إضافة المشترك");
    return row ?? store.customer(id);
  }
  Toast.show(offlineMsg, { type: "warn", timeout: 6000 });
  return store.customer(id);
}

/** إعادة بناء الصف المؤقت بعد تعديل بياناته: الإنشاء أولاً، وبعده قراءاته ودفعاته بالترتيب */
export function rebuildTemp(app, customerId) {
  const { store, outbox } = app;
  store.removeCustomer(customerId);
  for (const it of outbox.pendingFor(customerId).sort((a, b) => a.seq - b.seq)) applyEffect(store, it);
}

/** حذف مشترك جديد لسا ما تزامن: عمليته وكل عملياته المعلّقة بتنحذف من الجهاز */
export async function discardTempCustomer(app, customerId) {
  const { store, outbox } = app;
  const n = outbox.pendingFor(customerId).length;
  const ok = await Modal.confirm({
    title: "حذف المشترك الجديد",
    text: `سيُحذف المشترك من هذا الجهاز${n > 1 ? ` مع ${n - 1} عملية مرتبطة به (قراءات ودفعات)` : ""}، ولن يصل إلى الخادم.`,
    danger: true, confirmText: "حذف",
  });
  if (!ok) return false;
  for (const it of outbox.pendingFor(customerId)) await outbox.discard(it.id);
  store.removeCustomer(customerId);
  return true;
}

// ---------- تعديل قراءة (السبب إجباري) ----------
export async function openEditReading(app, customer, reading) {
  const { store, outbox } = app;
  if (!store.writable) return Toast.error("انتهى الاشتراك، والنظام متاح للاطلاع فقط");
  if (customer.current_locked && !store.isAdmin) return Toast.error("أُرسلت الرسالة إلى المشترك، وأصبح التعديل متاحاً للمدير فقط");
  const s = store.state.settings;
  const val = input({ name: "value", value: Fmt.plain(reading.value), inputmode: "decimal", dir: "ltr" });
  const reason = h("textarea", { class: "input", name: "reason", attrs: { rows: 2, placeholder: "مثال: خطأ في الإدخال" } });
  const mc = toggle("meter_change", reading.meter_change, "استبدال عداد / تصحيح (يبدأ العداد الجديد من الصفر)");
  const preview = h("div", { class: "bill-mini" });
  const err = h("p", { class: "field__error" });
  const update = () => {
    const v = Number(Fmt.digits(val.value));
    const meterChange = mc.querySelector("input").checked;
    if (!Number.isFinite(v)) { preview.textContent = ""; return; }
    const b = Billing.preview({ value: v, previous: Number(reading.previous_value), meterChange, price: Number(reading.price), ...Billing.minArgs(s) });
    preview.textContent = `الاستهلاك ${Fmt.num(b.consumption)} · الفاتورة ${Fmt.money(b.final)} (السابقة ${Fmt.money(reading.final_amount)})`;
  };
  val.addEventListener("input", update);
  mc.addEventListener("change", update);
  update();
  const form = h("form", { class: "stack" },
    h("p", { class: "muted", text: `${customer.name} · القراءة السابقة ${Fmt.num(reading.previous_value)} · الحالية ${Fmt.num(reading.value)}` }),
    field("القراءة الصحيحة", val), mc, preview,
    field("سبب التعديل *", reason, { hint: "حقل مطلوب، ويظهر في كشف حساب المشترك وسجل التدقيق" }), err);
  let modal;
  const save = h("button", { class: "btn btn--primary", text: "حفظ التعديل", type: "button" });
  save.addEventListener("click", () => busy(save, async () => {
    const v = Number(Fmt.digits(val.value));
    const meterChange = mc.querySelector("input").checked;
    if (!Number.isFinite(v) || v < 0) { err.textContent = "القراءة غير صحيحة"; return; }
    if (!reason.value.trim()) { err.textContent = "يُرجى إدخال سبب التعديل"; return; }
    if (v < Number(reading.previous_value) && !meterChange) { err.textContent = "القراءة أقل من السابقة. يُرجى تفعيل خيار «استبدال عداد / تصحيح»"; return; }
    const id = uuid();
    await outbox.add({
      id, kind: "edit", fn: "edit_reading", customer_id: customer.id, label: `تعديل قراءة ${customer.name}`,
      args: { p_reading: reading.id, p_value: v, p_reason: reason.value.trim(), p_meter_change: meterChange },
    });
    store.patchCustomer(customer.id, { current_value: v });
    modal.close(true);
    const res = await outbox.waitFor(id);
    if (res.result) Toast.ok("تم حفظ التعديل");
  }));
  modal = new Modal({ title: "تعديل قراءة", body: form, footer: [h("button", { class: "btn btn--ghost", type: "button", text: "إلغاء", on: { click: () => modal.close() } }), save] });
  return modal.open();
}

// ---------- فصل / إعادة توصيل ----------
export async function toggleConnection(app, customer) {
  const disconnect = customer.status !== "disconnected";
  const note = await Modal.prompt({
    title: disconnect ? `فصل ${customer.name}` : `إعادة توصيل ${customer.name}`,
    label: disconnect ? "ملاحظة (مثال: عدم السداد لدورتين)" : "ملاحظة",
    required: false, confirmText: disconnect ? "تأكيد الفصل" : "إعادة التوصيل",
  });
  if (note === null) return;
  try {
    await app.api.rpc("set_customer_status", { p_customer: customer.id, p_action: disconnect ? "disconnect" : "reconnect", p_note: note });
    await app.store.refreshCustomer(customer.id);
    Toast.ok(disconnect ? "تم فصل المشترك" : "تمت إعادة التوصيل");
  } catch (e) {
    Toast.error(e.message);
  }
}

// ---------- تذكير SMS ----------
export async function sendReminders(app, customers) {
  // المشترك الجديد اللي لسا ما تزامن ما إله رسائل على السيرفر
  const withPhone = customers.filter((c) => c.phone && !c._temp);
  if (!withPhone.length) return Toast.error("لا توجد أرقام جوال مسجّلة لهؤلاء المشتركين");
  const s = app.store.state.settings;
  const sample = s.reminder_template.replace("{المجموع}", Fmt.plain(Math.max(0, withPhone[0].balance))).replace("{رقم_التحويل}", s.transfer_number).replace("{الاسم}", withPhone[0].name);
  const ok = await Modal.confirm({
    title: "إرسال تذكير بالسداد",
    text: `سيتم إرسال تذكير إلى ${withPhone.length} مشترك.`,
    details: h("pre", { class: "sms-preview", text: sample }),
    confirmText: `إرسال (${withPhone.length})`,
  });
  if (!ok) return;
  try {
    const ids = await app.api.rpc("queue_messages", { p_kind: "reminder", p_customers: withPhone.map((c) => c.id) });
    const r = await app.api.invoke("send-sms", { action: "send", message_ids: ids });
    if (r.failed) Toast.error(`أُرسل ${r.sent} وتعذّر إرسال ${r.failed}`); else Toast.ok(`تم إرسال التذكير إلى ${r.sent} مشترك`);
  } catch (e) {
    Toast.error(e.message);
  }
}

// ---------- الجولة الافتتاحية وقراءة البداية والدين السابق (المدير) ----------
const needOnline = (e, what) => (e.network ? `يتطلب ${what} اتصالاً بالإنترنت` : e.message);

/** تعديل قراءة البداية: مسموح ما دام المشترك ما إله قراءات بالدورات */
export async function openInitialReading(app, customer) {
  const { store, api } = app;
  if (!store.isAdmin) return Toast.error("تعديل قراءة البداية متاح للمدير فقط");
  if (!store.writable) return Toast.error("انتهى الاشتراك، والنظام متاح للاطلاع فقط");
  const val = input({ name: "value", value: Fmt.plain(customer.initial_reading ?? 0), inputmode: "decimal", dir: "ltr" });
  const reason = h("textarea", { class: "input", name: "reason", attrs: { rows: 2, placeholder: "مثال: القراءة الحقيقية على العداد" } });
  const err = h("p", { class: "field__error" });
  let modal;
  const save = h("button", { class: "btn btn--primary", text: "حفظ", type: "button" });
  save.addEventListener("click", () => busy(save, async () => {
    const v = Number(Fmt.digits(val.value));
    if (!val.value.trim() || !Number.isFinite(v) || v < 0) { err.textContent = "القراءة غير صحيحة"; return; }
    try {
      await api.rpc("set_initial_reading", { p_customer: customer.id, p_value: v, p_reason: reason.value.trim() });
      await store.refreshCustomer(customer.id).catch(() => {});
      modal.close(true);
      Toast.ok(`تم حفظ قراءة البداية: ${Fmt.num(v)}`);
    } catch (e) { err.textContent = needOnline(e, "الحفظ"); }
  }));
  modal = new Modal({
    title: "تعديل قراءة البداية",
    body: h("div", { class: "stack" },
      h("p", { class: "muted", text: `${customer.name} · قراءة البداية الحالية ${Fmt.num(customer.initial_reading)}. تُحتسب أول فاتورة ابتداءً من هذه القراءة.` }),
      field("القراءة الحقيقية على العداد", val), field("السبب", reason, { hint: "يُحفظ في سجل التدقيق" }), err),
    footer: [h("button", { class: "btn btn--ghost", type: "button", text: "إلغاء", on: { click: () => modal.close() } }), save],
  });
  return modal.open();
}

/** إنهاء الجولة الافتتاحية: بعدها يبدأ المدير الدورة الأولى */
export async function finishOpening(app) {
  const { store, api, outbox } = app;
  if (outbox.items.some((i) => i.fn === "submit_opening_reading")) {
    return Toast.error("توجد قراءات افتتاحية بانتظار المزامنة على هذا الجهاز. يُرجى إتمام المزامنة أولاً.");
  }
  const list = store.state.customers.filter((c) => c.status !== "archived" && !c._temp);
  const left = list.filter((c) => !c.opening_read_at).length;
  const ok = await Modal.confirm({
    title: "إنهاء الجولة الافتتاحية", confirmText: "إنهاء الجولة",
    text: left
      ? `لم تُسجَّل القراءة الافتتاحية لـ ${left} من أصل ${list.length} مشترك، وستبقى قراءة البداية المسجّلة لهم سابقاً. يمكن تعديلها لاحقاً من صفحة المشترك قبل أول قراءة.`
      : `سُجّلت القراءات الافتتاحية لجميع المشتركين (${list.length}). بعد الإنهاء يمكن بدء الدورة الأولى.`,
  });
  if (!ok) return false;
  try {
    await api.rpc("finish_opening_round");
    await store.refresh();
    Toast.ok("انتهت الجولة الافتتاحية. يمكن الآن بدء الدورة الأولى من الصفحة الرئيسية.");
    return true;
  } catch (e) { Toast.error(needOnline(e, "إنهاء الجولة")); return false; }
}

/** دين سابق على المشترك (قيد «رصيد افتتاحي»)، أو تصحيحه بقيد بالسالب */
export async function openOpeningBalance(app, customer) {
  const { store, api } = app;
  if (!store.isAdmin) return Toast.error("إدخال الدين السابق متاح للمدير فقط");
  if (!store.writable) return Toast.error("انتهى الاشتراك، والنظام متاح للاطلاع فقط");
  const amount = input({ name: "amount", inputmode: "decimal", dir: "ltr", placeholder: "0" });
  const kind = select("kind", [["debt", "دين سابق على المشترك"], ["fix", "تصحيح (خصم من الدين)"]], "debt");
  const note = input({ name: "note", placeholder: "مثال: دين قبل استخدام التطبيق" });
  const err = h("p", { class: "field__error" });
  let modal;
  const save = h("button", { class: "btn btn--primary", text: "حفظ", type: "button" });
  save.addEventListener("click", () => busy(save, async () => {
    const v = Number(Fmt.digits(amount.value));
    if (!amount.value.trim() || !Number.isFinite(v) || v <= 0) { err.textContent = "يُرجى إدخال مبلغ صحيح"; return; }
    const signed = kind.value === "fix" ? -v : v;
    try {
      const r = await api.rpc("add_opening_balance", { p_customer: customer.id, p_amount: signed, p_note: note.value.trim() });
      await store.refreshCustomer(customer.id).catch(() => {});
      modal.close(true);
      Toast.ok(`تم الحفظ. رصيد ${customer.name}: ${Fmt.money(r.balance)}`);
    } catch (e) { err.textContent = needOnline(e, "الحفظ"); }
  }));
  modal = new Modal({
    title: "إضافة دين سابق",
    body: h("div", { class: "stack" },
      h("p", { class: "muted", text: `${customer.name} · الرصيد الحالي ${Fmt.money(customer.balance)}` }),
      field("النوع", kind), field("المبلغ (₪)", amount), field("ملاحظة", note, { hint: "تظهر في كشف حساب المشترك" }),
      h("p", { class: "muted small", text: "قيود الدفتر لا تُحذف. لتصحيح مبلغ أُدخل بالخطأ، اختر «تصحيح» بنفس المبلغ." }), err),
    footer: [h("button", { class: "btn btn--ghost", type: "button", text: "إلغاء", on: { click: () => modal.close() } }), save],
  });
  return modal.open();
}

/** تغيير العداد (#21، المدير): القراءة الجاية بتنحسب من قراءة العداد الجديد، والرصيد والسجل القديم باقيين */
export async function openMeterChange(app, customer, lastChange = null) {
  const { store, api } = app;
  if (!store.isAdmin) return Toast.error("تغيير العداد متاح للمدير فقط");
  if (!store.writable) return Toast.error("انتهى الاشتراك، والنظام متاح للاطلاع فقط");
  if (store.state.settings?.opening_round) return Toast.error("خلال الجولة الافتتاحية تُعدَّل قراءة البداية مباشرة بدلاً من تغيير العداد");
  const c = store.customer(customer.id) ?? customer;
  // آخر رقم محسوب للمشترك: قراءة الدورة الحالية إن وُجدت، وإلا القراءة السابقة
  // (وإذا تغيّر العداد بعد قراءة الدورة الحالية: قراءة العداد الجديد)
  const changedAfter = lastChange?.after_reading && c.read_this_cycle && lastChange.cycle_no === store.state.cycle?.number;
  const base = Number(changedAfter ? lastChange.new_value : c.read_this_cycle ? c.current_value : c.prev_value ?? c.initial_reading ?? 0);
  const oldFinal = input({ name: "old_final", inputmode: "decimal", dir: "ltr", placeholder: "اختياري" });
  const newVal = input({ name: "new_value", inputmode: "decimal", dir: "ltr", value: "0" });
  const meterNo = input({ name: "meter_no", dir: "ltr", placeholder: c.meter_no || "اختياري" });
  const reason = h("textarea", { class: "input", name: "reason", attrs: { rows: 2, placeholder: "مثال: تلف العداد القديم" } });
  const hint = h("p", { class: "muted small" });
  const err = h("p", { class: "field__error" });
  const num = (el) => (el.value.trim() === "" ? null : Number(Fmt.digits(el.value)));
  const preview = () => {
    const v = num(oldFinal);
    if (v == null || !Number.isFinite(v)) { hint.textContent = "إذا تُركت فارغة، لا يُحتسب استهلاك الفترة الأخيرة على العداد القديم."; return; }
    if (v < base) { hint.textContent = `القراءة أقل من آخر قراءة مسجّلة (${Fmt.num(base)}).`; return; }
    const cons = Math.round((v - base) * 1000) / 1000;
    hint.textContent = c.read_this_cycle || !store.state.cycle || store.state.cycle.status === "closed"
      ? `يُضاف استهلاك ${Fmt.num(cons)} كيلو إلى رصيد المشترك بقيد تسوية بسعر الكيلو.`
      : `تُسجَّل قراءةً للدورة الحالية (استهلاك ${Fmt.num(cons)} كيلو) وتصدر بها فاتورة عادية.`;
  };
  oldFinal.addEventListener("input", preview);
  preview();
  let modal;
  const save = h("button", { class: "btn btn--primary", text: "تغيير العداد", type: "button" });
  save.addEventListener("click", () => busy(save, async () => {
    err.textContent = "";
    const of = num(oldFinal), nv = num(newVal);
    if (of != null && (!Number.isFinite(of) || of < 0)) { err.textContent = "القراءة الأخيرة للعداد القديم غير صحيحة"; return; }
    if (of != null && of < base) { err.textContent = `القراءة الأخيرة للعداد القديم أقل من آخر قراءة مسجّلة (${Fmt.num(base)})`; return; }
    if (nv == null || !Number.isFinite(nv) || nv < 0) { err.textContent = "يُرجى إدخال قراءة العداد الجديد"; return; }
    try {
      const r = await api.rpc("change_meter", { p_customer: c.id, p_new_value: nv, p_old_final: of, p_new_meter_no: meterNo.value.trim() || null, p_reason: reason.value.trim() });
      await store.refreshCustomer(c.id).catch(() => {});
      modal.close(true);
      const amt = Number(r.change?.final_amount ?? 0);
      Toast.ok(`تم تغيير العداد. تُحتسب القراءة القادمة من ${Fmt.num(nv)}${amt ? ` · أُضيف ${Fmt.money(amt)} عن العداد القديم` : ""}`);
    } catch (e) { err.textContent = needOnline(e, "تغيير العداد"); }
  }));
  modal = new Modal({
    title: "تغيير العداد",
    body: h("div", { class: "stack" },
      h("p", { class: "muted", text: `${c.name} · آخر قراءة مسجّلة ${Fmt.num(base)}. يبقى الرصيد والقراءات والفواتير السابقة كما هي للرجوع إليها.` }),
      field("القراءة الأخيرة على العداد القديم", oldFinal), hint,
      field("قراءة العداد الجديد", newVal, { hint: "تُحتسب القراءة القادمة ابتداءً من هذه القراءة" }),
      field("رقم العداد الجديد", meterNo), field("السبب", reason, { hint: "يظهر في سجل قراءات المشترك" }), err),
    footer: [h("button", { class: "btn btn--ghost", type: "button", text: "إلغاء", on: { click: () => modal.close() } }), save],
  });
  return modal.open();
}
