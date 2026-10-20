// يشغّل Edge Function على منفذ محدد (Supabase بيستخدم Deno.serve بدون منفذ)
const port = Number(Deno.env.get("PORT"));
const orig = Deno.serve.bind(Deno);
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (handler: any) => orig({ port, hostname: "127.0.0.1", onListen() {} }, handler);
await import("file://" + Deno.args[0]);
