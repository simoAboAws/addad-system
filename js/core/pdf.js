// ملفات PDF بالعربي: بنرسم الصفحة على canvas (المتصفح بيشبك الحروف العربية صح) وبنحطها بـ jsPDF
import { Fmt } from "./format.js";

const PAGE_W = 1240, PAGE_H = 1754, M = 70; // A4 بدقة 150dpi
const FONT = '"Plex Arabic", system-ui, sans-serif';
const HEAD = '"Alexandria", "Plex Arabic", system-ui, sans-serif';
// ألوان المستند (G4 §8): نفس رموز الوضع الفاتح، فالمطبوع واحد مهما كان مظهر الجهاز
const C = { ink: "#111214", text: "#111214", muted: "#52565E", line: "#7D828B", hair: "#E3E5E8", red: "#B8321A", green: "#17703F", part: "#8A5A00", mark: "#FF6B4A", cell: "#23262B" };
// أيقونات الأختام (نفس مسارات شارات الحالة بشبكة 16)
const STAMP = {
  paid: { label: "مسدَّد", color: C.green, icon: "M3 8.5l3.2 3.2L13 4.8" },
  partial: { label: "مسدَّد جزئياً", color: C.part, icon: "partial" },
  late: { label: "متأخر عن السداد", color: C.red, icon: "late" },
};

/** مستند جدولي متعدد الصفحات */
export class PdfTable {
  #pages = [];
  #ctx = null;
  #y = 0;
  #opts;

  /**
   * @param {{title, subtitle, company, contact?, columns: Array<{label, width, align?, color?}>, info?: Array<[string,string]>}} opts
   * عرض الأعمدة نسبي ومن اليمين لليسار
   */
  constructor(opts) {
    this.#opts = opts;
    // landscape: صفحة A4 بالعرض (للكشوف اللي فيها أعمدة كثيرة)
    this.#W = opts.landscape ? PAGE_H : PAGE_W;
    this.#H = opts.landscape ? PAGE_W : PAGE_H;
    this.#fs = opts.fontSize ?? 20;
  }

  #W;
  #H;
  #fs;

  static async ready() {
    await Promise.all([document.fonts.load(`400 24px ${FONT}`), document.fonts.load(`700 24px ${FONT}`), document.fonts.load(`700 24px ${HEAD}`, "كشف 0")]).catch(() => {});
  }

  /** صورة الشعار جاهزة للرسم (أو null) */
  static async logo(company) {
    if (!company?.logo) return null;
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = company.logo;
    });
  }

  #newPage() {
    const canvas = document.createElement("canvas");
    canvas.width = this.#W;
    canvas.height = this.#H;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, this.#W, this.#H);
    ctx.direction = "rtl";
    ctx.textBaseline = "middle";
    this.#pages.push(canvas);
    this.#ctx = ctx;
    this.#y = M;
    if (this.#pages.length === 1) this.#header(); else this.#y += 10;
    this.#tableHead();
  }

  #text(str, x, y, { size = 22, weight = 400, color = C.text, align = "right", maxW = null, font = FONT } = {}) {
    const ctx = this.#ctx;
    ctx.font = `${weight} ${size}px ${font}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    let s = String(str ?? "");
    if (maxW) while (s.length > 1 && ctx.measureText(s).width > maxW) s = s.slice(0, -2) + "…";
    // المبالغ والأرقام وحدها تُكتب LTR («76 ₪») مثل الشاشات والرسائل
    ctx.direction = /[\u0600-\u06FF]/.test(s) ? "rtl" : "ltr";
    ctx.fillText(s, x, y);
    const w = ctx.measureText(s).width;
    ctx.direction = "rtl";
    return w;
  }

  #line(y, width = 1, color = C.hair) {
    const ctx = this.#ctx;
    ctx.fillStyle = color;
    ctx.fillRect(M, y, this.#W - 2 * M, width);
  }

  /** الرأس (G4 §8): شعار الشركة 160 في البداية + اسمها + بيانات الاتصال، خط ink 4، ثم العنوان */
  #header() {
    const ctx = this.#ctx, o = this.#opts;
    const box = 160;
    let nameX = this.#W - M;
    if (o.logoImg) {
      const x = this.#W - M - box, y = M;
      const r = Math.min(box / o.logoImg.naturalWidth, box / o.logoImg.naturalHeight);
      const w = o.logoImg.naturalWidth * r, hh = o.logoImg.naturalHeight * r;
      ctx.drawImage(o.logoImg, x + (box - w) / 2, y + (box - hh) / 2, w, hh);
      nameX = x - 28;
    }
    const top = o.logoImg ? M + box / 2 : M + 40;
    this.#text(o.company ?? "", nameX, top - (o.contact ? 20 : 0), { size: 40, weight: 700, maxW: nameX - M - 260 });
    if (o.contact) this.#text(o.contact, nameX, top + 30, { size: 24, color: C.muted, maxW: nameX - M - 260 });
    this.#text(Fmt.dateTime(new Date()), M, top, { size: 20, color: C.muted, align: "left" });
    this.#y = (o.logoImg ? M + box : M + 80) + 20;
    this.#line(this.#y, 4, C.ink);
    this.#y += 60;
    this.#text(o.title, this.#W - M, this.#y, { size: 44, weight: 700, font: HEAD });
    this.#y += 60;
    if (o.subtitle) { this.#text(o.subtitle, this.#W - M, this.#y, { size: 24, weight: 700 }); this.#y += 44; }
    if (o.info?.length) {
      // بيانات بنقاط إرشاد (من «أ»): التسمية ثم نقاط line بمسافة 8 ثم القيمة ink 700
      const gap = 40, colW = (this.#W - 2 * M - gap) / 2;
      o.info.forEach(([k, v], i) => {
        const right = this.#W - M - (i % 2) * (colW + gap), left = right - colW;
        const y = this.#y + Math.floor(i / 2) * 44;
        const kw = this.#text(k, right, y, { size: 20, color: C.muted });
        const vw = this.#text(v, left, y, { size: 22, weight: 700, align: "left", maxW: colW - kw - 60 });
        ctx.fillStyle = C.line;
        for (let x = right - kw - 14; x > left + vw + 12; x -= 8) ctx.fillRect(x - 2, y + 8, 2, 2);
      });
      this.#y += Math.ceil(o.info.length / 2) * 44 + 24;
    }
  }

  #colX() {
    const cols = this.#opts.columns;
    const total = cols.reduce((a, c) => a + c.width, 0);
    let x = this.#W - M;
    return cols.map((c) => {
      const w = ((this.#W - 2 * M) * c.width) / total;
      const r = { right: x, width: w };
      x -= w;
      return r;
    });
  }

  /** رأس الجدول: نص ink2 عريض فوق خط line، بلا تعبئة (يُطبع نظيفاً) */
  #tableHead() {
    this.#colX().forEach((p, i) => {
      const align = this.#opts.columns[i].align ?? "right";
      const x = align === "left" ? p.right - p.width + 12 : p.right - 12;
      this.#text(this.#opts.columns[i].label, x, this.#y + 26, { size: this.#fs, weight: 700, color: C.muted, align, maxW: p.width - 16 });
    });
    this.#y += 52;
    this.#line(this.#y - 2, 2, C.line);
  }

  /** @param {Array<string|{text, color, weight}>} cells */
  row(cells, { bold = false, total = false } = {}) {
    if (!this.#ctx || this.#y + 46 > this.#H - M - 60) this.#newPage();
    // سطر الإجمالي بخط مزدوج فوقه (G4 §8)
    if (total) { this.#line(this.#y, 2, C.ink); this.#line(this.#y + 5, 2, C.ink); this.#y += 7; }
    this.#colX().forEach((p, i) => {
      const cell = cells[i];
      const c = typeof cell === "object" && cell !== null ? cell : { text: cell };
      const align = this.#opts.columns[i].align ?? "right";
      const x = align === "left" ? p.right - p.width + 12 : p.right - 12;
      this.#text(c.text ?? "", x, this.#y + 24, { size: this.#fs, weight: bold || total || c.weight ? 700 : 400, color: c.color ?? C.text, align, maxW: p.width - 16 });
    });
    if (!total) this.#line(this.#y + 45, 1, C.hair);
    this.#y += 46;
  }

  note(text) {
    if (!this.#ctx) this.#newPage();
    this.#y += 30;
    this.#text(text, this.#W - M, this.#y, { size: 20, color: C.muted });
  }

  /** ختم الحالة (من «أ»): إطار مزدوج 3 + فجوة 4 + 1.5، زاوية 6، ميلان −4°، النص داخله فيُقرأ بالأبيض والأسود */
  stamp(kind) {
    const st = STAMP[kind];
    if (!st) return;
    if (!this.#ctx) this.#newPage();
    if (this.#y + 140 > this.#H - M - 60) this.#newPage();
    const ctx = this.#ctx;
    ctx.save();
    ctx.font = `700 36px ${HEAD}`;
    const tw = ctx.measureText(st.label).width;
    const icon = 32, padX = 22, w = tw + icon + 14 + padX * 2, h = 72;
    const cx = M + 30 + w / 2, cy = this.#y + 40 + h / 2;
    ctx.translate(cx, cy);
    ctx.rotate(-4 * Math.PI / 180);
    ctx.strokeStyle = st.color;
    const rr = (x, y, ww, hh, r) => { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, ww, hh, r) : ctx.rect(x, y, ww, hh); ctx.stroke(); };
    ctx.lineWidth = 3; rr(-w / 2, -h / 2, w, h, 6);
    ctx.lineWidth = 1.5; rr(-w / 2 - 5.75, -h / 2 - 5.75, w + 11.5, h + 11.5, 9);
    ctx.fillStyle = st.color;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.direction = "rtl";
    ctx.fillText(st.label, w / 2 - padX, 2);
    // الأيقونة بعد النص (على اليسار)، بشبكة 16 مكبّرة ×2
    ctx.translate(-w / 2 + padX, -icon / 2);
    ctx.scale(2, 2);
    ctx.lineWidth = 2; ctx.lineCap = "round"; ctx.lineJoin = "round";
    if (st.icon === "late") {
      ctx.beginPath(); ctx.arc(8, 8, 6.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#fff"; ctx.stroke(new Path2D("M8 4.6v4M8 11.2v.2"));
    } else if (st.icon === "partial") {
      ctx.beginPath(); ctx.arc(8, 8, 5.5, 0, Math.PI * 2); ctx.stroke();
      ctx.fill(new Path2D("M8 2.5a5.5 5.5 0 0 0 0 11z"));
    } else {
      ctx.lineWidth = 2.4; ctx.stroke(new Path2D(st.icon));
    }
    ctx.restore();
    this.#y += 40 + h + 20;
  }

  /** الذيل: الرمز المبسّط 32 + «صادر عبر منصة عدّاد» 22 ink2 + رقم الصفحة */
  #footer(i, n) {
    const ctx = this.#ctx, y = this.#H - 44;
    this.#line(y - 34, 1, C.hair);
    const x = this.#W - M - 32;
    ctx.fillStyle = C.ink;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y - 16, 32, 32, 7) : ctx.rect(x, y - 16, 32, 32); ctx.fill();
    ctx.fillStyle = C.cell; ctx.fillRect(x + 5, y - 6, 22, 12);
    ctx.fillStyle = C.mark; ctx.fillRect(x + 20, y - 6, 4, 12);
    this.#text("صادر عبر منصة عدّاد", x - 12, y, { size: 22, color: C.muted });
    this.#text(`${i + 1} / ${n}`, M, y, { size: 20, color: C.muted, align: "left" });
  }

  async toFile(filename) {
    if (!this.#ctx) this.#newPage();
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "pt", format: "a4", orientation: this.#opts.landscape ? "landscape" : "portrait", compress: true });
    const w = doc.internal.pageSize.getWidth(), hh = doc.internal.pageSize.getHeight();
    this.#pages.forEach((cv, i) => {
      this.#ctx = cv.getContext("2d");
      this.#footer(i, this.#pages.length);
      if (i > 0) doc.addPage();
      doc.addImage(cv.toDataURL("image/jpeg", 0.9), "JPEG", 0, 0, w, hh);
    });
    return new File([doc.output("blob")], filename, { type: "application/pdf" });
  }

  static colors = C;
}

/** كشف حساب زبون */
export class StatementPdf {
  #company;
  #settings;

  constructor(company, settings) {
    this.#company = company;
    this.#settings = settings;
  }

  async build(customer, ledger, payments) {
    await loadScript("vendor/jspdf.umd.min.js", () => window.jspdf);
    await PdfTable.ready();
    const KIND = { invoice: "فاتورة", payment: "دفعة", new_sub_fee: "رسوم اشتراك جديد", adjustment: "تسوية", opening_balance: "رصيد افتتاحي", reversal: "إلغاء دفعة" };
    const M_ = { cash: "نقدي", jawwal_pay: "جوال باي", palpay: "بال باي" };
    const pay = Object.fromEntries((payments ?? []).map((p) => [p.id, p]));
    const bal = ledger.reduce((a, r) => a + Number(r.amount), 0);
    const t = new PdfTable({
      company: this.#company?.name, contact: this.#company?.phone || "", title: "كشف حساب", logoImg: await PdfTable.logo(this.#company),
      info: [["الاسم", customer.name], ["رقم الحساب", `${Fmt.account(customer)}`], ["رقم الهوية", customer.national_id || "—"], ["الجوال", customer.phone || "—"], ["رقم العداد", customer.meter_no || "—"],
        ["الرصيد الحالي", bal > 0 ? `${Fmt.money(bal)} مستحق` : bal < 0 ? `${Fmt.money(-bal)} رصيد دائن` : "0 ₪"], ["آخر قراءة", Fmt.num(customer.last_value)]],
      columns: [{ label: "التاريخ", width: 2 }, { label: "البيان", width: 4.4 }, { label: "مدين", width: 1.6, align: "left" }, { label: "دائن", width: 1.6, align: "left" }, { label: "الرصيد", width: 1.8, align: "left" }],
    });
    let run = 0;
    for (const r of ledger) {
      run += Number(r.amount);
      const p = r.kind === "payment" ? pay[r.ref_id] : null;
      const desc = r.kind === "invoice" || r.kind === "adjustment" ? r.note : `${KIND[r.kind]}${p ? " · " + M_[p.method] : ""}`;
      t.row([Fmt.date(r.created_at), desc,
        r.amount > 0 ? Fmt.money(r.amount) : "",
        r.amount < 0 ? { text: Fmt.money(-r.amount), color: PdfTable.colors.green } : "",
        { text: Fmt.money(run), weight: 700 }]);
    }
    t.row(["", "الرصيد النهائي", "", "", { text: Fmt.money(run), weight: 700 }], { total: true });
    // ختم الحالة بجانب المستحقات النهائية: متأخر / مسدَّد جزئياً / مسدَّد (المستحق العادي بلا ختم)
    t.stamp(customer.pay_status === "late" && run > 0 ? "late" : customer.pay_status === "partial" && run > 0 ? "partial" : run <= 0 ? "paid" : null);
    if (this.#settings?.transfer_number) t.note(`للدفع بالتحويل: ${this.#settings.transfer_number} ${this.#settings.transfer_label ?? ""}`);
    return t.toFile(`كشف-${Fmt.account(customer)}-${Fmt.isoDate()}.pdf`);
  }

  /** مشاركة (واتساب عبر قائمة المشاركة) أو تنزيل */
  static async share(file, title) {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title });
      return "shared";
    }
    downloadFile(file);
    return "downloaded";
  }
}

export function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** تحميل مكتبة من vendor/ عند الحاجة بس */
const loading = {};
export function loadScript(src, ready) {
  if (ready()) return Promise.resolve();
  loading[src] ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => { delete loading[src]; reject(new Error("تعذّر تحميل المكتبة")); };
    document.head.append(s);
  });
  return loading[src];
}
