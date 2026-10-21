// ============================================================
//  Edge Function: push-notify
//  إشعارات الجوال (Web Push) لمدير الشركة على الأحداث المهمة.
//  الإجراءات:
//    {notification_id}  ← من الـ trigger بقاعدة البيانات (pg_net). ما بيحتاج دخول:
//                         بيبعت بس إشعار حقيقي جديد ما انبعت قبل، ومرة وحدة.
//    {action:"vapid"}   ← المفتاح العام للاشتراك من المتصفح (بيولّد المفاتيح أول مرة).
//    {action:"test"}    ← إشعار تجربة لأجهزة المدير نفسه (بدها دخول).
//  مفاتيح VAPID بجدول push_settings (service role بس)، وما بتطلع للمتصفح إلا العامة.
//  التشفير (RFC 8291) والتوقيع (VAPID, RFC 8292) بـ Web Crypto مباشرة:
//  مكتبة web-push بتستخدم crypto.Sign من Node، وهاد مش مدعوم بـ Supabase Edge.
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.79.0";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const FRESH_MINUTES = 15; // إشعار أقدم من هيك ما بينبعت على الجوال
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ICON = { reading_edit: "✏️", payment: "💰", readings_complete: "✅", overdue: "⏰", sms_failed: "⚠️", conflict: "⚡", abnormal: "📈" } as Record<string, string>;

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// ---------- Web Push بـ Web Crypto ----------
const enc = new TextEncoder();
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => Uint8Array.from(atob((s + "===".slice((s.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};

class WebPush {
  /** مفاتيح VAPID جديدة: العام (65 بايت) والخاص (32 بايت)، base64url زي web-push */
  static async generateKeys() {
    const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
    const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
    const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
    return { publicKey: b64u(pub), privateKey: jwk.d! };
  }

  static async #signingKey(publicKey: string, privateKey: string) {
    const pub = unb64u(publicKey);
    return crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), d: privateKey, ext: true },
      { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  }

  /** توقيع VAPID: JWT بـ ES256 (WebCrypto بيرجع r||s جاهز لـ JWS) */
  static async #vapidHeader(endpoint: string, subject: string, publicKey: string, privateKey: string) {
    const header = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
    const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
    const key = await WebPush.#signingKey(publicKey, privateKey);
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${header}.${claims}`)));
    return `vapid t=${header}.${claims}.${b64u(sig)}, k=${publicKey}`;
  }

  static async #hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
    const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
  }

  /** تشفير aes128gcm حسب RFC 8291 (سجل واحد) */
  static async #encrypt(p256dh: string, auth: string, payload: Uint8Array) {
    const uaPublic = unb64u(p256dh);
    const authSecret = unb64u(auth);
    const local = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
    const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", local.publicKey));
    const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, local.privateKey, 256));
    const ikm = await WebPush.#hkdf(authSecret, shared, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const cek = await WebPush.#hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
    const nonce = await WebPush.#hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
    const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, concat(payload, new Uint8Array([2]))));
    const rs = new Uint8Array(4);
    new DataView(rs.buffer).setUint32(0, 4096);
    return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
  }

  static async request(sub: { endpoint: string; p256dh: string; auth: string }, payload: string,
    vapid: { subject: string; publicKey: string; privateKey: string }) {
    const body = await WebPush.#encrypt(sub.p256dh, sub.auth, enc.encode(payload));
    return {
      body,
      headers: {
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(24 * 3600),
        Urgency: "high",
        Authorization: await WebPush.#vapidHeader(sub.endpoint, vapid.subject, vapid.publicKey, vapid.privateKey),
      },
    };
  }
}

type Sub = { id: string; endpoint: string; p256dh: string; auth: string };
type Note = { id: string; company_id: string; kind: string; title: string; body: string; data: Record<string, unknown> };

class PushService {
  #db;
  #url: string;

  constructor(url: string, serviceKey: string) {
    this.#url = url;
    this.#db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  /** مفاتيح VAPID + رابط الدالة: بيتولّدوا ويتخزنوا أول مرة، وبعدها ثابتين */
  async #settings() {
    const { data, error } = await this.#db.from("push_settings").select("*").eq("id", 1).maybeSingle();
    if (error) throw new HttpError(500, "جدول push_settings مش موجود، شغّل schema.sql");
    const fnUrl = `${this.#url.replace(/\/$/, "")}/functions/v1/push-notify`;
    if (data?.vapid_public_key && data?.vapid_private_key) {
      if (data.function_url !== fnUrl) {
        await this.#db.from("push_settings").update({ function_url: fnUrl, updated_at: new Date().toISOString() }).eq("id", 1);
      }
      return data as { vapid_public_key: string; vapid_private_key: string };
    }
    const keys = await WebPush.generateKeys();
    // ignoreDuplicates: لو طلبين بنفس اللحظة، الأول بيكسب والثاني بيقرأ نفس المفاتيح
    await this.#db.from("push_settings").upsert({ id: 1, function_url: fnUrl, vapid_public_key: keys.publicKey,
      vapid_private_key: keys.privateKey }, { onConflict: "id", ignoreDuplicates: true });
    const { data: saved } = await this.#db.from("push_settings").select("*").eq("id", 1).single();
    return saved as { vapid_public_key: string; vapid_private_key: string };
  }

  async publicKey() {
    return { status: "ok", public_key: (await this.#settings()).vapid_public_key };
  }

  /** رابط الضغط على الإشعار */
  static #target(n: Note) {
    if (typeof n.data?.customer_id === "string" && UUID_RE.test(n.data.customer_id)) return `#/customer/${n.data.customer_id}`;
    if (n.kind === "overdue") return "#/customers?f=late";
    if (n.kind === "sms_failed") return "#/messages";
    return "#/notifications";
  }

  /** إرسال إشعار حقيقي من الـ trigger (مرة وحدة بس) */
  async deliver(notificationId: unknown) {
    if (typeof notificationId !== "string" || !UUID_RE.test(notificationId)) throw new HttpError(400, "رقم الإشعار غير صالح");
    const { data: kinds } = await this.#db.rpc("push_kinds");
    const since = new Date(Date.now() - FRESH_MINUTES * 60_000).toISOString();
    // «حجز» الإشعار: التحديث بينجح لطلب واحد بس، فما في تكرار
    const { data: claimed, error } = await this.#db.from("notifications")
      .update({ pushed_at: new Date().toISOString() })
      .eq("id", notificationId).is("pushed_at", null).gte("created_at", since).in("kind", kinds ?? [])
      .select("id, company_id, kind, title, body, data");
    if (error) throw new HttpError(500, error.message);
    const n = claimed?.[0] as Note | undefined;
    if (!n) return { status: "skipped" };
    const subs = await this.#adminSubs(n.company_id);
    return { status: "ok", ...(await this.#sendAll(subs, {
      title: `${ICON[n.kind] ?? "🔔"} ${n.title}`, body: n.body ?? "", tag: `addad-${n.kind}-${n.id}`, url: PushService.#target(n),
    })) };
  }

  /** إشعار تجربة لأجهزة المستخدم نفسه */
  async test(authHeader: string | null) {
    const token = (authHeader ?? "").replace(/^Bearer\s+/i, "");
    if (!token) throw new HttpError(401, "سجّل الدخول أولاً");
    const { data, error } = await this.#db.auth.getUser(token);
    if (error || !data?.user) throw new HttpError(401, "الجلسة منتهية، سجّل الدخول من جديد");
    const { data: p } = await this.#db.from("profiles").select("id, role, active").eq("id", data.user.id).maybeSingle();
    if (!p?.active || p.role !== "company_admin") throw new HttpError(403, "إشعارات الجوال للمدير فقط");
    const { data: subs } = await this.#db.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", p.id);
    if (!subs?.length) throw new HttpError(400, "ما في جهاز مفعّل عليه الإشعارات");
    return { status: "ok", ...(await this.#sendAll(subs as Sub[], {
      title: "🔔 تجربة إشعار", body: "إشعارات عدّاد شغّالة على هالجهاز ✅", tag: "addad-test", url: "#/notifications",
    })) };
  }

  /** أجهزة مدراء الشركة الفعّالين بس (الموظف ما بيوصله) */
  async #adminSubs(companyId: string) {
    const { data: admins } = await this.#db.from("profiles").select("id")
      .eq("company_id", companyId).eq("role", "company_admin").eq("active", true);
    const ids = (admins ?? []).map((a) => a.id);
    if (!ids.length) return [];
    const { data: subs } = await this.#db.from("push_subscriptions").select("id, endpoint, p256dh, auth")
      .eq("company_id", companyId).in("user_id", ids);
    return (subs ?? []) as Sub[];
  }

  async #sendAll(subs: Sub[], payload: Record<string, string>) {
    if (!subs.length) return { sent: 0, failed: 0, removed: 0, errors: [] as string[] };
    const keys = await this.#settings();
    const body = JSON.stringify(payload);
    const results = await Promise.all(subs.map((s) => this.#sendOne(s, body, keys)));
    const gone = subs.filter((_, i) => results[i].state === "gone").map((s) => s.id);
    const ok = subs.filter((_, i) => results[i].state === "ok").map((s) => s.id);
    if (gone.length) await this.#db.from("push_subscriptions").delete().in("id", gone);
    if (ok.length) await this.#db.from("push_subscriptions").update({ last_ok_at: new Date().toISOString() }).in("id", ok);
    const errors = results.filter((r) => r.state === "error").map((r) => r.error!);
    if (errors.length) console.error("push errors:", errors.join(" | "));
    return { sent: ok.length, failed: errors.length, removed: gone.length, errors };
  }

  async #sendOne(s: Sub, body: string, keys: { vapid_public_key: string; vapid_private_key: string }) {
    const host = (() => { try { return new URL(s.endpoint).host; } catch { return "?"; } })();
    try {
      const req = await WebPush.request(s, body, {
        // Apple بترفض subject مش صالح، فبنستخدم رابط المشروع نفسه (https)
        subject: new URL(this.#url).origin, publicKey: keys.vapid_public_key, privateKey: keys.vapid_private_key,
      });
      const res = await fetch(PushService.#endpointUrl(s.endpoint), {
        method: "POST", headers: req.headers, body: req.body, signal: AbortSignal.timeout(10000),
      });
      const text = (await res.text().catch(() => "")).slice(0, 160);
      if (res.status === 404 || res.status === 410) return { state: "gone" as const };
      return res.ok ? { state: "ok" as const } : { state: "error" as const, error: `${host}: ${res.status} ${text}`.trim() };
    } catch (e) {
      return { state: "error" as const, error: `${host}: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  /** بالتجربة المحلية بس: PUSH_TEST_REDIRECT بيحوّل https://push.mock لخادم مقلّد. بالإنتاج ما بينضبط */
  static #endpointUrl(endpoint: string) {
    const redirect = Deno.env.get("PUSH_TEST_REDIRECT");
    return redirect && endpoint.startsWith("https://push.mock/") ? redirect + endpoint.slice("https://push.mock".length) : endpoint;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const json = (status: number, data: unknown) =>
    new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  try {
    const service = new PushService(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const body = await req.json().catch(() => ({}));
    if (body?.action === "vapid") return json(200, await service.publicKey());
    if (body?.action === "test") return json(200, await service.test(req.headers.get("Authorization")));
    if (body?.notification_id) return json(200, await service.deliver(body.notification_id));
    throw new HttpError(400, "إجراء غير معروف");
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    return json(status, { error: e instanceof Error ? e.message : "خطأ غير متوقع" });
  }
});
