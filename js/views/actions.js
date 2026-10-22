// عمليات مشتركة بين الشاشات: دفعة، زبون جديد/تعديل، تعديل قراءة، فصل/توصيل، تذكير
import { h, uuid } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Billing } from "../core/billing.js";
import { Modal, Toast, field, input, toggle, formData, busy, METHODS, balanceText } from "../ui/components.js";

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
    h("div", { class: "pay-head" }, h("strong", { text: customer.name }), h("span", { class: "muted", text: `رقم الحساب ${customer.account_no}` }),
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
    const amt = Number(Fmt.digits(amount.value));
    if (!(amt > 0)) { err.textContent = "يُرجى إدخال مبلغ صحيح"; return; }
    const d = formData(form);
    const id = uuid();
    await outbox.add({
      id, kind: "payment", fn: "record_payment", customer_id: customer.id,
      label: `دفعة ${Fmt.money(amt)} من ${customer.name}`,
      args: { p_client_uuid: id, p_customer: customer.id, p_amount: amt, p_method: method, p_reference: d.reference ?? "", p_note: d.note ?? "", p_send_receipt: !!d.receipt },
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
export async function openCustomerForm(app, customer = null) {
  const { store, api } = app;
  if (!store.writable) return Toast.error("انتهى الاشتراك، والنظام متاح للاطلاع فقط");
  const isNew = !customer;
  const c = customer ?? {};
  const s = store.state.settings ?? {};
  const err = h("p", { class: "field__error" });
  const form = h("form", { class: "form-grid" },
    field("الاسم *", input({ name: "name", value: c.name, required: true })),
    field("رقم الجوال", input({ name: "phone", type: "tel", value: c.phone, inputmode: "tel", dir: "ltr", placeholder: "059xxxxxxx" })),
    field("رقم الهوية", input({ name: "national_id", value: c.national_id ?? "", inputmode: "numeric", dir: "ltr", placeholder: "9 أرقام", maxlength: 9 }), { hint: "رقم ثابت لا يتكرر، ويسهّل البحث" }),
    field("رقم العداد", input({ name: "meter_no", value: c.meter_no, dir: "ltr" })),
    field("العنوان", input({ name: "address", value: c.address })),
    field("ترتيب الجولة", input({ name: "route_order", value: c.route_order ?? "", inputmode: "numeric", dir: "ltr" }), { hint: "ترتيب المشترك في جولة القراءات" }),
    isNew && field("قراءة العداد الحالية", input({ name: "initial_reading", value: "0", inputmode: "decimal", dir: "ltr" }), { hint: "تُحتسب الفاتورة الأولى ابتداءً من هذه القراءة" }),
    isNew && field("مستحقات سابقة (₪)", input({ name: "opening_balance", value: "0", inputmode: "decimal", dir: "ltr" }), { hint: "في حال وجود مبلغ مستحق سابقاً" }),
    store.isAdmin && h("div", { class: "field field--full" }, toggle("is_special", c.is_special, `مشترك استثنائي (سعر الكيلو ${Fmt.num(s.price_special)} ₪)`)),
    isNew && h("div", { class: "field field--full" }, toggle("charge_fee", true, `إضافة رسوم اشتراك جديد (${Fmt.money(s.new_sub_fee)})`)),
    field("ملاحظات", h("textarea", { class: "input", name: "notes", value: c.notes ?? "", attrs: { rows: 2 } }), { cls: "field--full" }),
    err);

  let modal;
  const save = h("button", { class: "btn btn--primary", text: isNew ? "إضافة المشترك" : "حفظ التعديلات", type: "button" });
  save.addEventListener("click", () => busy(save, async () => {
    const d = formData(form);
    if (!d.name) { err.textContent = "الاسم مطلوب"; return; }
    const nid = Fmt.digits(d.national_id).replace(/\D/g, "");
    if (nid && nid.length !== 9) { err.textContent = "يجب أن يتكون رقم الهوية من 9 أرقام"; return; }
    const payload = {
      ...(isNew ? {} : { id: c.id }),
      name: d.name, national_id: nid, phone: Fmt.digits(d.phone).replace(/[^\d+]/g, ""), meter_no: d.meter_no, address: d.address, notes: d.notes,
      route_order: d.route_order ? Number(Fmt.digits(d.route_order)) : undefined,
    };
    if (store.isAdmin) payload.is_special = d.is_special;
    if (isNew) Object.assign(payload, {
      initial_reading: Number(Fmt.digits(d.initial_reading)) || 0,
      opening_balance: Number(Fmt.digits(d.opening_balance)) || 0,
      charge_fee: d.charge_fee,
    });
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
  const withPhone = customers.filter((c) => c.phone);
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
