// ============================================================
//  Edge Function: send-sms
//  الإرسال عبر tweetsms.ps. المفتاح بينقرأ هون بس، وما بيطلع للمتصفح ولا بينكتب بأي log.
//  الإجراءات: send {message_ids} / balance
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.79.0";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// ---------- مزوّد tweetsms (الـ API القديم) ----------
// ⚠️ أسماء المعاملات وأكواد الرد لسا بانتظار نص صفحة المطوّر. عدّلها هون بس.
class TweetSmsProvider {
  static BASE = "https://tweetsms.ps/api.php";
  #apiKey: string;
  #sender: string;
  #dryRun: boolean;

  constructor(apiKey: string, sender: string, dryRun = false) {
    this.#apiKey = apiKey;
    this.#sender = sender;
    this.#dryRun = dryRun;
  }

  // 0599123456 → 970599123456؟ أو 972؟ (معلّق: حسب ما بتطلب tweetsms)
  static normalizePhone(raw: string) {
    const prefix = Deno.env.get("SMS_COUNTRY_PREFIX") ?? "972";
    let p = String(raw).replace(/[^\d]/g, "");
    if (p.startsWith("00")) p = p.slice(2);
    if (p.startsWith("0")) p = prefix + p.slice(1);
    return p;
  }

  async send(phone: string, text: string): Promise<{ ok: boolean; id?: string; error?: string }> {
    const to = TweetSmsProvider.normalizePhone(phone);
    if (to.length < 11) return { ok: false, error: "رقم الجوال غير صحيح" };
    if (this.#dryRun) {
      return to.endsWith("0000") ? { ok: false, error: "تجربة: رقم مرفوض" } : { ok: true, id: "dry-" + crypto.randomUUID().slice(0, 8) };
    }
    const url = new URL(TweetSmsProvider.BASE);
    url.searchParams.set("comm", "sendsms");
    url.searchParams.set("api_key", this.#apiKey);
    url.searchParams.set("to", to);
    url.searchParams.set("message", text);
    url.searchParams.set("sender", this.#sender);
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
      const body = (await res.text()).trim();
      return TweetSmsProvider.parseSend(res.ok, body);
    } catch (_e) {
      return { ok: false, error: "تعذّر الاتصال بمزوّد الرسائل" };
    }
  }

  // الرد المتوقع: رقم موجب = نجاح (معرّف الرسالة)، رقم سالب أو نص = خطأ
  static parseSend(httpOk: boolean, body: string) {
    if (!httpOk) return { ok: false, error: `HTTP error: ${body.slice(0, 120)}` };
    const m = body.match(/-?\d+/);
    const n = m ? Number(m[0]) : NaN;
    if (/error|fail|invalid|خطأ/i.test(body) || (Number.isFinite(n) && n < 0) || n === 0) {
      return { ok: false, error: `رد المزوّد: ${body.slice(0, 120)}` };
    }
    return { ok: true, id: body.slice(0, 80) };
  }

  async balance(): Promise<string> {
    if (this.#dryRun) return "999 (تجربة)";
    const url = new URL(TweetSmsProvider.BASE);
    url.searchParams.set("comm", "chk_balance");
    url.searchParams.set("api_key", this.#apiKey);
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    return (await res.text()).trim().slice(0, 60);
  }

  // فحص الربط: طلب الرصيد وإرجاع رد tweetsms كما هو (بدون إرسال رسائل وبدون صرف رصيد)
  async probe() {
    if (this.#dryRun) return { reached: true, http_status: 200, response: "999 (تجربة)", ms: 1 };
    const url = new URL(TweetSmsProvider.BASE);
    url.searchParams.set("comm", "chk_balance");
    url.searchParams.set("api_key", this.#apiKey);
    const t0 = Date.now();
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      const text = (await res.text()).trim().split(this.#apiKey).join("***").slice(0, 300);
      return { reached: true, http_status: res.status, response: text, ms: Date.now() - t0 };
    } catch (e) {
      return { reached: false, error: e instanceof Error ? e.message : String(e), ms: Date.now() - t0 };
    }
  }
}

class SmsService {
  #db;
  #caller: { id: string; role: string; company_id: string | null; permissions: Record<string, boolean> } | null = null;

  constructor(url: string, serviceKey: string) {
    this.#db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async authenticate(authHeader: string | null) {
    const token = (authHeader ?? "").replace(/^Bearer\s+/i, "");
    const { data, error } = await this.#db.auth.getUser(token);
    if (error || !data?.user) throw new HttpError(401, "الجلسة منتهية، سجّل الدخول من جديد");
    const { data: p } = await this.#db.from("profiles").select("id, role, company_id, permissions, active")
      .eq("id", data.user.id).maybeSingle();
    if (!p?.active) throw new HttpError(403, "الحساب موقوف");
    // مطوّر المنصة بيقدر يفحص ربط أي شركة (بدون إرسال)
    if (p.role === "platform_admin") { this.#caller = p; return; }
    if (!p.company_id) throw new HttpError(403, "الحساب غير مرتبط بشركة");
    const { data: co } = await this.#db.from("companies").select("status, expires_at").eq("id", p.company_id).single();
    if (co?.status !== "active" || (co.expires_at && co.expires_at < new Date().toISOString().slice(0, 10))) {
      throw new HttpError(403, "انتهى اشتراك الشركة: الإرسال موقوف");
    }
    this.#caller = p;
  }

  get #isAdmin() { return this.#caller!.role === "company_admin"; }

  #requireCompany() {
    if (!this.#caller!.company_id) throw new HttpError(403, "هالعملية لحسابات الشركات");
  }

  async #provider() {
    this.#requireCompany();
    const { data: s } = await this.#db.from("company_secrets").select("sms_api_key, sms_sender")
      .eq("company_id", this.#caller!.company_id).maybeSingle();
    const dry = Deno.env.get("SMS_DRY_RUN") === "1";
    if (!dry && !s?.sms_api_key) throw new HttpError(400, "الرسائل غير مربوطة. تواصل مع مطوّر المنصة");
    return new TweetSmsProvider(s?.sms_api_key ?? "", s?.sms_sender ?? "", dry);
  }

  async send(ids: string[]) {
    if (!Array.isArray(ids) || ids.length === 0) return { status: "ok", sent: 0, failed: 0 };
    if (ids.length > 1000) throw new HttpError(400, "عدد كبير، قسّم الإرسال");
    const provider = await this.#provider();

    // حجز الرسائل (pending/failed → sending) عشان ما تنبعت مرتين
    let q = this.#db.from("messages").update({ status: "sending" })
      .in("id", ids).eq("company_id", this.#caller!.company_id).in("status", ["pending", "failed"]);
    if (!this.#isAdmin) {
      if (!this.#caller!.permissions?.payments) throw new HttpError(403, "الإرسال للمدير فقط");
      q = q.eq("kind", "receipt");
    }
    const { data: msgs, error } = await q.select("id, phone, body, attempts, cycle_id, kind, customer_id");
    if (error) throw new HttpError(400, error.message);

    let sent = 0, failed = 0;
    const queue = [...(msgs ?? [])];
    const worker = async () => {
      for (let m = queue.shift(); m; m = queue.shift()) {
        const r = await provider.send(m.phone, m.body);
        if (r.ok) sent++; else failed++;
        await this.#db.from("messages").update(r.ok
          ? { status: "sent", provider_id: r.id, error: null, sent_at: new Date().toISOString(), attempts: m.attempts + 1 }
          : { status: "failed", error: r.error, attempts: m.attempts + 1 }).eq("id", m.id);
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));

    await this.#afterSend(msgs ?? [], failed);
    return { status: "ok", sent, failed };
  }

  async #afterSend(msgs: Array<{ cycle_id: string | null; kind: string }>, failed: number) {
    const cid = this.#caller!.company_id;
    if (failed > 0) {
      await this.#db.from("notifications").insert({
        company_id: cid, kind: "sms_failed", title: `فشل إرسال ${failed} رسالة`,
        body: "افتح مركز الرسائل وأعد إرسال الفاشلة", data: {},
      });
    }
    // الدورة صارت «مرسلة» إذا كل رسائل القراءات انبعتت
    const cycles = [...new Set(msgs.filter((m) => m.kind === "reading" && m.cycle_id).map((m) => m.cycle_id))];
    for (const cycleId of cycles) {
      const { count } = await this.#db.from("messages").select("id", { count: "exact", head: true })
        .eq("cycle_id", cycleId).eq("kind", "reading").in("status", ["pending", "sending", "failed"]);
      if (!count) {
        await this.#db.from("cycles").update({ status: "sent", sent_at: new Date().toISOString() })
          .eq("id", cycleId).eq("status", "open");
      }
    }
  }

  async balance() {
    if (!this.#isAdmin) throw new HttpError(403, "للمدير فقط");
    const provider = await this.#provider();
    return { status: "ok", balance: await provider.balance() };
  }

  /** فحص الربط (لمطوّر المنصة فقط) خطوة بخطوة: الدالة شغّالة ← المفتاح محفوظ بالقاعدة ← tweetsms رد */
  async test(companyId?: string) {
    if (this.#caller!.role !== "platform_admin") throw new HttpError(403, "فحص الربط لمطوّر المنصة فقط");
    const cid = companyId ?? null;
    if (!cid) throw new HttpError(400, "حدد الشركة");
    const { data: s, error } = await this.#db.from("company_secrets").select("sms_api_key, sms_sender, updated_at")
      .eq("company_id", cid).maybeSingle();
    if (error) return { status: "ok", function_ok: true, db_ok: false, db_error: error.message };
    const keySaved = !!s?.sms_api_key;
    const result: Record<string, unknown> = {
      status: "ok", function_ok: true, db_ok: true, key_saved: keySaved,
      key_length: s?.sms_api_key?.length ?? 0, sender: s?.sms_sender ?? null, key_updated_at: s?.updated_at ?? null,
    };
    if (s?.sms_api_key) {
      // بصمة قصيرة للمفتاح (مش المفتاح نفسه) عشان تتأكد إنه انحفظ المفتاح الجديد
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s.sms_api_key));
      result.key_fingerprint = [...new Uint8Array(hash)].slice(0, 3).map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    }
    if (keySaved || Deno.env.get("SMS_DRY_RUN") === "1") {
      const dry = Deno.env.get("SMS_DRY_RUN") === "1";
      result.provider = await new TweetSmsProvider(s?.sms_api_key ?? "", s?.sms_sender ?? "", dry).probe();
      // نفس الطلب بمفتاح وهمي: إذا الردّين متطابقين، الفحص ما بيميّز المفتاح الصح من الغلط
      const fake = await new TweetSmsProvider("addad-invalid-key-0000000000", "", dry).probe();
      result.fake_key_response = fake.reached ? fake.response : null;
      result.distinguishes = !dry && fake.reached && (result.provider as { response?: string }).response !== fake.response;
    }
    return result;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const json = (status: number, data: unknown) =>
    new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  try {
    const service = new SmsService(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    await service.authenticate(req.headers.get("Authorization"));
    const body = await req.json();
    if (body?.action === "balance") return json(200, await service.balance());
    if (body?.action === "send") return json(200, await service.send(body.message_ids));
    if (body?.action === "test") return json(200, await service.test(body.company_id));
    throw new HttpError(400, "إجراء غير معروف");
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    return json(status, { error: e instanceof Error ? e.message : "خطأ غير متوقع" });
  }
});
