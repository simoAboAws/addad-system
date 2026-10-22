// إشعارات الجوال (Web Push) للمدير: الاشتراك والإلغاء والتجربة لهالجهاز.
// الإرسال نفسه من السيرفر (Edge Function: push-notify).

export class PushClient {
  #api;

  constructor(api) {
    this.#api = api;
  }

  static get supported() {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }

  /** الآيفون: الإشعارات بتشتغل بس من التطبيق المضاف للشاشة الرئيسية */
  static get needsHomeScreen() {
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
    return ios && !standalone;
  }

  async #registration() {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) return reg;
    return navigator.serviceWorker.ready;
  }

  /** "on" | "off" | "denied" | "unsupported" | "ios-home" */
  async status() {
    if (PushClient.needsHomeScreen) return "ios-home";
    if (!PushClient.supported) return "unsupported";
    if (Notification.permission === "denied") return "denied";
    // أول فتح: الـ Service Worker لسا عم يتثبّت، فما بنستنّاه أكثر من 3 ثواني
    const reg = await Promise.race([this.#registration(), new Promise((r) => setTimeout(() => r(null), 3000))]);
    const sub = await reg?.pushManager.getSubscription();
    return sub && Notification.permission === "granted" ? "on" : "off";
  }

  async enable() {
    if (!PushClient.supported) throw new Error("هذا المتصفح لا يدعم إشعارات الجوال");
    const perm = await Notification.requestPermission();
    if (perm !== "granted") throw new Error("يجب السماح بالإشعارات من إعدادات المتصفح");
    const { public_key: key } = await this.#api.invoke("push-notify", { action: "vapid" });
    const reg = await this.#registration();
    let sub = await reg.pushManager.getSubscription();
    // اشتراك قديم بمفتاح مختلف: لازم يتجدد
    if (sub && PushClient.#b64(sub.options?.applicationServerKey) !== key.replace(/=+$/, "")) {
      await sub.unsubscribe();
      sub = null;
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: PushClient.#bytes(key) });
    const j = sub.toJSON();
    await this.#api.rpc("push_subscribe", {
      p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth, p_ua: navigator.userAgent,
    });
  }

  async disable() {
    const reg = await this.#registration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await this.#api.rpc("push_unsubscribe", { p_endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe();
  }

  test() {
    return this.#api.invoke("push-notify", { action: "test" });
  }

  static #bytes(b64url) {
    const b64 = (b64url + "=".repeat((4 - (b64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  }

  static #b64(buf) {
    if (!buf) return "";
    return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
}
