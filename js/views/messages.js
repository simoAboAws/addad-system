// مركز الرسائل: إرسال رسائل الدورة لكل الزبائن بكبسة بعد التأكيد، إعادة الفاشلة، رسائل جماعية
import { h, icon, mount } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { Sms } from "../core/billing.js";
import { Modal, Toast, busy, badge, emptyState, sectionTitle, spinner, select } from "../ui/components.js";

const STATUS = { pending: ["بالانتظار", "muted"], sending: ["عم تنبعت", "info"], sent: ["أُرسلت", "ok"], delivered: ["وصلت ✅", "ok"], failed: ["فشلت", "danger"] };
const KIND = { reading: "قراءة", reminder: "تذكير", broadcast: "جماعية", receipt: "وصل" };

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
      if (manual) Toast.ok(`انفحصت ${r.checked} رسالة: وصلت ${r.delivered}، لم تصل ${r.undelivered}، الجوال مطفي ${r.phone_off}`);
      else if (r.undelivered) Toast.show(`${r.undelivered} رسالة لم تصل للجوال. فيك تعيد إرسالها.`, { type: "warn" });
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
          h("strong", { text: st?.connected ? "الرسائل مربوطة ✅" : "الرسائل غير مربوطة ❌" }),
          h("p", { class: "muted", text: st?.connected ? `اسم المرسل: ${st.sender ?? "—"}` : "تواصل مع مطوّر المنصة ليربط حساب tweetsms" })),
        st?.connected && h("button", { class: "btn btn--ghost btn--sm", on: { click: (e) => busy(e.currentTarget, async () => {
          try { const r = await this.#app.api.invoke("send-sms", { action: "balance" }); bal.textContent = `الرصيد: ${r.balance}`; }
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
      mount(this.#cycleBox, h("p", { class: "muted", text: e.network ? "مركز الرسائل بحاجة نت" : e.message }));
      return;
    }
    this.#drawCycle(cycle);
    this.#drawLog();
  }

  #drawCycle(cycle) {
    if (!cycle) { mount(this.#cycleBox, emptyState("لسا ما في دورة", "message")); return; }
    const mine = this.#messages.filter((m) => m.kind === "reading" && m.cycle_id === cycle.id);
    const count = (s) => mine.filter((m) => s.includes(m.status)).length;
    const failed = mine.filter((m) => m.status === "failed");
    const readings = this.#app.store.state.customers.filter((c) => c.read_this_cycle).length;
    const stuck = mine.filter((m) => m.status === "pending");
    mount(this.#cycleBox,
      sectionTitle(`رسائل الدورة ${cycle.number}`),
      h("div", { class: "msg-stats" },
        this.#stat("قراءات جاهزة", readings), this.#stat("أُرسلت", count(["sent", "delivered"]), "ok"),
        this.#stat("وصلت ✅", count(["delivered"]), "ok"), this.#stat("فشلت / لم تصل", failed.length, failed.length ? "danger" : "")),
      h("div", { class: "row-actions" },
        h("button", { class: "btn btn--amber btn--lg", disabled: !this.#app.store.writable, on: { click: (e) => busy(e.currentTarget, () => this.#preview(cycle)) } },
          icon("send", 20), h("span", { text: "معاينة وإرسال رسائل الدورة" })),
        failed.length > 0 && h("button", { class: "btn btn--danger-ghost", on: { click: (e) => busy(e.currentTarget, () => this.#send(failed.map((m) => m.id), "إعادة إرسال")) } },
          icon("refresh", 18), h("span", { text: `إعادة إرسال الفاشلة (${failed.length})` })),
        stuck.length > 0 && h("button", { class: "btn btn--ghost", on: { click: (e) => busy(e.currentTarget, () => this.#send(stuck.map((m) => m.id), "إرسال")) } },
          h("span", { text: `إرسال المعلّقة (${stuck.length})` })),
        h("button", { class: "btn btn--ghost", on: { click: (e) => busy(e.currentTarget, () => this.#syncDelivery(true)) } },
          icon("refresh", 18), h("span", { text: "تحديث حالة التسليم" }))),
      h("p", { class: "muted small", text: "الرسالة ما بتنبعت مرتين لنفس الزبون بنفس الدورة. بعد الإرسال، تعديل القراءة صار للمدير بس." }));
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
    if (!rows.length) { Toast.error("ما في قراءات بهالدورة لسا"); return; }

    const list = h("ul", { class: "sms-list" }, fresh.slice(0, 50).map((r) => h("li", {},
      h("div", { class: "sms-list__head" }, h("strong", { text: r.name }), h("span", { class: "muted ltr", text: r.phone }), badge(`${r.parts} رسالة`, "muted")),
      h("pre", { class: "sms-preview", text: r.body }))));
    const ok = await Modal.confirm({
      title: `إرسال رسائل الدورة ${cycle.number}`,
      confirmText: fresh.length ? `إرسال لـ ${fresh.length} زبون` : "تمام",
      details: h("div", { class: "stack" },
        h("div", { class: "msg-stats" },
          this.#stat("رح تنبعت", fresh.length, "ok"), this.#stat("التكلفة (رسائل)", parts, "amber"),
          this.#stat("انبعتت قبل", already.length), this.#stat("بدون جوال", noPhone.length, noPhone.length ? "danger" : "")),
        noPhone.length > 0 && h("p", { class: "muted small", text: `بدون رقم: ${noPhone.map((r) => r.name).join("، ")}` }),
        fresh.length ? list : h("p", { text: "كل الرسائل انبعتت قبل." }),
        fresh.length > 50 && h("p", { class: "muted", text: `+ ${fresh.length - 50} رسالة كمان` })),
    });
    if (!ok || !fresh.length) return;
    try {
      const committed = await api.rpc("prepare_cycle_messages", { p_cycle: cycle.id, p_commit: true });
      const ids = committed.filter((r) => r.message_id && !r.already).map((r) => r.message_id);
      await this.#send(ids, "إرسال");
    } catch (e) { Toast.error(e.message); }
  }

  async #send(ids, verb) {
    const { api, store } = this.#app;
    let sent = 0, failed = 0;
    const t = Toast.show(`جار ${verb} ${ids.length} رسالة…`, { timeout: 0 });
    try {
      for (let i = 0; i < ids.length; i += 100) {
        const r = await api.invoke("send-sms", { action: "send", message_ids: ids.slice(i, i + 100) });
        sent += r.sent; failed += r.failed;
      }
      if (failed) Toast.error(`انبعتت ${sent} وفشلت ${failed}. فيك تعيد إرسال الفاشلة.`);
      else Toast.ok(`انبعتت ${sent} رسالة ✅`);
    } catch (e) {
      Toast.error(e.message);
    } finally {
      t.remove();
      await Promise.all([this.#load(), store.refresh().catch(() => {})]);
    }
  }

  #broadcastCard() {
    const text = h("textarea", { class: "input", attrs: { rows: 3, placeholder: "مثال: ساعات التشغيل بكرا من 6 لـ 12 بسبب الصيانة" } });
    const counter = h("span", { class: "muted small" });
    const upd = () => { const i = Sms.info(text.value); counter.textContent = `${i.len} حرف · ${i.parts} رسالة لكل زبون`; };
    text.addEventListener("input", upd);
    upd();
    const audience = select("aud", [["all", "كل الزبائن الفعّالين"], ["debt", "اللي عليهم دين"], ["late", "المتأخرين"], ["disconnected", "المفصولين"]], "all");
    const send = h("button", { class: "btn btn--primary", disabled: !this.#app.store.writable }, icon("send", 18), h("span", { text: "إرسال" }));
    send.addEventListener("click", () => busy(send, async () => {
      const body = text.value.trim();
      if (!body) { Toast.error("اكتب نص الرسالة"); return; }
      const all = this.#app.store.state.customers.filter((c) => c.phone && c.status !== "archived");
      const targets = {
        all: all.filter((c) => c.status === "active"), debt: all.filter((c) => c.balance > 0),
        late: all.filter((c) => c.pay_status === "late"), disconnected: all.filter((c) => c.status === "disconnected"),
      }[audience.value];
      if (!targets.length) { Toast.error("ما في زبائن بهالاختيار"); return; }
      const parts = Sms.parts(body);
      const ok = await Modal.confirm({
        title: "رسالة جماعية", confirmText: `إرسال لـ ${targets.length}`,
        text: `رح تنبعت لـ ${targets.length} زبون. التكلفة ${targets.length * parts} رسالة.`,
        details: h("pre", { class: "sms-preview", text: body }),
      });
      if (!ok) return;
      try {
        const ids = await this.#app.api.rpc("queue_messages", { p_kind: "broadcast", p_customers: targets.map((c) => c.id), p_body: body });
        text.value = ""; upd();
        await this.#send(ids, "إرسال");
      } catch (e) { Toast.error(e.message); }
    }));
    return h("section", { class: "card" }, sectionTitle("رسالة جماعية"),
      h("div", { class: "stack" }, text, counter, h("div", { class: "row-actions" }, audience, send)));
  }

  #drawLog() {
    const cust = Object.fromEntries(this.#app.store.state.customers.map((c) => [c.id, c]));
    const rows = this.#messages.slice(0, 80);
    mount(this.#logBox, sectionTitle("آخر الرسائل"),
      !rows.length ? emptyState("لسا ما انبعت شي", "message") :
        h("ul", { class: "msg-log" }, rows.map((m) => {
          const [label, cls] = m.status === "sent" && m.dlr_status === "phone_off" ? ["الجوال مطفي", "warn"] : STATUS[m.status] ?? ["?", ""];
          return h("li", { class: "msg-log__row" },
            h("div", { class: "msg-log__info" },
              h("strong", { text: cust[m.customer_id]?.name ?? m.phone }),
              h("span", { class: "muted", text: `${KIND[m.kind]} · ${Fmt.dateTime(m.sent_at ?? m.created_at)}${m.error ? " · " + m.error : ""}` })),
            badge(label, cls));
        })));
  }
}
