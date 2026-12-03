// مركز الرسائل: إرسال رسائل الدورة لكل الزبائن بكبسة بعد التأكيد، إعادة الفاشلة، رسائل جماعية
import { h, icon, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Sms } from "../core/billing.js";
import { maybeAskRating } from "./rating.js";
import { Modal, Toast, busy, badge, emptyState, sectionTitle, spinner, select, errorState } from "../ui/components.js";

const STATUS = { pending: ["قيد الانتظار", "muted"], sending: ["جارٍ الإرسال", "info"], sent: ["أُرسلت", "ok"], delivered: ["تم التسليم", "ok"], failed: ["فشل الإرسال", "danger"] };
const KIND = { reading: "فاتورة القراءة", reminder: "تذكير", broadcast: "رسالة جماعية", receipt: "إيصال" };

export class MessagesView {
  #app;
  #el;
  #cycleBox;
  #logBox;
  #messages = [];

  constructor(app) {
    this.#app = app;
    this.#cycleBox = h("section", { class: "card" });
    this.#logBox = h("section", { class: "card" });
    this.#el = h("div", { class: "page messages" }, this.#statusCard(), this.#cycleBox, this.#broadcastCard(), this.#logBox);
    this.#load().then(() => this.#syncDelivery(false));
  }

  get element() { return this.#el; }

  /** تقارير التسليم من tweetsms (تلقائي عند فتح الصفحة إذا في رسائل لسا ما تأكد وصولها) */
  async #syncDelivery(manual) {
    const waiting = this.#messages.some((m) => m.status === "sent" && m.sent_at && Date.now() - new Date(m.sent_at) < 7 * 86400000);
    if (!manual && !waiting) return;
    try {
      const r = await this.#app.api.invoke("send-sms", { action: "dlr" });
      if (manual) Toast.ok(`تم فحص ${r.checked} رسالة: تم التسليم ${r.delivered}، لم تُسلَّم ${r.undelivered}، الجوال مغلق ${r.phone_off}`);
      else if (r.undelivered) Toast.show(`${r.undelivered} رسالة لم تُسلَّم إلى الجوال. يمكنك إعادة إرسالها.`, { type: "warn" });
      if (r.delivered || r.undelivered || r.phone_off) await this.#load();
    } catch (e) {
      if (manual) Toast.error(e.message);
    }
  }

  #statusCard() {
    const st = this.#app.store.state.smsStatus;
    const bal = h("span", { class: "muted" });
    const card = h("section", { class: "card sms-status" },
      h("div", { class: "sms-status__row" },
        h("div", {},
          h("strong", { class: `status-line status-line--${st?.connected ? "ok" : "bad"}` }, icon(st?.connected ? "checkCircle" : "xCircle", 18),
            h("span", { text: st?.connected ? "خدمة الرسائل مفعّلة" : "خدمة الرسائل غير مفعّلة" })),
          h("p", { class: "muted", text: st?.connected ? `اسم المرسل: ${st.sender ?? "—"}` : "يُرجى التواصل مع مطوّر المنصة لربط حساب tweetsms" })),
        st?.connected && h("button", { class: "btn btn--ghost btn--sm", on: { click: (e) => busy(e.currentTarget, async () => {
          try { const r = await this.#app.api.invoke("send-sms", { action: "balance" }); bal.textContent = `الرصيد المتبقي: ${r.balance} رسالة`; }
          catch (err) { Toast.error(err.message); }
        }) } }, icon("refresh", 16), h("span", { text: "الرصيد" }))),
      bal);
    return card;
  }

  async #load() {
    const { api, store } = this.#app;
    const cycle = store.state.cycle;
    mount(this.#cycleBox, h("div", { class: "center-pad" }, spinner()));
    try {
      this.#messages = await api.select("messages", (q) => q.eq("company_id", store.profile.company_id).order("created_at", { ascending: false }).limit(300),
        "id, kind, status, phone, body, parts, error, created_at, sent_at, cycle_id, customer_id, dlr_status");
    } catch (e) {
      mount(this.#cycleBox, errorState(e, () => this.#load(), "يتطلب مركز الرسائل اتصالاً بالإنترنت"));
      return;
    }
    this.#drawCycle(cycle);
    this.#drawLog();
  }

  #drawCycle(cycle) {
    if (!cycle) { mount(this.#cycleBox, emptyState("لا توجد دورة بعد", "message")); return; }
    const mine = this.#messages.filter((m) => m.kind === "reading" && m.cycle_id === cycle.id);
    const count = (s) => mine.filter((m) => s.includes(m.status)).length;
    const failed = mine.filter((m) => m.status === "failed");
    const readings = this.#app.store.state.customers.filter((c) => c.read_this_cycle).length;
    const stuck = mine.filter((m) => m.status === "pending");
    mount(this.#cycleBox,
      sectionTitle(`رسائل الدورة ${cycle.number}`),
      // تنظيم 3/12: سطر تقدّم واحد بدل 4 مربعات
      this.#progress(readings, count(["sent", "delivered"]), count(["delivered"]), failed.length),
      h("div", { class: "row-actions" },
        h("button", { class: "btn btn--amber btn--lg", disabled: !this.#app.store.writable, on: { click: (e) => busy(e.currentTarget, () => this.#preview(cycle)) } },
          icon("send", 20), h("span", { text: "معاينة وإرسال رسائل الدورة" })),
        failed.length > 0 && h("button", { class: "btn btn--danger-ghost", on: { click: (e) => busy(e.currentTarget, () => this.#send(failed.map((m) => m.id), "إعادة إرسال")) } },
          icon("refresh", 18), h("span", { text: `إعادة إرسال الرسائل الفاشلة (${failed.length})` })),
        stuck.length > 0 && h("button", { class: "btn btn--ghost", on: { click: (e) => busy(e.currentTarget, () => this.#send(stuck.map((m) => m.id), "إرسال")) } },
          h("span", { text: `إرسال الرسائل المعلّقة (${stuck.length})` })),
        h("button", { class: "btn btn--ghost btn--sm", on: { click: (e) => busy(e.currentTarget, () => this.#syncDelivery(true)) } },
          icon("refresh", 16), h("span", { text: "تحديث حالة التسليم" }))),
      h("p", { class: "muted small", text: "لا تُرسل الرسالة أكثر من مرة للمشترك نفسه في الدورة ذاتها. وبعد الإرسال، يصبح تعديل القراءة متاحاً للمدير فقط." }));
  }

  #progress(ready, sent, delivered, failed) {
    const pct = ready ? Math.min(100, Math.round((sent / ready) * 100)) : 0;
    const part = (n, label, cls = "") => h("span", { class: `msg-line__part ${cls}` }, h("strong", { text: Fmt.num(n) }), h("span", { text: label }));
    return h("div", { class: "msg-line" },
      h("div", { class: "msg-line__head" }, h("span", { class: "muted", text: "أُرسلت إلى" }),
        h("strong", { class: "msg-line__big" }, h("bdi", { text: `${Fmt.num(sent)} من ${Fmt.num(ready)}` })), h("span", { class: "muted", text: "قراءة جاهزة" })),
      h("div", { class: "progress progress--teal", attrs: { role: "progressbar", "aria-valuenow": String(pct), "aria-valuemin": "0", "aria-valuemax": "100" } }, Object.assign(h("span", { class: "progress__fill" }), { style: `width:${pct}%` })),
      h("div", { class: "msg-line__parts" }, part(delivered, "تم التسليم", "is-ok"), part(failed, "فشلت أو لم تُسلَّم", failed ? "is-bad" : "")));
  }

  #stat(label, n, cls = "") {
    return h("div", { class: `msg-stat msg-stat--${cls}` }, h("strong", { text: String(n) }), h("span", { text: label }));
  }

  async #preview(cycle) {
    const { api } = this.#app;
    let rows;
    try {
      rows = await api.rpc("prepare_cycle_messages", { p_cycle: cycle.id, p_commit: false });
    } catch (e) { Toast.error(e.message); return; }
    const fresh = rows.filter((r) => !r.already && r.phone);
    const noPhone = rows.filter((r) => !r.phone);
    const already = rows.filter((r) => r.already);
    const parts = fresh.reduce((a, r) => a + r.parts, 0);
    if (!rows.length) { Toast.error("لا توجد قراءات في هذه الدورة بعد"); return; }
    // مشتركين نشطين لسا ما انقرأت عداداتهم بهالدورة (فحص 28/11: المعاينة ما كانت بتنبّه)
    const activeList = this.#app.store.state.customers.filter((c) => c.status === "active" && !c._temp && c.current_cycle_id === cycle.id);
    const active = activeList.length;
    const unread = activeList.filter((c) => !c.read_this_cycle).length;

    const list = h("ul", { class: "sms-list" }, fresh.slice(0, 50).map((r) => h("li", {},
      h("div", { class: "sms-list__head" }, h("strong", { text: r.name }), h("span", { class: "muted ltr", text: r.phone }), badge(`${r.parts} رسالة`, "muted")),
      h("pre", { class: "sms-preview", text: r.body }))));
    const ok = await Modal.confirm({
      title: `إرسال رسائل الدورة ${cycle.number}`,
      confirmText: fresh.length ? `إرسال إلى ${fresh.length} مشترك` : "حسناً",
      details: h("div", { class: "stack" },
        h("div", { class: "msg-stats" },
          this.#stat("ستُرسل", fresh.length, "ok"), this.#stat("التكلفة (رسائل)", parts, "amber"),
          this.#stat("أُرسلت سابقاً", already.length), this.#stat("دون رقم جوال", noPhone.length, noPhone.length ? "danger" : "")),
        unread > 0 && h("div", { class: "alert alert--warn alert--icon" }, icon("alert", 18),
          h("span", { text: `لم تُسجَّل قراءات ${unread} من أصل ${active} مشتركاً في هذه الدورة بعد، ولن تصلهم رسائل الآن. يمكن إرسال رسائلهم لاحقاً بعد اكتمال القراءات.` })),
        noPhone.length > 0 && h("p", { class: "muted small", text: `دون رقم جوال: ${noPhone.map((r) => r.name).join("، ")}` }),
        fresh.length ? list : h("p", { text: "تم إرسال جميع الرسائل مسبقاً." }),
        fresh.length > 50 && h("p", { class: "muted", text: `و${fresh.length - 50} رسالة أخرى` })),
    });
    if (!ok || !fresh.length) return;
    try {
      const committed = await api.rpc("prepare_cycle_messages", { p_cycle: cycle.id, p_commit: true });
      const ids = committed.filter((r) => r.message_id && !r.already).map((r) => r.message_id);
      const sent = await this.#send(ids, "إرسال");
      // تقييم التطبيق بعد إرسال رسائل الدورة (مرة وحدة بالدورة)
      if (sent > 0) maybeAskRating(this.#app, cycle);
    } catch (e) { Toast.error(e.message); }
  }

  async #send(ids, verb) {
    const { api, store } = this.#app;
    let sent = 0, failed = 0;
    const t = Toast.show(`جارٍ ${verb} ${ids.length} رسالة…`, { timeout: 0 });
    try {
      for (let i = 0; i < ids.length; i += 100) {
        const r = await api.invoke("send-sms", { action: "send", message_ids: ids.slice(i, i + 100) });
        sent += r.sent; failed += r.failed;
      }
      if (failed) Toast.error(`أُرسلت ${sent} وتعذّر إرسال ${failed}. يمكنك إعادة إرسال الرسائل الفاشلة.`);
      else Toast.ok(`تم إرسال ${sent} رسالة بنجاح`);
    } catch (e) {
      Toast.error(e.message);
    } finally {
      t.remove();
      await Promise.all([this.#load(), store.refresh().catch(() => {})]);
    }
    return sent;
  }

  #broadcastCard() {
    const text = h("textarea", { class: "input", attrs: { rows: 3, placeholder: "مثال: ساعات التشغيل غداً من 6 إلى 12 بسبب أعمال الصيانة" } });
    const counter = h("span", { class: "muted small" });
    const upd = () => { const i = Sms.info(text.value); counter.textContent = `${i.len} حرف · ${i.parts} رسالة لكل مشترك`; };
    text.addEventListener("input", upd);
    upd();
    const audience = select("aud", [["all", "جميع المشتركين الفعّالين"], ["debt", "المشتركون الذين عليهم مستحقات"], ["late", "المتأخرون عن السداد"], ["disconnected", "المشتركون المفصولون"]], "all");
    const send = h("button", { class: "btn btn--primary", disabled: !this.#app.store.writable }, icon("send", 18), h("span", { text: "إرسال" }));
    send.addEventListener("click", () => busy(send, async () => {
      const body = text.value.trim();
      if (!body) { Toast.error("يُرجى كتابة نص الرسالة"); return; }
      const all = this.#app.store.state.customers.filter((c) => c.phone && c.status !== "archived" && !c._temp);
      const targets = {
        all: all.filter((c) => c.status === "active"), debt: all.filter((c) => c.balance > 0),
        late: all.filter((c) => c.pay_status === "late"), disconnected: all.filter((c) => c.status === "disconnected"),
      }[audience.value];
      if (!targets.length) { Toast.error("لا يوجد مشتركون ضمن هذا الاختيار"); return; }
      const parts = Sms.parts(body);
      const ok = await Modal.confirm({
        title: "رسالة جماعية", confirmText: `إرسال إلى ${targets.length}`,
        text: `سيتم الإرسال إلى ${targets.length} مشترك، بتكلفة ${targets.length * parts} رسالة.`,
        details: h("pre", { class: "sms-preview", text: body }),
      });
      if (!ok) return;
      try {
        const ids = await this.#app.api.rpc("queue_messages", { p_kind: "broadcast", p_customers: targets.map((c) => c.id), p_body: body });
        text.value = ""; upd();
        await this.#send(ids, "إرسال");
      } catch (e) { Toast.error(e.message); }
    }));
    // مطويّة افتراضياً عشان ما تشتّت عن رسائل الدورة
    return h("details", { class: "card fold" },
      h("summary", { class: "fold__head" }, icon("message", 20), h("span", { text: "رسالة جماعية" }), h("span", { class: "muted small", text: "إعلان لجميع المشتركين أو لفئة منهم" }), icon("chevronLeft", 18, "fold__chev")),
      h("div", { class: "stack fold__body" }, text, counter, h("div", { class: "row-actions" }, audience, send)));
  }

  #drawLog() {
    const cust = Object.fromEntries(this.#app.store.state.customers.map((c) => [c.id, c]));
    const rows = this.#messages.slice(0, 80);
    mount(this.#logBox, sectionTitle("آخر الرسائل"),
      !rows.length ? emptyState("لم تُرسل أي رسائل بعد", "message") :
        h("ul", { class: "msg-log" }, rows.map((m) => {
          const [label, cls] = m.status === "sent" && m.dlr_status === "phone_off" ? ["الجوال مغلق", "warn"] : STATUS[m.status] ?? ["?", ""];
          return h("li", { class: "msg-log__row" },
            h("div", { class: "msg-log__info" },
              h("strong", { text: cust[m.customer_id]?.name ?? m.phone }),
              h("span", { class: "muted", text: `${KIND[m.kind]} · ${Fmt.dateTime(m.sent_at ?? m.created_at)}${m.error ? " · " + m.error : ""}` })),
            badge(label, cls));
        })));
  }
}
