// تصدير Excel (SheetJS) و PDF للتقارير والنسخ الاحتياطي
import { Fmt } from "./format.js";
import { Billing } from "./billing.js";
import { loadScript, downloadFile, PdfTable } from "./pdf.js";
import { Toast } from "../ui/components.js";

const STATUS = { active: "فعّال", disconnected: "مفصول", archived: "مؤرشف" };
const PAY = { paid: "مسدَّد", partial: "مسدَّد جزئياً", late: "متأخر عن السداد", due: "مستحق" };
const COMP = { good: "ملتزم بالسداد", medium: "يتأخر أحياناً", bad: "متعثر" };
const METHOD = { cash: "نقدي", jawwal_pay: "جوال باي", palpay: "بال باي" };
const KIND = { invoice: "فاتورة", payment: "دفعة", new_sub_fee: "رسوم اشتراك جديد", adjustment: "تسوية", opening_balance: "رصيد افتتاحي", reversal: "إلغاء دفعة" };

export class Exporter {
  static async xlsx() {
    await loadScript("vendor/xlsx.full.min.js", () => window.XLSX);
    return window.XLSX;
  }

  /** @param {Record<string, object[]>} sheets */
  static async writeWorkbook(sheets, filename) {
    const XLSX = await Exporter.xlsx();
    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    for (const [name, rows] of Object.entries(sheets)) {
      const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ "": "لا توجد بيانات" }]);
      const keys = Object.keys(rows[0] ?? {});
      ws["!cols"] = keys.map((k) => ({ wch: Math.min(40, Math.max(k.length + 2, ...rows.slice(0, 200).map((r) => String(r[k] ?? "").length + 2))) }));
      XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
    }
    const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    downloadFile(new File([out], filename, { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  }

  static customerRow(c, settings) {
    return {
      "رقم الحساب": Fmt.account(c), "الاسم": c.name, "رقم الهوية": c.national_id ?? "", "الجوال": c.phone, "رقم العداد": c.meter_no, "العنوان": c.address,
      "فئة السعر": Billing.tierName(c, settings) ?? "عام", "الحالة": STATUS[c.status], "حالة الدفع": PAY[c.pay_status] ?? "",
      "الرصيد": Number(c.balance), "آخر قراءة": c.last_value ?? "", "قراءة الدورة الحالية": c.current_value ?? "",
      "فاتورة الدورة الحالية": c.current_invoice ?? "", "أيام التأخير": c.late_days ?? "", "الالتزام": COMP[c.compliance] ?? "",
    };
  }

  static async customers(app, list) {
    try {
      await Exporter.writeWorkbook({ "المشتركون": list.map((c) => Exporter.customerRow(c, app.store.state.settings)) }, `المشتركون-${Fmt.isoDate()}.xlsx`);
    } catch (e) { Toast.error(e.message); }
  }

  /** تقرير فترة: الفواتير، الدفعات، الديون */
  static async periodData(app, from, to) {
    const { api, store } = app;
    const cid = store.profile.company_id;
    const range = (q) => q.eq("company_id", cid).gte("created_at", from.toISOString()).lt("created_at", to.toISOString());
    const [readings, payments, ledger, expenses] = await Promise.all([
      api.selectAll("readings", (q) => range(q).order("created_at"), "*, cycles(number)"),
      api.selectAll("payments", (q) => range(q).order("created_at")),
      api.selectAll("ledger", (q) => range(q).order("created_at")),
      store.features.expenses ? api.selectAll("expenses", (q) => q.eq("company_id", cid).gte("spent_on", Fmt.isoDate(from)).lt("spent_on", Fmt.isoDate(to)).order("spent_on")) : Promise.resolve([]),
    ]);
    const cust = Object.fromEntries(store.state.customers.map((c) => [c.id, c]));
    const name = (id) => cust[id]?.name ?? "";
    const acc = (id) => cust[id]?.account_no ?? "";
    return {
      readings: readings.map((r) => ({
        "الدورة": r.cycles?.number, "التاريخ": Fmt.date(r.created_at), "رقم الحساب": acc(r.customer_id), "الاسم": name(r.customer_id),
        "السابقة": Number(r.previous_value), "الحالية": Number(r.value), "الاستهلاك": Number(r.consumption), "السعر": Number(r.price),
        "المبلغ الفعلي": Number(r.actual_amount), "الحد الأدنى": Number(r.min_amount), "الفاتورة": Number(r.final_amount),
        "حد أدنى؟": r.min_applied ? "نعم" : "", "معدّلة": r.edited ? "نعم" : "",
      })),
      payments: payments.map((p) => ({
        "التاريخ": Fmt.dateTime(p.created_at), "رقم الحساب": acc(p.customer_id), "الاسم": name(p.customer_id),
        "المبلغ": Number(p.amount), "الطريقة": METHOD[p.method], "رقم مرجعي": p.reference, "ملغاة": p.reversed ? "نعم" : "", "ملاحظة": p.note,
      })),
      ledger: ledger.map((l) => ({ "التاريخ": Fmt.dateTime(l.created_at), "رقم الحساب": acc(l.customer_id), "الاسم": name(l.customer_id), "النوع": KIND[l.kind], "المبلغ": Number(l.amount), "البيان": l.note })),
      expenses: expenses.map((e) => ({ "التاريخ": e.spent_on, "البند": e.category, "المبلغ": Number(e.amount), "ملاحظة": e.note })),
      debts: store.state.customers.filter((c) => c.balance > 0).sort((a, b) => b.balance - a.balance).map((c) => Exporter.customerRow(c, store.state.settings)),
    };
  }

  static async periodExcel(app, from, to, label) {
    const d = await Exporter.periodData(app, from, to);
    const sheets = { "الفواتير": d.readings, "الدفعات": d.payments, "الديون الحالية": d.debts, "الدفتر": d.ledger };
    if (app.store.features.expenses) sheets["المصاريف"] = d.expenses;
    await Exporter.writeWorkbook(sheets, `تقرير-${label}-${Fmt.isoDate()}.xlsx`);
    return d;
  }

  static async periodPdf(app, from, to, label) {
    await loadScript("vendor/jspdf.umd.min.js", () => window.jspdf);
    await PdfTable.ready();
    const d = await Exporter.periodData(app, from, to);
    const sum = (rows, k) => rows.reduce((a, r) => a + Number(r[k] || 0), 0);
    const paid = d.payments.filter((p) => !p["ملغاة"]);
    const t = new PdfTable({
      company: app.store.state.company?.name, title: `تقرير ${label}`, logoImg: await PdfTable.logo(app.store.state.company),
      subtitle: `من ${Fmt.date(from)} إلى ${Fmt.date(new Date(to.getTime() - 1))}`,
      info: [["الفواتير", `${d.readings.length} · ${Fmt.money(sum(d.readings, "الفاتورة"))}`], ["المحصّل", `${paid.length} دفعة · ${Fmt.money(sum(paid, "المبلغ"))}`],
        ["مجموع الديون", Fmt.money(sum(d.debts, "الرصيد"))], ["عدد المدينين", String(d.debts.length)]],
      columns: [{ label: "الحساب", width: 1.2 }, { label: "الاسم", width: 3.6 }, { label: "الاستهلاك", width: 1.6, align: "left" }, { label: "الفاتورة", width: 1.6, align: "left" }, { label: "المدفوع", width: 1.6, align: "left" }, { label: "الرصيد", width: 1.8, align: "left" }],
    });
    const byCust = {};
    for (const r of d.readings) { const k = r["رقم الحساب"]; byCust[k] ??= { name: r["الاسم"], cons: 0, inv: 0, paid: 0 }; byCust[k].cons += r["الاستهلاك"]; byCust[k].inv += r["الفاتورة"]; }
    for (const p of paid) { const k = p["رقم الحساب"]; byCust[k] ??= { name: p["الاسم"], cons: 0, inv: 0, paid: 0 }; byCust[k].paid += p["المبلغ"]; }
    const bal = Object.fromEntries(app.store.state.customers.map((c) => [c.account_no, Number(c.balance)]));
    for (const [acc, v] of Object.entries(byCust).sort((a, b) => Number(a[0]) - Number(b[0]))) {
      t.row([acc, v.name, Fmt.num(v.cons), Fmt.money(v.inv), Fmt.money(v.paid), { text: Fmt.money(bal[acc] ?? 0), color: (bal[acc] ?? 0) > 0 ? PdfTable.colors.red : PdfTable.colors.text }]);
    }
    t.row(["", "المجموع", Fmt.num(sum(d.readings, "الاستهلاك")), Fmt.money(sum(d.readings, "الفاتورة")), Fmt.money(sum(paid, "المبلغ")), ""], { bold: true, fill: "#FFF4DC" });
    downloadFile(await t.toFile(`تقرير-${label}-${Fmt.isoDate()}.pdf`));
  }

  /** نسخة احتياطية كاملة لكل جداول الشركة */
  static async backup(app) {
    const { api, store } = app;
    const cid = store.profile.company_id;
    const tables = [["customers", "المشتركون"], ["cycles", "الدورات"], ["readings", "القراءات"], ["reading_edits", "تعديلات القراءات"],
      ["ledger", "الدفتر"], ["payments", "الدفعات"], ["messages", "الرسائل"], ["disconnections", "الفصل وإعادة التوصيل"],
      ["price_history", "سجل الأسعار"], ["company_settings", "الإعدادات"], ["expenses", "المصاريف"], ["main_meter_readings", "العداد الرئيسي"]];
    const ORDER = { company_settings: "company_id", cycles: "number", price_history: "effective_from" };
    const sheets = {};
    for (const [t, label] of tables) {
      try {
        const rows = await api.selectAll(t, (q) => q.eq("company_id", cid).order(ORDER[t] ?? "created_at"));
        sheets[label] = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v !== null && typeof v === "object" ? JSON.stringify(v) : v])));
      } catch (e) {
        if (e.network) throw e;
      }
    }
    await Exporter.writeWorkbook(sheets, `نسخة-احتياطية-${Fmt.isoDate()}.xlsx`);
  }
}
