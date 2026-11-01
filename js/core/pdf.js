// ملفات PDF بالعربي: بنرسم الصفحة على canvas (المتصفح بيشبك الحروف العربية صح) وبنحطها بـ jsPDF
import { Fmt } from "./format.js";

const PAGE_W = 1240, PAGE_H = 1754, M = 70; // A4 بدقة 150dpi
const FONT = '"Plex Arabic", system-ui, sans-serif';
const C = { navy: "#0B1F3A", amber: "#FFB020", teal: "#0FA3A3", text: "#0B1F3A", muted: "#5B6B82", line: "#DCE3EE", zebra: "#F4F7FB", red: "#C2410C", green: "#0F8A5F" };

/** مستند جدولي متعدد الصفحات */
export class PdfTable {
  #pages = [];
  #ctx = null;
  #y = 0;
  #opts;

  /**
   * @param {{title, subtitle, company, columns: Array<{label, width, align?, color?}>, info?: Array<[string,string]>}} opts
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
    await Promise.all([document.fonts.load(`400 24px ${FONT}`), document.fonts.load(`700 24px ${FONT}`)]).catch(() => {});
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

  #text(str, x, y, { size = 22, weight = 400, color = C.text, align = "right", maxW = null } = {}) {
    const ctx = this.#ctx;
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    let s = String(str ?? "");
    if (maxW) while (s.length > 1 && ctx.measureText(s).width > maxW) s = s.slice(0, -2) + "…";
    ctx.fillText(s, x, y);
  }

  #header() {
    const ctx = this.#ctx, o = this.#opts;
    ctx.fillStyle = C.navy;
    ctx.fillRect(0, 0, this.#W, 170);
    ctx.fillStyle = C.amber;
    ctx.fillRect(0, 170, this.#W, 6);
    // شعار الشركة باليمين (إذا موجود) وجنبه الاسم
    let nameX = this.#W - M;
    if (o.logoImg) {
      const box = 120, x = this.#W - M - box, y = 25;
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(x, y, box, box, 18) : ctx.rect(x, y, box, box);
      ctx.fill();
      const r = Math.min((box - 16) / o.logoImg.naturalWidth, (box - 16) / o.logoImg.naturalHeight);
      const w = o.logoImg.naturalWidth * r, hh = o.logoImg.naturalHeight * r;
      ctx.drawImage(o.logoImg, x + (box - w) / 2, y + (box - hh) / 2, w, hh);
      nameX = x - 24;
    }
    this.#text(o.company ?? "", nameX, 62, { size: 40, weight: 700, color: "#fff" });
    this.#text(o.title, nameX, 118, { size: 28, weight: 600, color: C.amber });
    this.#text(Fmt.dateTime(new Date()), M, 118, { size: 20, color: "#C9D4E5", align: "left" });
    if (!o.logoImg) this.#text("عدّاد", M, 62, { size: 26, weight: 700, color: "#fff", align: "left" });
    this.#y = 220;
    if (o.subtitle) { this.#text(o.subtitle, this.#W - M, this.#y, { size: 24, weight: 600 }); this.#y += 44; }
    if (o.info?.length) {
      const colW = (this.#W - 2 * M) / 2;
      o.info.forEach(([k, v], i) => {
        const x = this.#W - M - (i % 2) * colW;
        const y = this.#y + Math.floor(i / 2) * 40;
        this.#text(k, x, y, { size: 20, color: C.muted });
        this.#text(v, x - 170, y, { size: 22, weight: 600, maxW: colW - 190 });
      });
      this.#y += Math.ceil(o.info.length / 2) * 40 + 20;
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

  #tableHead() {
    const ctx = this.#ctx;
    ctx.fillStyle = C.navy;
    ctx.fillRect(M, this.#y, this.#W - 2 * M, 52);
    this.#colX().forEach((p, i) => {
      const align = this.#opts.columns[i].align ?? "right";
      const x = align === "left" ? p.right - p.width + 12 : p.right - 12;
      this.#text(this.#opts.columns[i].label, x, this.#y + 27, { size: this.#fs, weight: 600, color: "#fff", align, maxW: p.width - 16 });
    });
    this.#y += 52;
  }

  /** @param {Array<string|{text, color, weight}>} cells */
  row(cells, { bold = false, fill = null } = {}) {
    if (!this.#ctx || this.#y + 46 > this.#H - M - 30) this.#newPage();
    const ctx = this.#ctx;
    const idx = this.#rowIndex = (this.#rowIndex ?? 0) + 1;
    if (fill || idx % 2 === 0) { ctx.fillStyle = fill ?? C.zebra; ctx.fillRect(M, this.#y, this.#W - 2 * M, 46); }
    this.#colX().forEach((p, i) => {
      const cell = cells[i];
      const c = typeof cell === "object" && cell !== null ? cell : { text: cell };
      const align = this.#opts.columns[i].align ?? "right";
      const x = align === "left" ? p.right - p.width + 12 : p.right - 12;
      this.#text(c.text ?? "", x, this.#y + 24, { size: this.#fs, weight: bold || c.weight ? 700 : 400, color: c.color ?? C.text, align, maxW: p.width - 16 });
    });
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(M, this.#y + 46);
    ctx.lineTo(this.#W - M, this.#y + 46);
    ctx.stroke();
    this.#y += 46;
  }

  #rowIndex = 0;

  note(text) {
    if (!this.#ctx) this.#newPage();
    this.#y += 30;
    this.#text(text, this.#W - M, this.#y, { size: 20, color: C.muted });
  }

  async toFile(filename) {
    if (!this.#ctx) this.#newPage();
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "pt", format: "a4", orientation: this.#opts.landscape ? "landscape" : "portrait", compress: true });
    const w = doc.internal.pageSize.getWidth(), hh = doc.internal.pageSize.getHeight();
    this.#pages.forEach((cv, i) => {
      const ctx = cv.getContext("2d");
      this.#ctx = ctx;
      this.#text(`${i + 1} / ${this.#pages.length}`, this.#W / 2, this.#H - 40, { size: 18, color: C.muted, align: "center" });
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
      company: this.#company?.name, title: "كشف حساب", logoImg: await PdfTable.logo(this.#company),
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
        r.amount > 0 ? { text: Fmt.money(r.amount), color: PdfTable.colors.red } : "",
        r.amount < 0 ? { text: Fmt.money(-r.amount), color: PdfTable.colors.green } : "",
        { text: Fmt.money(run), weight: 700 }]);
    }
    t.row(["", "الرصيد النهائي", "", "", { text: Fmt.money(run), weight: 700 }], { bold: true, fill: "#FFF4DC" });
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
