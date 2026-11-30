// هوية الشركة على الجهاز (G3 2-ز، G5): اسمها وشعارها فقط، بمفتاح addad.brand بـ localStorage.
// شاشة الدخول بتعرضها فوراً وبدون نت، و«ليست شركتك؟» بتمسحها. اسم المستخدم ما بينحفظ.
const KEY = "addad.brand";
const MAX_LOGO = 300 * 1024; // نفس حد companies.logo

export class BrandCache {
  /** @returns {{ name: string, logo: string|null } | null} */
  static read() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
      return v && typeof v.name === "string" && v.name ? { name: v.name, logo: typeof v.logo === "string" ? v.logo : null } : null;
    } catch { return null; }
  }

  /** بيحفظ بس إذا تغيّر شي (الشعار data URL ممكن يكون كبير) */
  static save(company) {
    if (!company?.name) return;
    const logo = typeof company.logo === "string" && company.logo.startsWith("data:image/") && company.logo.length <= MAX_LOGO ? company.logo : null;
    const cur = BrandCache.read();
    if (cur && cur.name === company.name && cur.logo === logo) return;
    try { localStorage.setItem(KEY, JSON.stringify({ name: company.name, logo })); } catch { /* التخزين ممتلئ أو مقفول: الهوية بتنعرض من السيرفر عادي */ }
  }

  static clear() {
    try { localStorage.removeItem(KEY); } catch { /* */ }
  }
}
