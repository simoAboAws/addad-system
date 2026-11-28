-- تحديث 012: قفل الدوال الداخلية عن المتصفح (ثغرة 28/11)
-- هاي الدوال بتشتغل بصلاحية كاملة (security definer) وما بتتحقق من الشركة،
-- فكانت بتسمح لأي حساب يقرأ رصيد مشترك بشركة ثانية أو يبعت إشعار مزوّر للمدير.
-- بتضل شغالة من جوا الدوال الثانية (اللي بتتحقق من الصلاحيات)، بس ما بتنادى من المتصفح.
-- آمن لإعادة التشغيل، ونفسه موجود بـ schema.sql. ما بيحتاج أي تحديث بالموقع.
revoke execute on function
  public.notify(uuid, text, text, text, jsonb, text),
  public.customer_balance(uuid),
  public.price_at(uuid, timestamptz),
  public.render_reading_message(uuid),
  public.previous_reading(uuid, uuid),
  public.reading_locked(uuid, uuid),
  public.cycle_period(uuid)
from public, anon, authenticated;
