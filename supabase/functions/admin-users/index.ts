// ============================================================
//  Edge Function: admin-users
//  إنشاء الشركات والحسابات بمفتاح service role (التسجيل العام مقفول).
//  الإجراءات: create_company / create_user / reset_password / set_active / delete_company
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.79.0";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const DOMAIN = "addad.local";
const USERNAME_RE = /^[a-z0-9._-]{3,30}$/;
const DEFAULT_PERMS = { readings: true, payments: false, customers: false, export: false };

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

class AdminUsersService {
  #db;
  #caller: { id: string; role: string; company_id: string | null } | null = null;

  constructor(url: string, serviceKey: string) {
    this.#db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async authenticate(authHeader: string | null) {
    const token = (authHeader ?? "").replace(/^Bearer\s+/i, "");
    if (!token) throw new HttpError(401, "يُرجى تسجيل الدخول أولاً");
    const { data, error } = await this.#db.auth.getUser(token);
    if (error || !data?.user) throw new HttpError(401, "انتهت الجلسة. يُرجى تسجيل الدخول مجدداً");
    const { data: profile } = await this.#db.from("profiles")
      .select("id, role, company_id, active").eq("id", data.user.id).maybeSingle();
    if (!profile?.active) throw new HttpError(403, "هذا الحساب موقوف");
    this.#caller = profile;
  }

  get #isPlatform() { return this.#caller?.role === "platform_admin"; }
  get #isCompanyAdmin() { return this.#caller?.role === "company_admin"; }

  #cleanUsername(raw: unknown) {
    const u = String(raw ?? "").trim().toLowerCase();
    if (!USERNAME_RE.test(u)) {
      throw new HttpError(400, "يجب أن يتكون اسم المستخدم من 3 إلى 30 خانة: أحرف إنجليزية صغيرة أو أرقام أو . _ -");
    }
    return u;
  }

  #checkPassword(pw: unknown) {
    const p = String(pw ?? "");
    if (p.length < 8) throw new HttpError(400, "يجب ألا تقل كلمة المرور عن 8 خانات");
    return p;
  }

  async #createAuthUser(username: string, password: string, fullName: string) {
    const { data, error } = await this.#db.auth.admin.createUser({
      email: `${username}@${DOMAIN}`, password, email_confirm: true,
      user_metadata: { username, full_name: fullName },
    });
    if (error) {
      if (/already|exists|registered/i.test(error.message)) throw new HttpError(409, "اسم المستخدم مستخدم مسبقاً");
      throw new HttpError(400, error.message);
    }
    return data.user!.id;
  }

  async #insertProfile(row: Record<string, unknown>) {
    // upsert: لو المستخدم انعمل قبل ما ينعمل صفه
    const { error } = await this.#db.from("profiles").upsert(row);
    if (error) {
      await this.#db.auth.admin.deleteUser(String(row.id));
      throw new HttpError(400, error.message);
    }
  }

  async createCompany(body: any) {
    if (!this.#isPlatform) throw new HttpError(403, "هذه العملية متاحة لمطوّر المنصة فقط");
    const c = body.company ?? {};
    if (!String(c.name ?? "").trim()) throw new HttpError(400, "اسم الشركة مطلوب");
    const username = this.#cleanUsername(body.admin?.username);
    const password = this.#checkPassword(body.admin?.password);
    const fullName = String(body.admin?.full_name ?? "").trim();

    const { data: company, error } = await this.#db.from("companies").insert({
      name: String(c.name).trim(),
      plan_name: c.plan_name || "أساسية",
      max_customers: Number(c.max_customers) || 150,
      max_staff: Number(c.max_staff) || 3,
      subscription: c.subscription || "monthly",
      expires_at: c.expires_at || null,
      phone: c.phone || null,
    }).select().single();
    if (error) throw new HttpError(400, error.message);

    try {
      const uid = await this.#createAuthUser(username, password, fullName);
      await this.#insertProfile({ id: uid, company_id: company.id, username, full_name: fullName, role: "company_admin", permissions: {} });
    } catch (e) {
      await this.#db.from("companies").delete().eq("id", company.id);
      throw e;
    }
    if (body.sms?.api_key || body.sms?.sender) {
      await this.#db.from("company_secrets").upsert({
        company_id: company.id, sms_api_key: body.sms.api_key || null, sms_sender: body.sms.sender || null,
      });
    }
    return { status: "ok", company };
  }

  async createUser(body: any) {
    const role = body.role === "company_admin" ? "company_admin" : "staff";
    let companyId = this.#caller!.company_id;
    if (this.#isPlatform) companyId = body.company_id;
    else if (!this.#isCompanyAdmin || role !== "staff") throw new HttpError(403, "ليس لديك صلاحية لإضافة هذا الحساب");
    if (!companyId) throw new HttpError(400, "يُرجى تحديد الشركة");

    const { data: company } = await this.#db.from("companies").select("status, expires_at").eq("id", companyId).single();
    if (!this.#isPlatform && (company?.status !== "active" || (company.expires_at && company.expires_at < new Date().toISOString().slice(0, 10)))) {
      throw new HttpError(403, "انتهى اشتراك الشركة، والنظام متاح للاطلاع فقط");
    }

    const username = this.#cleanUsername(body.username);
    const password = this.#checkPassword(body.password);
    const fullName = String(body.full_name ?? "").trim();
    const permissions = role === "staff" ? { ...DEFAULT_PERMS, ...(body.permissions ?? {}) } : {};

    // فحص حد الموظفين قبل إنشاء حساب الدخول
    if (role === "staff") {
      const { data: co } = await this.#db.from("companies").select("max_staff").eq("id", companyId).single();
      const { count } = await this.#db.from("profiles").select("id", { count: "exact", head: true })
        .eq("company_id", companyId).eq("role", "staff").eq("active", true);
      if ((count ?? 0) >= (co?.max_staff ?? 0)) throw new HttpError(403, `تم بلوغ الحد الأقصى للموظفين في باقتك (${co?.max_staff})`);
    }

    const uid = await this.#createAuthUser(username, password, fullName);
    await this.#insertProfile({ id: uid, company_id: companyId, username, full_name: fullName, role, permissions });
    return { status: "ok", user_id: uid };
  }

  async #assertCanManage(userId: string) {
    const { data: target } = await this.#db.from("profiles").select("id, role, company_id").eq("id", userId).maybeSingle();
    if (!target) throw new HttpError(404, "الحساب غير موجود");
    if (this.#isPlatform) return target;
    if (this.#isCompanyAdmin && target.company_id === this.#caller!.company_id && target.role === "staff") return target;
    throw new HttpError(403, "ليس لديك صلاحية على هذا الحساب");
  }

  async resetPassword(body: any) {
    await this.#assertCanManage(body.user_id);
    const password = this.#checkPassword(body.password);
    const { error } = await this.#db.auth.admin.updateUserById(body.user_id, { password });
    if (error) throw new HttpError(400, error.message);
    return { status: "ok" };
  }

  async setActive(body: any) {
    const target = await this.#assertCanManage(body.user_id);
    if (target.role === "platform_admin") throw new HttpError(403, "لا يمكن إيقاف حساب مطوّر المنصة");
    const { error } = await this.#db.from("profiles").update({ active: !!body.active }).eq("id", body.user_id);
    if (error) throw new HttpError(400, error.message);
    return { status: "ok" };
  }

  /** حذف شركة نهائياً (مطوّر المنصة): بيانات الشركة كلها عبر purge_company، وبعدها حسابات الدخول */
  async deleteCompany(body: any) {
    if (!this.#isPlatform) throw new HttpError(403, "هذه العملية متاحة لمطوّر المنصة فقط");
    const companyId = String(body.company_id ?? "");
    if (!companyId) throw new HttpError(400, "يُرجى تحديد الشركة");
    const { data, error } = await this.#db.rpc("purge_company", { p_company: companyId, p_confirm_name: String(body.confirm_name ?? "") });
    if (error) throw new HttpError(400, error.message);
    let usersDeleted = 0;
    for (const id of (data?.user_ids ?? []) as string[]) {
      const { error: e } = await this.#db.auth.admin.deleteUser(id);
      if (!e) usersDeleted++;
    }
    return { status: "ok", name: data?.name, customers: data?.customers ?? 0, users_deleted: usersDeleted };
  }

  async handle(body: any) {
    switch (body?.action) {
      case "create_company": return await this.createCompany(body);
      case "create_user": return await this.createUser(body);
      case "reset_password": return await this.resetPassword(body);
      case "set_active": return await this.setActive(body);
      case "delete_company": return await this.deleteCompany(body);
      default: throw new HttpError(400, "إجراء غير معروف");
    }
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const json = (status: number, data: unknown) =>
    new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  try {
    const service = new AdminUsersService(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    await service.authenticate(req.headers.get("Authorization"));
    return json(200, await service.handle(await req.json()));
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    return json(status, { error: e instanceof Error ? e.message : "خطأ غير متوقع" });
  }
});
