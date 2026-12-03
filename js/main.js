// نقطة البداية: تطبيق «عدّاد»
import { Api } from "./core/api.js";
import { LocalDb } from "./core/localdb.js";
import { Store } from "./core/store.js";
import { Outbox } from "./core/outbox.js";
import { Router } from "./core/router.js";
import { h, mount } from "./core/dom.js";
import { Shell } from "./ui/shell.js";
import { Toast } from "./ui/components.js";
import "./core/install.js"; // لازم يسجّل beforeinstallprompt من أول لحظة
import { errors } from "./core/errors.js";
import { applyEffect } from "./core/effects.js";
import { CustomerHistory } from "./core/history.js";
import { OffSync } from "./core/offsync.js";
import { LoginView } from "./views/login.js";
import { DashboardView } from "./views/dashboard.js";
import { CustomersView } from "./views/customers.js";
import { RoundView } from "./views/round.js";
import { MessagesView } from "./views/messages.js";
import { ReportsView } from "./views/reports.js";
import { SettingsView } from "./views/settings.js";
import { StaffView } from "./views/staff.js";
import { NotificationsView } from "./views/notifications.js";
import { MoreView } from "./views/more.js";
import { maybeShowWhatsNew } from "./views/whatsnew.js";
import { OutboxView } from "./views/outbox.js";
import { PlatformView } from "./views/platform.js";
import { ExpensesView } from "./views/expenses.js";
import { LossView } from "./views/loss.js";
import { CashboxView } from "./views/cashbox.js";

class App {
  root = document.getElementById("app");
  api;
  db = new LocalDb();
  store;
  outbox;
  router = new Router();
  custHistory = new CustomerHistory(this);
  offsync = new OffSync(this);
  shell = null;
  #unsubRealtime = null;
  #started = false;
  #routesAdded = false;

  async start() {
    this.#registerServiceWorker();
    try {
      this.api = new Api();
    } catch (e) {
      mount(this.root, h("div", { class: "fatal" }, h("p", { text: "تعذّر تحميل التطبيق. يُرجى التحقق من الاتصال بالإنترنت ثم إعادة تحميل الصفحة." })));
      return;
    }
    this.store = new Store(this.api, this.db);
    this.outbox = new Outbox(this.api, this.db);
    // بعد أي تحديث من السيرفر: العمليات المعلّقة (ومنها المشتركين الجدد) بترجع تبيّن بالترتيب
    this.store.afterRefresh = () => {
      for (const it of this.outbox.items.sort((a, b) => a.seq - b.seq)) applyEffect(this.store, it);
    };
    this.#wireOutbox();

    const session = await this.api.session();
    if (session?.user) await this.enter(session.user);
    else this.showLogin();

    // تحديث خفيف لما يرجع التطبيق للواجهة
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && navigator.onLine && this.shell) this.#backgroundRefresh();
    });
    // رجع النت: تجديد الجلسة ← رفع العمليات المعلّقة فوراً ← تحديث البيانات
    window.addEventListener("online", async () => {
      if (!this.shell) return;
      await this.api.session();
      await this.outbox.sync();
      this.#backgroundRefresh();
    });
    this.api.onAuthChange((event) => {
      if (event === "SIGNED_OUT" && this.shell) this.showLogin();
    });
  }

  showLogin() {
    this.shell?.destroy();
    this.shell = null;
    this.#unsubRealtime?.();
    const view = new LoginView(this, async (session, gate) => { await this.enter(session.user, true, gate); });
    mount(this.root, view.render());
    if (location.hash) history.replaceState(null, "", location.pathname);
  }

  /** gate: وعد بيستنّاه قبل ما يعرض الرئيسية (حركة شاشة الدخول) */
  async enter(user, fresh = false, gate = null) {
    const [hasCache] = await Promise.all([this.store.init(user), this.outbox.load(user.id)]);
    // في بيانات محفوظة على الجهاز: افتح فوراً منها، والتحديث من السيرفر بالخلفية
    if (hasCache && this.store.profile?.active) {
      await gate;
      this.#mountShell(fresh);
      if (navigator.onLine !== false) this.#backgroundRefresh();
      return;
    }
    if (navigator.onLine !== false || !hasCache) {
      try {
        await this.#refresh();
      } catch (e) {
        if (e.code === "auth") { await this.logout(); Toast.error(e.message); return; }
        if (!hasCache) {
          mount(this.root, h("div", { class: "fatal" },
            h("p", { text: e.network ? "لا يوجد اتصال بالإنترنت. يتطلب تسجيل الدخول لأول مرة اتصالاً بالإنترنت." : `تعذّر تحميل بيانات الحساب: ${e.message}` }),
            h("button", { class: "btn btn--primary", text: "إعادة المحاولة", on: { click: () => location.reload() } }),
            h("button", { class: "btn btn--ghost", text: "تسجيل الخروج", on: { click: () => this.logout() } })));
          return;
        }
      }
    }
    if (!this.store.profile?.active) { await this.logout(); Toast.error("هذا الحساب موقوف. يُرجى التواصل مع مدير الشركة."); return; }
    await gate;
    this.#mountShell(fresh);
  }

  async #backgroundRefresh() {
    try {
      await this.#refresh();
      if (!this.store.profile?.active) { await this.logout(); Toast.error("هذا الحساب موقوف. يُرجى التواصل مع مدير الشركة."); }
    } catch (e) {
      if (e.code === "auth") { await this.logout(); Toast.error(e.message); }
      // غير هيك (ما في نت مثلاً): بنكمّل بالبيانات المحفوظة، والشارة بتبيّن إنه مش متزامن
    }
  }

  /** تحديث من السيرفر. التوكن المنتهي بيتجدد بدل الخروج، والعمليات المعلّقة بتضل ظاهرة */
  async #refresh() {
    try {
      await this.store.refresh();
    } catch (e) {
      if (e.code !== "auth") throw e;
      const s = await this.api.recoverSession();
      if (s === "offline") throw Object.assign(new Error("لا يوجد اتصال بالإنترنت"), { network: true });
      if (s === "invalid") throw e;
      await this.store.refresh();
    }
    this.custHistory.prefetch();
  }

  #mountShell(fresh) {
    const p = this.store.profile;
    errors.attach(this.api);
    this.shell = new Shell(this);
    mount(this.root, this.shell.element);
    this.#routes();
    // بعد الدخول: الرئيسية (بدون ما تنفتح الصفحة مرتين)
    if (fresh) history.replaceState(null, "", "#" + this.homePath());
    if (!this.#started) { this.#started = true; this.router.start(); } else this.router.resolve();

    this.outbox.sync();
    maybeShowWhatsNew(this);
    if (this.store.isAdmin) {
      this.#unsubRealtime = this.api.subscribeNotifications(p.company_id, (n) => this.#onNotification(n));
      this.api.rpc("check_overdue").catch(() => {});
    }
  }

  /** إعادة بناء القوائم (مثلاً بعد تفعيل ميزة من الإعدادات) */
  remountShell() {
    this.shell?.destroy();
    this.shell = new Shell(this);
    mount(this.root, this.shell.element);
    this.router.resolve();
  }

  homePath() {
    if (this.store.isPlatform) return "/platform";
    if (this.store.isAdmin) return "/";
    return "/round";
  }

  #routes() {
    const r = this.router;
    const s = this.store;
    const show = (View, title, guard = () => true) => (params) => {
      if (!this.shell) return;
      if (!guard()) return r.go(this.homePath(), { replace: true });
      const view = new View(this, params);
      this.shell.setView(view, typeof title === "function" ? title(params) : title);
    };
    const admin = () => s.isAdmin;
    const company = () => !s.isPlatform;
    if (this.#routesAdded) return;
    this.#routesAdded = true;
    r.add("/", show(DashboardView, "الرئيسية", () => s.isAdmin || (r.go(this.homePath(), { replace: true }), false)))
      .add("/round", show(RoundView, "جولة القراءات", company))
      .add("/round/:id", show(RoundView, "جولة القراءات", company))
      .add("/customers", show(CustomersView, "المشتركون", () => s.isAdmin || s.can("customers") || s.can("payments")))
      .add("/customer/:id", show(CustomersView, "المشتركون", () => s.isAdmin || s.can("customers") || s.can("payments")))
      .add("/messages", show(MessagesView, "مركز الرسائل", admin))
      .add("/reports", show(ReportsView, "التقارير", () => s.isAdmin || s.can("export")))
      .add("/settings", show(SettingsView, "الإعدادات", admin))
      .add("/cashbox", show(CashboxView, "صندوق الدورة", admin))
      .add("/staff", show(StaffView, "الموظفون", admin))
      .add("/notifications", show(NotificationsView, "الإشعارات", admin))
      .add("/expenses", show(ExpensesView, "المصاريف", () => s.isAdmin && s.features.expenses))
      .add("/loss", show(LossView, "كشف الفاقد", () => s.isAdmin && s.features.loss))
      .add("/outbox", show(OutboxView, "المزامنة", company))
      .add("/more", show(MoreView, "المزيد"))
      .add("/platform", show(PlatformView, "الشركات", () => s.isPlatform));
  }

  #wireOutbox() {
    this.outbox.addEventListener("synced", async ({ detail: { item, result } }) => {
      if (result?.status === "conflict") {
        Toast.show(`تعارض في ${item.label}: القراءة المسجّلة ${result.reading.value}. أُحيلت إلى المدير لمراجعتها.`, { type: "warn", timeout: 7000 });
      }
      if (result?.status === "late") {
        Toast.show(`${item.label}: وصلت بعد بدء دورة جديدة، فلم تُسجَّل في الدورة ${result.cycle}. أُحيلت إلى المدير لإدخالها.`, { type: "warn", timeout: 8000 });
      }
      if (item.customer_id) this.store.refreshCustomer(item.customer_id).catch(() => {});
    });
    this.outbox.addEventListener("failed", ({ detail: { item, error } }) => {
      Toast.error(`${item.label}: ${error.message}`);
      if (item.customer_id) this.store.refreshCustomer(item.customer_id).catch(() => {});
    });
  }

  #onNotification(n) {
    if (!n || n.read_at) return;
    this.store.setState({ unread: (this.store.state.unread ?? 0) + 1 });
    const important = ["reading_edit", "payment", "readings_complete", "overdue", "sms_failed", "conflict", "abnormal"];
    if (important.includes(n.kind)) {
      Toast.show(`${n.title}${n.body ? " — " + n.body : ""}`, { type: n.kind === "sms_failed" || n.kind === "conflict" ? "warn" : "info", timeout: 6000 });
    }
    this.dispatchNotification?.(n);
  }

  async logout() {
    if (this.outbox.pendingCount > 0) {
      const { Modal } = await import("./ui/components.js");
      const ok = await Modal.confirm({
        title: "توجد عمليات غير مُزامَنة",
        text: `توجد ${this.outbox.pendingCount} عملية لم تصل إلى الخادم بعد. عند تسجيل الخروج ستبقى محفوظة على هذا الجهاز، وتتم مزامنتها عند تسجيل الدخول مجدداً بالحساب نفسه.`,
        confirmText: "تسجيل الخروج", danger: true,
      });
      if (!ok) return;
    }
    this.#unsubRealtime?.();
    await this.api.signOut();
    await this.store.clear();
    this.showLogin();
  }

  get isDark() {
    const t = document.documentElement.getAttribute("data-theme");
    return t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  }

  /** تبديل الوضع الداكن/الفاتح بانتقال سلس (View Transitions لو مدعوم، وإلا انتقال ألوان) */
  toggleTheme() {
    const root = document.documentElement;
    const next = this.isDark ? "light" : "dark";
    const apply = () => {
      root.setAttribute("data-theme", next);
      try { localStorage.setItem("addad.theme", next); } catch { /* */ }
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "dark" ? "#070F1D" : "#0B1F3A");
      document.dispatchEvent(new CustomEvent("themechange", { detail: { theme: next } }));
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { apply(); return; }
    if (document.startViewTransition) { document.startViewTransition(apply); return; }
    root.classList.add("theme-anim");
    apply();
    setTimeout(() => root.classList.remove("theme-anim"), 400);
  }

  #registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    // الضغط على إشعار الجوال والتطبيق مفتوح (لو المتصفح ما سمح للـ SW يغيّر الصفحة)
    navigator.serviceWorker.addEventListener("message", (e) => {
      if (e.data?.type === "navigate" && typeof e.data.url === "string" && e.data.url.startsWith("#/")) location.hash = e.data.url;
    });
    navigator.serviceWorker.register("sw.js").then((reg) => {
      reg.addEventListener("updatefound", () => {
        const w = reg.installing;
        w?.addEventListener("statechange", () => {
          if (w.state === "installed" && navigator.serviceWorker.controller) {
            Toast.show("يتوفر إصدار جديد من عدّاد", { timeout: 0, action: { label: "تحديث", run: () => location.reload() } });
          }
        });
      });
    }).catch(() => {});
  }
}

const app = new App();
window.addEventListener("DOMContentLoaded", () => app.start());
