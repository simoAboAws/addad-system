// ============================================================
//  نسخة مقلّدة من Supabase للتجربة المحلية فقط.
//  - /auth/v1     : دخول بكلمة مرور + توكنات JWT (HS256)
//  - /rest/v1     : PostgREST حقيقي على Postgres محلي
//  - /functions/v1: Edge Functions الحقيقية عبر Deno
//  - الموقع نفسه على منفذ ثاني، مع رؤوس _headers (CSP) الحقيقية
//
//  التشغيل: راجع dev/README.md
// ============================================================
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import jwt from "jsonwebtoken";
import pg from "pg";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const API_PORT = Number(process.env.API_PORT ?? 54321);
const SITE_PORT = Number(process.env.SITE_PORT ?? 8080);
const PGRST_PORT = API_PORT + 1;
const PG_URI = process.env.PG_URI ?? "postgres://postgres@localhost:54329/postgres?host=/tmp";
const POSTGREST_BIN = process.env.POSTGREST_BIN ?? "postgrest";
const DENO_BIN = process.env.DENO_BIN ?? "deno";
const SECRET = "mock-jwt-secret-mock-jwt-secret-1234567890";
const PUBLISHABLE = "sb_publishable_mock";
const API_URL = `http://localhost:${API_PORT}`;
// محاكاة شبكة ضعيفة: تأخير ثابت لكل طلب للموقع والـ API (مثلاً MOCK_LATENCY_MS=350)
const LATENCY = Number(process.env.MOCK_LATENCY_MS ?? 0);
const lag = () => (LATENCY ? new Promise((r) => setTimeout(r, LATENCY)) : null);

const sign = (claims, ttl = 3600) => jwt.sign({ aud: "authenticated", ...claims }, SECRET, { expiresIn: ttl });
const SERVICE_KEY = sign({ role: "service_role" }, 3600 * 24 * 365);
const ANON_JWT = sign({ role: "anon" }, 3600 * 24 * 365);

const pool = new pg.Pool({ connectionString: PG_URI });
const refreshTokens = new Map();

// ---------- العمليات الفرعية ----------
const children = [];
function startChild(cmd, args, env) {
  const p = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ["ignore", "inherit", "inherit"] });
  children.push(p);
  return p;
}
process.on("exit", () => children.forEach((c) => c.kill()));
process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

startChild(POSTGREST_BIN, [], {
  PGRST_DB_URI: PG_URI.replace("postgres@", "authenticator:authenticator@"),
  PGRST_DB_SCHEMAS: "public",
  PGRST_DB_ANON_ROLE: "anon",
  PGRST_JWT_SECRET: SECRET,
  PGRST_SERVER_PORT: String(PGRST_PORT),
  PGRST_LOG_LEVEL: "warn",
});

// ---------- tweetsms مقلّد (نفس صيغ الرد الحقيقية) ----------
// المفتاح الصح: TESTKEY. الرقم اللي بينتهي 0000 → -2، 1111 → لم تصل، 2222 → الجوال مطفي
const TWEETSMS_PORT = API_PORT + 5;
const smsSent = [];
http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/api.php/office/get_archive" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)).toString() || "{}");
    if (body.api_key !== "TESTKEY") return send(res, 200, { status: "error", code: -110 });
    const all = smsSent.map((m) => ({ msg_id: m.id, sender: m.sender, number: m.to, numbers_count: 1, status: "", status_code: "1",
      dlr_status: m.to.endsWith("1111") ? "undelivered" : m.to.endsWith("2222") ? "phone_off" : "delivered", dlr_time: "2026-10-20 12:00:08" }));
    const start = Number(body.DisplayStart ?? 0), len = Number(body.DisplayLength ?? 20);
    return send(res, 200, { status: "success", code: 999, TotalRecords: all.length, archive: all.slice(start, start + len) });
  }
  const comm = url.searchParams.get("comm"), key = url.searchParams.get("api_key");
  res.writeHead(200, { "content-type": "text/plain" });
  if (comm === "chk_balance") return res.end(key === "TESTKEY" ? "250" : "0");
  if (comm === "sendsms") {
    const to = url.searchParams.get("to") ?? "";
    if (key !== "TESTKEY") return res.end(`-110:0:${to}`);
    if (!url.searchParams.get("sender")) return res.end(`-100:0:${to}`);
    if (to.endsWith("0000")) return res.end(`-2:0:${to}`);
    const id = String(20000 + smsSent.length);
    smsSent.push({ id, to, sender: url.searchParams.get("sender") });
    return res.end(`1:${id}:${to}`);
  }
  res.end("-100");
}).listen(TWEETSMS_PORT);

// ---------- خدمة Push مقلّدة (بدل FCM/Apple) ----------
// الاشتراكات بالتجربة بتكون https://push.mock/<id>، والدالة بتتحوّل لهون (PUSH_TEST_REDIRECT).
// /push/gone-* بيرجع 410 (جهاز لغى الاشتراك). السجل: GET /__log
const PUSH_PORT = API_PORT + 6;
const pushLog = [];
http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/__log") return send(res, 200, pushLog);
  const body = await readBody(req);
  pushLog.push({ path: req.url, headers: req.headers, body: body.toString("base64"), at: Date.now() });
  res.writeHead(req.url.startsWith("/push/gone-") ? 410 : 201).end();
}).listen(PUSH_PORT);

// ---------- عامل pg_net المقلّد: بيبعت طلبات net.http_post من الطابور ----------
setInterval(async () => {
  let rows = [];
  try { ({ rows } = await pool.query("delete from net._mock_queue returning *")); } catch { return; }
  for (const r of rows) {
    fetch(r.url, { method: "POST", headers: r.headers ?? {}, body: JSON.stringify(r.body ?? {}) }).catch(() => {});
  }
}, 400);

const FUNCTIONS = {};
const fnDir = path.join(ROOT, "supabase/functions");
let fnPort = API_PORT + 10;
for (const name of fs.readdirSync(fnDir)) {
  const entry = path.join(fnDir, name, "index.ts");
  if (!fs.existsSync(entry)) continue;
  const port = fnPort++;
  FUNCTIONS[name] = port;
  startChild(DENO_BIN, ["run", "-A", "--quiet", "--node-modules-dir=none", path.join(ROOT, "dev/mock/deno_wrapper.ts"), entry], {
    PORT: String(port), SUPABASE_URL: API_URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
    SUPABASE_ANON_KEY: PUBLISHABLE, TWEETSMS_BASE: `http://127.0.0.1:${TWEETSMS_PORT}/api.php`,
    PUSH_TEST_REDIRECT: `http://127.0.0.1:${PUSH_PORT}`,
  });
}

// ---------- أدوات ----------
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
  "access-control-expose-headers": "content-range, content-profile, x-supabase-api-version",
};
const send = (res, status, data, headers = {}) => {
  res.writeHead(status, { ...CORS, "content-type": "application/json", ...headers });
  res.end(typeof data === "string" ? data : JSON.stringify(data));
};
const readBody = (req) => new Promise((r) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => r(Buffer.concat(c))); });
const bearer = (req) => (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
const verify = (t) => { try { return jwt.verify(t, SECRET); } catch { return null; } };

async function userRow(id) {
  const { rows } = await pool.query("select id, email, raw_user_meta_data, created_at from auth.users where id = $1", [id]);
  const u = rows[0];
  return u && { id: u.id, aud: "authenticated", role: "authenticated", email: u.email,
    user_metadata: u.raw_user_meta_data ?? {}, app_metadata: { provider: "email" }, created_at: u.created_at };
}
async function session(user) {
  const refresh = crypto.randomBytes(16).toString("hex");
  refreshTokens.set(refresh, user.id);
  const expiresIn = 3600;
  return { access_token: sign({ sub: user.id, role: "authenticated", email: user.email }, expiresIn),
    token_type: "bearer", expires_in: expiresIn, expires_at: Math.floor(Date.now() / 1000) + expiresIn,
    refresh_token: refresh, user };
}

// ---------- /auth/v1 ----------
async function handleAuth(req, res, url) {
  const p = url.pathname.replace("/auth/v1", "");
  const body = req.method === "GET" ? {} : JSON.parse((await readBody(req)).toString() || "{}");
  if (p === "/token" && url.searchParams.get("grant_type") === "password") {
    const { rows } = await pool.query(
      "select id from auth.users where email = $1 and encrypted_password = extensions.crypt($2, encrypted_password)",
      [String(body.email).toLowerCase(), body.password]);
    if (!rows[0]) return send(res, 400, { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" });
    return send(res, 200, await session(await userRow(rows[0].id)));
  }
  if (p === "/token" && url.searchParams.get("grant_type") === "refresh_token") {
    const id = refreshTokens.get(body.refresh_token);
    if (!id) return send(res, 400, { code: 400, error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
    return send(res, 200, await session(await userRow(id)));
  }
  if (p === "/user" && req.method === "GET") {
    const c = verify(bearer(req));
    if (!c?.sub) return send(res, 401, { code: 401, msg: "invalid JWT" });
    const u = await userRow(c.sub);
    return u ? send(res, 200, u) : send(res, 404, { msg: "User not found" });
  }
  if (p === "/logout") return send(res, 204, "");
  // admin API (service role)
  if (p.startsWith("/admin/users")) {
    if (verify(bearer(req))?.role !== "service_role") return send(res, 403, { msg: "forbidden" });
    const id = p.split("/")[3];
    if (req.method === "POST") {
      try {
        const { rows } = await pool.query(
          `insert into auth.users(email, encrypted_password, email_confirmed_at, raw_user_meta_data, aud, role)
           values (lower($1), extensions.crypt($2, extensions.gen_salt('bf')), now(), $3, 'authenticated', 'authenticated') returning id`,
          [body.email, body.password, body.user_metadata ?? {}]);
        return send(res, 200, await userRow(rows[0].id));
      } catch (e) {
        return send(res, 422, { code: 422, error_code: "email_exists", msg: "A user with this email address has already been registered" });
      }
    }
    if (req.method === "PUT" && id) {
      if (body.password) await pool.query("update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf')) where id = $1", [id, body.password]);
      return send(res, 200, await userRow(id));
    }
    if (req.method === "DELETE" && id) {
      await pool.query("delete from auth.users where id = $1", [id]);
      return send(res, 200, {});
    }
  }
  return send(res, 404, { msg: "mock: not implemented " + p });
}

// ---------- proxy ----------
function proxy(req, res, port, pathName, headers) {
  const up = http.request({ host: "127.0.0.1", port, path: pathName, method: req.method, headers }, (r) => {
    res.writeHead(r.statusCode, { ...r.headers, ...CORS });
    r.pipe(res);
  });
  up.on("error", (e) => send(res, 502, { message: "mock upstream error: " + e.message }));
  req.pipe(up);
}

http.createServer(async (req, res) => {
  await lag();
  const url = new URL(req.url, API_URL);
  if (req.method === "OPTIONS") { res.writeHead(204, CORS); return res.end(); }
  try {
    if (url.pathname.startsWith("/auth/v1")) return await handleAuth(req, res, url);
    if (url.pathname.startsWith("/rest/v1")) {
      const token = bearer(req);
      const h = { ...req.headers };
      delete h.host;
      h.authorization = "Bearer " + (token && token !== PUBLISHABLE && verify(token) ? token : ANON_JWT);
      return proxy(req, res, PGRST_PORT, url.pathname.replace("/rest/v1", "") + url.search, h);
    }
    if (url.pathname.startsWith("/functions/v1/")) {
      const name = url.pathname.split("/")[3];
      if (!FUNCTIONS[name]) return send(res, 404, { error: "function not found" });
      const h = { ...req.headers };
      delete h.host;
      return proxy(req, res, FUNCTIONS[name], "/", h);
    }
    return send(res, 404, { message: "mock: unknown path" });
  } catch (e) {
    return send(res, 500, { message: String(e) });
  }
}).listen(API_PORT, () => console.log(`mock supabase: ${API_URL}`));

// ---------- الموقع (مع رؤوس _headers) ----------
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".ico": "image/x-icon" };

function parseHeaders() {
  const rules = [];
  let cur = null;
  for (const line of fs.readFileSync(path.join(ROOT, "_headers"), "utf8").split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) { cur = { pattern: line.trim(), headers: {} }; rules.push(cur); continue; }
    const i = line.indexOf(":");
    cur.headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return rules;
}
function parseRedirects() {
  const f = path.join(ROOT, "_redirects");
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
    .map((l) => { const [from, to, status] = l.split(/\s+/); return { from, to, status: Number(status ?? 302) }; });
}
const match = (pattern, p) => new RegExp("^" + pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$").test(p);

http.createServer(async (req, res) => {
  await lag();
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  // زي Cloudflare Pages: /index.html بيتحوّل لـ / (308)
  if (p.endsWith("/index.html")) { res.writeHead(308, { location: p.slice(0, -"index.html".length) }); return res.end(); }
  // زي Cloudflare Pages: قواعد _redirects (بتسبق الملفات الموجودة)
  for (const r of parseRedirects()) if (match(r.from, p)) { res.writeHead(r.status, { location: r.to }); return res.end(); }
  if (p.endsWith("/")) p += "index.html";
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT) || p.startsWith("/dev/") || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end("not found");
  }
  const headers = { "content-type": MIME[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store" };
  for (const r of parseHeaders()) if (match(r.pattern, p)) Object.assign(headers, r.headers);
  if (headers["content-security-policy"]) {
    headers["content-security-policy"] = headers["content-security-policy"]
      .replace("connect-src", `connect-src ${API_URL} ws://localhost:${API_PORT}`);
  }
  let data = fs.readFileSync(file);
  if (p === "/js/config.js") {
    data = `export const CONFIG = Object.freeze({ url: "${API_URL}", key: "${PUBLISHABLE}", dev: true });\n`;
  }
  res.writeHead(200, headers);
  res.end(data);
}).listen(SITE_PORT, () => console.log(`site: http://localhost:${SITE_PORT}`));
