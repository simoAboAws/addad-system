// ============================================================
//  Edge Function: push-notify
//  إشعارات الجوال (Web Push) لمدير الشركة على الأحداث المهمة.
//  الإجراءات:
//    {notification_id}  ← من الـ trigger بقاعدة البيانات (pg_net). ما بيحتاج دخول:
//                         بيبعت بس إشعار حقيقي جديد ما انبعت قبل، ومرة وحدة.
//    {action:"vapid"}   ← المفتاح العام للاشتراك من المتصفح (بيولّد المفاتيح أول مرة).
//    {action:"test"}    ← إشعار تجربة لأجهزة المدير نفسه (بدها دخول).
//  مفاتيح VAPID بجدول push_settings (service role بس)، وما بتطلع للمتصفح إلا العامة.
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.79.0";
import webpush from "npm:web-push@3.6.7";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const SUBJECT = "mailto:support@addad.local";
const FRESH_MINUTES = 15; // إشعار أقدم من هيك ما بينبعت على الجوال
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ICON = { reading_edit: "✏️", payment: "💰", readings_complete: "✅", overdue: "⏰", sms_failed: "⚠️", conflict: "⚡", abnormal: "📈" } as Record<string, string>;

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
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
    const keys = webpush.generateVAPIDKeys();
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
    if (!subs.length) return { sent: 0, failed: 0, removed: 0 };
    const keys = await this.#settings();
    const body = JSON.stringify(payload);
    const results = await Promise.all(subs.map((s) => this.#sendOne(s, body, keys)));
    const gone = subs.filter((_, i) => results[i] === "gone").map((s) => s.id);
    const ok = subs.filter((_, i) => results[i] === "ok").map((s) => s.id);
    if (gone.length) await this.#db.from("push_subscriptions").delete().in("id", gone);
    if (ok.length) await this.#db.from("push_subscriptions").update({ last_ok_at: new Date().toISOString() }).in("id", ok);
    return { sent: ok.length, failed: results.filter((r) => r === "error").length, removed: gone.length };
  }

  async #sendOne(s: Sub, body: string, keys: { vapid_public_key: string; vapid_private_key: string }) {
    try {
      // التشفير والتوقيع من web-push، والطلب نفسه بـ fetch
      const req = webpush.generateRequestDetails({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
        vapidDetails: { subject: SUBJECT, publicKey: keys.vapid_public_key, privateKey: keys.vapid_private_key },
        TTL: 24 * 3600, urgency: "high",
      });
      const res = await fetch(PushService.#endpointUrl(req.endpoint), {
        method: "POST", headers: req.headers as Record<string, string>, body: req.body as Uint8Array,
        signal: AbortSignal.timeout(10000),
      });
      await res.body?.cancel();
      if (res.status === 404 || res.status === 410) return "gone"; // الجهاز لغى الاشتراك
      return res.ok ? "ok" : "error";
    } catch (_e) {
      return "error";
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
