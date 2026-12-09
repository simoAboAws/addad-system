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
      "رقم الحساب": Fmt.account(c), "الاسم": c.name, "رقم الهوية": c.national_id ?? "", "الجوال": c.phone, "رقم العداد": c.meter_no, "العنوان": c.address, "الطبلون": c.panel ?? "",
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
    const tables = [["customers", "المشتركون"], ["cycles", "الدورات"], ["readings", "القراءات"], ["reading_edits", "تعديلات القراءات"], ["meter_changes", "تغيير العدادات"],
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

  // ---------- كشف الدورة (نفس شكل كشف الشركة: كل مشترك بسطر) ----------
  /**
   * بيانات كشف دورة: لكل مشترك قراءته وفاتورته، والمدفوع خلال الدورة، والمتبقي السابق، والإجمالي المستحق آخر الدورة.
   * الفترة: من فتح الدورة لحد فتح اللي بعدها (أو هلأ). «متبقي سابق» = الإجمالي − الفاتورة + المدفوع
   * (بيشمل الدين القديم والرسوم والتسويات، فالمعادلة دايماً بتطلع صح).
   */
  static async cycleData(app, cycle, next) {
    const { api, store } = app;
    const cid = store.profile.company_id;
    const from = new Date(cycle.opened_at), to = next ? new Date(next.opened_at) : new Date(Date.now() + 60000);
    const [readings, payments, ledger] = await Promise.all([
      api.selectAll("readings", (q) => q.eq("company_id", cid).eq("cycle_id", cycle.id).order("id"), "customer_id, value, previous_value, consumption, price, actual_amount, final_amount, min_applied, meter_change, abnormal, edited"),
      api.selectAll("payments", (q) => q.eq("company_id", cid).eq("reversed", false).gte("created_at", from.toISOString()).lt("created_at", to.toISOString()).order("id"), "customer_id, amount"),
      api.selectAll("ledger", (q) => q.eq("company_id", cid).lt("created_at", to.toISOString()).order("id"), "customer_id, amount"),
    ]);
    const rd = Object.fromEntries(readings.map((r) => [r.customer_id, r]));
    const sumBy = (rows) => rows.reduce((m, r) => (m[r.customer_id] = (m[r.customer_id] ?? 0) + Number(r.amount), m), {});
    const paid = sumBy(payments), total = sumBy(ledger);
    const r2 = (x) => Math.round(x * 100) / 100;
    const list = store.state.customers.filter((c) => !c._temp && (c.status !== "archived" || rd[c.id]))
      .sort((a, b) => (a.account_no ?? 1e9) - (b.account_no ?? 1e9));
    const rows = list.map((c) => {
      const r = rd[c.id];
      const invoice = r ? Number(r.final_amount) : 0;
      const pay = paid[c.id] ?? 0;
      const due = r2(total[c.id] ?? 0);
      const notes = [!r && "لم تتم القراءة", r?.meter_change && "استبدال عداد", r?.edited && "قراءة معدّلة", r?.abnormal && "استهلاك غير معتاد",
        c.status === "disconnected" && "مفصول", c.status === "archived" && "مؤرشف"].filter(Boolean).join("، ");
      return {
        "الرقم": c.account_no ?? "", "اسم المشترك": c.name, "رقم الجوال": c.phone || "",
        "القراءة السابقة": r ? Number(r.previous_value) : c.last_value ?? c.prev_value ?? "",
        "القراءة الحالية": r ? Number(r.value) : "",
        "الكيلوات المستهلكة": r ? Number(r.consumption) : "",
        "سعر الكيلو": r ? Number(r.price) : "",
        "المبلغ الفعلي": r ? r2(Number(r.actual_amount)) : "",
        "فرق الحد الأدنى": r && r.min_applied ? r2(invoice - Number(r.actual_amount)) : r ? 0 : "",
        "فاتورة الدورة": invoice,
        "متبقي سابق": r2(due - invoice + pay),
        "المدفوع خلال الدورة": r2(pay),
        "إجمالي المستحق": due,
        "ملاحظات": notes,
      };
    });
    const sum = (k) => r2(rows.reduce((a, r) => a + (Number(r[k]) || 0), 0));
    const totals = {
      "الرقم": "", "اسم المشترك": "المجموع", "رقم الجوال": "", "القراءة السابقة": "", "القراءة الحالية": "",
      "الكيلوات المستهلكة": Math.round(sum("الكيلوات المستهلكة") * 1000) / 1000, "سعر الكيلو": "", "المبلغ الفعلي": sum("المبلغ الفعلي"),
      "فرق الحد الأدنى": sum("فرق الحد الأدنى"), "فاتورة الدورة": sum("فاتورة الدورة"), "متبقي سابق": sum("متبقي سابق"),
      "المدفوع خلال الدورة": sum("المدفوع خلال الدورة"), "إجمالي المستحق": sum("إجمالي المستحق"), "ملاحظات": "",
    };
    const summary = [
      ["الدورة", cycle.number], ["تاريخ القراءة", Fmt.date(cycle.scheduled_date)],
      ["الفترة", `من ${Fmt.date(from)} إلى ${next ? Fmt.date(to) : "الآن"}`],
      ["عدد المشتركين", rows.length], ["القراءات المسجّلة", readings.length],
      ["الكيلوات المستهلكة", totals["الكيلوات المستهلكة"]], ["مجموع فواتير الدورة", totals["فاتورة الدورة"]],
      ["منها فرق الحد الأدنى", totals["فرق الحد الأدنى"]], ["متبقي سابق", totals["متبقي سابق"]],
      ["المحصّل خلال الدورة", totals["المدفوع خلال الدورة"]], ["إجمالي المستحق (المتبقي تحصيله)", totals["إجمالي المستحق"]],
    ];
    return { rows, totals, summary };
  }

  static async cycleExcel(app, cycle, next) {
    const d = await Exporter.cycleData(app, cycle, next);
    await Exporter.writeWorkbook({
      [`كشف الدورة ${cycle.number}`]: [...d.rows, d.totals],
      "الملخص": d.summary.map(([k, v]) => ({ "البند": k, "القيمة": v })),
    }, `كشف-الدورة-${cycle.number}-${Fmt.isoDate()}.xlsx`);
  }

  static async cyclePdf(app, cycle, next) {
    const d = await Exporter.cycleData(app, cycle, next);
    await loadScript("vendor/jspdf.umd.min.js", () => window.jspdf);
    await PdfTable.ready();
    const company = app.store.state.company;
    const n = (x) => (x === "" || x === null || x === undefined ? "" : Fmt.num(x));
    const m = (x) => (x === "" || x === null || x === undefined ? "" : Fmt.money(x));
    const t = new PdfTable({
      landscape: true, fontSize: 16,
      company: company?.name, title: `كشف الدورة ${cycle.number}`, logoImg: await PdfTable.logo(company),
      subtitle: d.summary[2][1],
      info: d.summary.filter(([k]) => ["عدد المشتركين", "القراءات المسجّلة", "مجموع فواتير الدورة", "المحصّل خلال الدورة", "متبقي سابق", "إجمالي المستحق (المتبقي تحصيله)"].includes(k))
        .map(([k, v]) => [k.replace(" (المتبقي تحصيله)", ""), typeof v === "number" && !k.startsWith("عدد") && !k.startsWith("القراءات") ? Fmt.money(v) : String(v)]),
      columns: [
        { label: "الرقم", width: 0.8 }, { label: "اسم المشترك", width: 3 }, { label: "الجوال", width: 1.8, align: "left" },
        { label: "السابقة", width: 1.4, align: "left" }, { label: "الحالية", width: 1.4, align: "left" }, { label: "الكيلوات", width: 1.1, align: "left" },
        { label: "السعر", width: 0.9, align: "left" }, { label: "الفعلي", width: 1.1, align: "left" }, { label: "فرق الحد", width: 1, align: "left" },
        { label: "الفاتورة", width: 1.1, align: "left" }, { label: "متبقي سابق", width: 1.3, align: "left" }, { label: "المدفوع", width: 1.1, align: "left" },
        { label: "المستحق", width: 1.3, align: "left" }, { label: "ملاحظات", width: 2.2 },
      ],
    });
    const C = PdfTable.colors;
    for (const r of d.rows) {
      t.row([String(r["الرقم"]), r["اسم المشترك"], r["رقم الجوال"], n(r["القراءة السابقة"]), n(r["القراءة الحالية"]), n(r["الكيلوات المستهلكة"]),
        n(r["سعر الكيلو"]), m(r["المبلغ الفعلي"]), m(r["فرق الحد الأدنى"]), m(r["فاتورة الدورة"]), m(r["متبقي سابق"]),
        r["المدفوع خلال الدورة"] ? { text: m(r["المدفوع خلال الدورة"]), color: C.green } : "",
        { text: m(r["إجمالي المستحق"]), weight: 700, color: r["إجمالي المستحق"] > 0 ? C.red : C.text }, r["ملاحظات"]]);
    }
    const s = d.totals;
    t.row(["", "المجموع", "", "", "", n(s["الكيلوات المستهلكة"]), "", m(s["المبلغ الفعلي"]), m(s["فرق الحد الأدنى"]), m(s["فاتورة الدورة"]),
      m(s["متبقي سابق"]), m(s["المدفوع خلال الدورة"]), m(s["إجمالي المستحق"]), ""], { bold: true, fill: "#FFF4DC" });
    downloadFile(await t.toFile(`كشف-الدورة-${cycle.number}-${Fmt.isoDate()}.pdf`));
  }
}
