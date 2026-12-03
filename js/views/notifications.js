// الإشعارات + سجل التدقيق (مين، شو، قبل وبعد، الوقت)
import { h, mount, icon } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { PushClient } from "../core/push.js";
import { emptyState, spinner, sectionTitle, Toast, busy, errorState } from "../ui/components.js";

const ENTITY = { customers: "مشترك", readings: "قراءة", payments: "دفعة", company_settings: "الإعدادات", profiles: "حساب", cycles: "دورة", disconnections: "فصل/إعادة توصيل", companies: "الشركة", expenses: "مصروف", main_meter_readings: "العداد الرئيسي" };
const ACTION = { insert: "إضافة", update: "تعديل", delete: "حذف" };
const ICON = { reading_edit: "edit", payment: "wallet", readings_complete: "checkCircle", overdue: "clock", sms_failed: "alert", conflict: "zap", abnormal: "trendingUp", readings_batch: "list" };
const HIDDEN_KEYS = new Set(["id", "company_id", "created_at", "updated_at", "created_by", "entered_by", "client_uuid", "customer_id", "cycle_id"]);

export class NotificationsView {
  #app;
  #el;
  #tab = "notes";
  #body;
  #profiles = {};
  #push;
  #pushCard;

  constructor(app) {
    this.#app = app;
    this.#body = h("div", {});
    const tabs = h("div", { class: "tabs" }, [["notes", "الإشعارات"], ["audit", "سجل التدقيق"]].map(([id, label]) =>
      h("button", { class: `tabs__btn ${id === this.#tab ? "is-active" : ""}`, text: label, on: { click: (e) => {
        this.#tab = id;
        tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("is-active", b === e.currentTarget));
        this.#load();
      } } })));
    this.#push = new PushClient(app.api);
    this.#pushCard = h("section", { class: "card push-card" });
    this.#el = h("div", { class: "page" }, this.#pushCard, h("section", { class: "card" }, tabs, this.#body));
    this.#drawPush();
    this.#load();
  }

  // ---------- إشعارات الجوال لهالجهاز ----------
  async #drawPush() {
    let st;
    try { st = await this.#push.status(); } catch { st = "unsupported"; }
    const TEXT = {
      on: ["مفعّلة على هذا الجهاز", "ستصلك الإشعارات على الجوال حتى عند إغلاق التطبيق: تعديل قراءة، تسجيل دفعة، اكتمال القراءات، انتهاء مهلة السداد، وتعذّر إرسال رسالة."],
      off: ["غير مفعّلة على هذا الجهاز", "فعّلها لتصلك التنبيهات المهمة على الجوال حتى عند إغلاق التطبيق."],
      denied: ["تم رفض الإشعارات من المتصفح", "افتح إعدادات المتصفح أو الجوال، ثم «الإشعارات»، واسمح لتطبيق عدّاد، ثم عُد إلى هذه الصفحة."],
      "ios-home": ["على الآيفون: يُرجى إضافة التطبيق إلى الشاشة الرئيسية أولاً", "من Safari: اضغط زر المشاركة، ثم «إضافة إلى الشاشة الرئيسية»، وافتح عدّاد من الأيقونة وفعّل الإشعارات من هذه الصفحة."],
      unsupported: ["هذا المتصفح لا يدعم إشعارات الجوال", "يُرجى استخدام Chrome على أندرويد أو الكمبيوتر، أو التطبيق المضاف إلى الشاشة الرئيسية على الآيفون."],
    }[st];
    const actions = [];
    if (st === "off") {
      actions.push(h("button", { class: "btn btn--primary", text: "تفعيل إشعارات الجوال", on: { click: (e) => this.#pushAction(e.currentTarget, () => this.#push.enable(), "تم تفعيل إشعارات الجوال") } }));
    }
    if (st === "on") {
      actions.push(
        h("button", { class: "btn btn--primary", text: "إرسال إشعار تجريبي", on: { click: (e) => this.#pushAction(e.currentTarget, async () => {
          const r = await this.#push.test();
          if (!r.sent) {
            const why = r.errors?.[0] ? ` (${r.errors[0]})` : r.removed ? " (ألغى الجهاز الاشتراك، يُرجى التفعيل مجدداً)" : "";
            throw new Error("لم يصل الإشعار إلى الجهاز" + why);
          }
        }, "تم إرسال الإشعار التجريبي، وسيصلك خلال لحظات") } }),
        h("button", { class: "btn btn--ghost", text: "إيقاف على هذا الجهاز", on: { click: (e) => this.#pushAction(e.currentTarget, () => this.#push.disable(), "تم إيقاف إشعارات الجوال على هذا الجهاز") } }));
    }
    mount(this.#pushCard,
      h("div", { class: "push-card__head" },
        h("span", { class: `push-card__icon ${st === "on" ? "is-on" : ""}` }, icon(st === "on" ? "bell" : "bellOff", 24)),
        h("div", {},
          h("strong", { text: "إشعارات الجوال: " + TEXT[0] }),
          st !== "on" && h("p", { class: "muted small", text: TEXT[1] }))),
      actions.length ? h("div", { class: "push-card__actions" }, actions) : null);
  }

  async #pushAction(btn, fn, okText) {
    try {
      await busy(btn, fn);
      Toast.ok(okText);
    } catch (e) {
      Toast.error(e.network ? "تتطلب هذه العملية اتصالاً بالإنترنت" : e.message);
    }
    this.#drawPush();
  }

  get element() { return this.#el; }

  async #load() {
    mount(this.#body, h("div", { class: "center-pad" }, spinner()));
    const { api, store } = this.#app;
    const cid = store.profile.company_id;
    try {
      const people = await api.select("profiles", (q) => q.eq("company_id", cid), "id, full_name, username");
      this.#profiles = Object.fromEntries(people.map((p) => [p.id, p.full_name || p.username]));
      if (this.#tab === "notes") {
        const rows = await api.select("notifications", (q) => q.eq("company_id", cid).order("created_at", { ascending: false }).limit(100));
        this.#drawNotes(rows);
        if (rows.some((r) => !r.read_at)) {
          await api.rpc("mark_notifications_read", {});
          store.setState({ unread: 0 });
        }
      } else {
        const rows = await api.select("audit_log", (q) => q.eq("company_id", cid).order("created_at", { ascending: false }).limit(150));
        this.#drawAudit(rows);
      }
    } catch (e) {
      mount(this.#body, errorState(e, () => this.#load()));
    }
  }

  /** تنظيم 3/12: الإشعارات مجمّعة حسب اليوم، وأول 30 مع «عرض المزيد» */
  #drawNotes(rows) {
    if (!rows.length) { mount(this.#body, emptyState("لا توجد إشعارات", "bell")); return; }
    const list = h("div", { class: "notif-days" });
    const more = h("button", { class: "btn btn--ghost btn--block", type: "button" });
    let shown = 0, lastDay = null, ul = null;
    const dayOf = (d) => {
      const x = new Date(d); const t = new Date();
      const diff = Math.round((new Date(t.toDateString()) - new Date(x.toDateString())) / 86400000);
      return diff === 0 ? "اليوم" : diff === 1 ? "أمس" : Fmt.dayDate(x);
    };
    const draw = () => {
      for (const n of rows.slice(shown, shown + 30)) {
        const day = dayOf(n.created_at);
        if (day !== lastDay) { lastDay = day; ul = h("ul", { class: "notif-list" }); list.append(h("h3", { class: "notif-day", text: day }), ul); }
        ul.append(h("li", { class: `notif ${n.read_at ? "" : "is-unread"}` },
          h("span", { class: `notif__icon notif__icon--${n.kind}` }, icon(ICON[n.kind] ?? "bell", 20)),
          h("div", { class: "notif__text" },
            n.data?.customer_id ? h("a", { href: `#/customer/${n.data.customer_id}` }, h("strong", { text: n.title })) : h("strong", { text: n.title }),
            n.body && h("span", { class: "muted", text: n.body })),
          h("time", { class: "muted small", text: Fmt.time(n.created_at) })));
      }
      shown = Math.min(rows.length, shown + 30);
      more.hidden = shown >= rows.length;
      more.textContent = `عرض المزيد (${Fmt.num(rows.length - shown)})`;
    };
    more.addEventListener("click", draw);
    draw();
    mount(this.#body, list, more);
  }

  #drawAudit(rows) {
    if (!rows.length) { mount(this.#body, emptyState("لا توجد عمليات مسجّلة", "list")); return; }
    mount(this.#body, sectionTitle("آخر 150 عملية"), h("ul", { class: "audit-list" }, rows.map((r) => {
      const who = r.actor ? this.#profiles[r.actor] ?? "حساب آخر" : "النظام";
      const name = r.after?.name ?? r.before?.name;
      return h("li", { class: "audit" },
        h("div", { class: "audit__head" },
          h("strong", { text: `${who}: ${ACTION[r.action] ?? r.action} ${ENTITY[r.entity] ?? r.entity}${name ? " · " + name : ""}` }),
          h("time", { class: "muted small", text: Fmt.dateTime(r.created_at) })),
        r.action === "update" && h("div", { class: "audit__diff" }, this.#diff(r.before, r.after)));
    })));
  }

  #diff(b, a) {
    if (!b || !a) return null;
    return Object.keys(a).filter((k) => !HIDDEN_KEYS.has(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k])).slice(0, 6).map((k) =>
      h("span", { class: "diff" }, h("code", { text: k }), ": ", h("del", { text: short(b[k]) }), " ← ", h("ins", { text: short(a[k]) })));
  }
}

function short(v) {
  const s = v !== null && typeof v === "object" ? JSON.stringify(v) : String(v ?? "—");
  return s.length > 60 ? s.slice(0, 57) + "…" : s;
}
