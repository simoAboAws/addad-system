// تحليل التحصيل (انتقل من الرئيسية لصفحة التقارير، قرار 2/12): رسم آخر الدورات وتوزيع الدفعات
import { h, svgEl } from "../core/dom.js";
import { Fmt } from "../core/format.js";
import { METHODS, emptyState, spinner } from "../ui/components.js";

export function collectionChart(history, loading = false) {
  if (!history.length) return loading ? h("div", { class: "center-pad" }, spinner()) : emptyState("لا توجد دورات بعد", "chart");
  const W = 480, H = 200, pad = 28, n = history.length;
  const max = Math.max(1, ...history.map((x) => Math.max(Number(x.invoiced), Number(x.collected))));
  const slot = (W - pad) / n, bw = Math.min(18, slot / 3);
  const y = (v) => H - pad - (Number(v) / max) * (H - pad - 10);
  const g = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": "رسم التحصيل" });
  for (let i = 0; i <= 3; i++) {
    const yy = 10 + ((H - pad - 10) * i) / 3;
    g.append(svgEl("line", { x1: pad, x2: W, y1: yy, y2: yy, class: "chart__grid" }));
  }
  history.forEach((x, i) => {
    // من اليمين لليسار: أقدم دورة باليمين
    const cx = W - (i + 0.5) * slot;
    const inv = svgEl("rect", { x: cx + 1, y: y(x.invoiced), width: bw, height: H - pad - y(x.invoiced), rx: 3, class: "chart__bar chart__bar--due" });
    inv.append(svgEl("title", {}, `مستحق ${Fmt.money(x.invoiced)}`));
    const col = svgEl("rect", { x: cx - bw - 1, y: y(x.collected), width: bw, height: H - pad - y(x.collected), rx: 3, class: "chart__bar chart__bar--paid" });
    col.append(svgEl("title", {}, `محصّل ${Fmt.money(x.collected)}`));
    g.append(inv, col, svgEl("text", { x: cx, y: H - 8, class: "chart__label", "text-anchor": "middle" }, String(x.number)));
  });
  return h("div", {}, g, h("div", { class: "legend" },
    h("span", { class: "legend__item legend__item--due", text: "المستحق" }),
    h("span", { class: "legend__item legend__item--paid", text: "المحصّل" })));
}

export function methodsSplit(m) {
  const total = Object.values(m ?? {}).reduce((a, b) => a + Number(b), 0);
  if (!total) return emptyState("لا توجد دفعات في الدورة الحالية", "wallet");
  const bar = h("div", { class: "stack-bar" });
  const rows = [];
  for (const [k, label] of Object.entries(METHODS)) {
    const v = Number(m[k] ?? 0);
    const seg = h("span", { class: `stack-bar__seg stack-bar__seg--${k}` });
    seg.style.width = `${(v / total) * 100}%`;
    bar.append(seg);
    rows.push(h("li", { class: `method-row method-row--${k}` }, h("span", { class: "method-row__dot" }), h("span", { text: label }),
      h("strong", { text: Fmt.money(v) }), h("span", { class: "muted", text: Fmt.percent(v, total) })));
  }
  return h("div", {}, bar, h("ul", { class: "method-list" }, rows));
}
