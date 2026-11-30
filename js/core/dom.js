// أدوات بناء الواجهة بدون innerHTML (كل النصوص textContent لمنع XSS)

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * h("div", { class: "x", on: { click: fn }, attrs: {...}, dataset: {...} }, ...children)
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  applyProps(el, props);
  append(el, children);
  return el;
}

export function svgEl(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  append(el, children);
  return el;
}

function applyProps(el, props) {
  if (!props) return;
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = Array.isArray(v) ? v.filter(Boolean).join(" ") : v;
    else if (k === "text") el.textContent = v;
    else if (k === "on") for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === "attrs") for (const [a, av] of Object.entries(v)) { if (av !== null && av !== undefined && av !== false) el.setAttribute(a, av === true ? "" : String(av)); }
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k === "style") Object.assign(el.style, v);
    else if (k === "ref") v(el);
    else el[k] = v;
  }
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false || c === true) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

export function mount(el, ...children) {
  clear(el);
  return append(el, children);
}

// أيقونات خطّية 24×24 (نمط Lucide بخطوط نحيفة)
const ICONS = {
  home: ["M3 10.5 12 3l9 7.5", "M5 9.5V21h5v-6h4v6h5V9.5"],
  users: ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M22 21v-2a4 4 0 0 0-3-3.87", "M16 3.13a4 4 0 0 1 0 7.75"],
  gauge: ["M12 14 15.5 8.5", "M3.34 19a10 10 0 1 1 17.32 0"],
  message: ["M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"],
  more: ["M5 12h.01", "M12 12h.01", "M19 12h.01"],
  menu: ["M4 6h16", "M4 12h16", "M4 18h16"],
  plus: ["M12 5v14", "M5 12h14"],
  search: ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "m21 21-4.3-4.3"],
  check: ["M20 6 9 17l-5-5"],
  x: ["M18 6 6 18", "M6 6l12 12"],
  bell: ["M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9", "M10.3 21a1.94 1.94 0 0 0 3.4 0"],
  settings: ["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"],
  chart: ["M3 3v18h18", "M8 17V11", "M13 17V7", "M18 17v-4"],
  logout: ["M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4", "M16 17l5-5-5-5", "M21 12H9"],
  refresh: ["M21 12a9 9 0 1 1-2.64-6.36L21 8", "M21 3v5h-5"],
  phone: ["M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.9.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"],
  zap: ["M13 2 3 14h9l-1 8 10-12h-9l1-8z"],
  file: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6", "M8 13h8", "M8 17h5"],
  download: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "M7 10l5 5 5-5", "M12 15V3"],
  share: ["M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8", "M16 6l-4-4-4 4", "M12 2v13"],
  edit: ["M12 20h9", "M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"],
  power: ["M18.36 6.64a9 9 0 1 1-12.73 0", "M12 2v10"],
  userPlus: ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M19 8v6", "M22 11h-6"],
  sun: ["M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z", "M12 1v2", "M12 21v2", "M4.22 4.22l1.42 1.42", "M18.36 18.36l1.42 1.42", "M1 12h2", "M21 12h2", "M4.22 19.78l1.42-1.42", "M18.36 5.64l1.42-1.42"],
  moon: ["M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"],
  wallet: ["M20 12V8H6a2 2 0 0 1 0-4h12v4", "M4 6v12a2 2 0 0 0 2 2h14v-4", "M18 12a2 2 0 0 0 0 4h4v-4z"],
  building: ["M4 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17", "M16 9h3a1 1 0 0 1 1 1v11", "M2 21h20", "M8 7h4", "M8 11h4", "M8 15h4"],
  key: ["M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4"],
  list: ["M8 6h13", "M8 12h13", "M8 18h13", "M3 6h.01", "M3 12h.01", "M3 18h.01"],
  alert: ["M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z", "M12 9v4", "M12 17h.01"],
  chevronLeft: ["M15 18l-6-6 6-6"],
  chevronRight: ["M9 18l6-6-6-6"],
  chevronDown: ["M6 9l6 6 6-6"],
  backspace: ["M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z", "M18 9l-6 6", "M12 9l6 6"],
  wifiOff: ["M1 1l22 22", "M16.72 11.06A10.94 10.94 0 0 1 19 12.55", "M5 12.55a10.94 10.94 0 0 1 5.17-2.39", "M10.71 5.05A16 16 0 0 1 22.58 9", "M1.42 9a15.91 15.91 0 0 1 4.7-2.88", "M8.53 16.11a6 6 0 0 1 6.95 0", "M12 20h.01"],
  cloud: ["M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"],
  send: ["M22 2 11 13", "M22 2l-7 20-4-9-9-4z"],
  receipt: ["M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1z", "M8 7h8", "M8 11h8", "M8 15h5"],
  filter: ["M22 3H2l8 9.46V19l4 2v-8.54z"],
  star: ["M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"],
  clock: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M12 6v6l4 2"],
  trash: ["M3 6h18", "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6", "M10 11v6", "M14 11v6", "M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"],
  shield: ["M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"],
  fuel: ["M3 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18", "M3 22h12", "M15 10h2a2 2 0 0 1 2 2v3a2 2 0 0 0 4 0V8l-3-3", "M7 7h4"],
  activity: ["M22 12h-4l-3 9L9 3l-3 9H2"],
  calendar: ["M19 4H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z", "M16 2v4", "M8 2v4", "M3 10h18"],
  arrowUp: ["M12 19V5", "M5 12l7-7 7 7"],
  lock: ["M19 11H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2z", "M7 11V7a5 5 0 0 1 10 0v4"],
  // بدل الإيموجي (نفس نمط Lucide)
  checkCircle: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "m9 12 2 2 4-4"],
  xCircle: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "m15 9-6 6", "m9 9 6 6"],
  helpCircle: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3", "M12 17h.01"],
  bellOff: ["M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5", "M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7", "M10.3 21a1.94 1.94 0 0 0 3.4 0", "m2 2 20 20"],
  trendingUp: ["M22 7 13.5 15.5 8.5 10.5 2 17", "M16 7h6v6"],
  banknote: ["M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z", "M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z", "M6 12h.01", "M18 12h.01"],
};

// أيقونات «نافذة العدّاد» (G4 §7): شبكة 24 (الشارات 16)، خط 1.8، نهايات مستديرة
const P = (d, a = {}) => ["path", { d, ...a }];
const C = (cx, cy, r, a = {}) => ["circle", { cx, cy, r, ...a }];
const R = (x, y, width, height, rx, a = {}) => ["rect", { x, y, width, height, rx, ...a }];
const G4 = {
  "g-home": { els: [P("M4 11l8-6.5 8 6.5V20h-5.5v-5h-5v5H4z")] },
  "g-users": { els: [C(9, 8, 3.5), P("M2.5 19.5c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5M16 4.8a3.3 3.3 0 0 1 0 6.4M18 14.3c2 .7 3.2 2.5 3.6 5.2")] },
  "g-meter": { els: [R(3, 4, 18, 16, 2), R(6, 8, 12, 5, 1), P("M10 8v5M14 8v5M9 16.5h6")] },
  "g-msg": { els: [P("M4 5h16v11H9l-5 4z")] },
  "g-dots": { els: [C(5, 12, 1.7, { fill: "currentColor", stroke: "none" }), C(12, 12, 1.7, { fill: "currentColor", stroke: "none" }), C(19, 12, 1.7, { fill: "currentColor", stroke: "none" })] },
  "g-box": { els: [R(3, 7, 18, 12, 2), P("M3 11h18M8 7V5h8v2")] },
  "g-rep": { els: [P("M5 20V11M10 20V5M15 20v-7M20 20V8")] },
  "g-set": { els: [P("M4 7h10M18 7h2M4 17h4M12 17h8"), C(16, 7, 2), C(10, 17, 2)] },
  "g-dl": { els: [P("M12 4v11M7 10l5 5 5-5M5 20h14")] },
  "g-thm": { els: [C(12, 12, 8), P("M12 4a8 8 0 0 0 0 16z", { fill: "currentColor" })] },
  "g-acc": { els: [C(12, 8, 4), P("M4 20c1.2-3.8 4.2-6 8-6s6.8 2.2 8 6")] },
  "g-cof": { els: [P("M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.1 4.5 4.5 0 0 0 7 18zM4 4l16 16")] },
  "g-bs": { els: [P("M9 5h11v14H9l-6-7zM12 9.5l5 5M17 9.5l-5 5")] },
  "g-x": { els: [P("M6 6l12 12M18 6L6 18")] },
  "g-sync": { vb: 16, els: [P("M13 6.5A5 5 0 0 0 3.6 5M3 9.5A5 5 0 0 0 12.4 11M3 2.5v3h3M13 13.5v-3h-3")] },
  "g-bell": { vb: 16, els: [P("M4 11.5V7a4 4 0 0 1 8 0v4.5l1 1H3zM6.5 14.5h3")] },
  "g-search": { vb: 16, els: [C(7, 7, 4.5), P("M10.5 10.5L14 14")] },
  "g-chev": { vb: 16, els: [P("M10 3L5 8l5 5")] },
  "g-lock": { vb: 16, els: [R(3, 7, 10, 7, 1.5), P("M5.5 7V5a2.5 2.5 0 0 1 5 0v2")] },
  "g-tel": { els: [P("M6.5 3.5h3l1.5 4-2 1.3a11 11 0 0 0 5.2 5.2l1.3-2 4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4.5 5.5a2 2 0 0 1 2-2z")] },
  "g-doc": { els: [P("M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6")] },
  "g-clk": { els: [C(12, 13, 7), P("M12 9.5V13l2.5 1.5M5 4.5l-2 2M19 4.5l2 2")] },
  "g-plus": { els: [P("M12 5v14M5 12h14")] },
  "g-eye": { els: [P("M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"), C(12, 12, 3)] },
  "g-eye-off": { els: [P("M2 12s3.6-6.5 10-6.5c1.6 0 3 .4 4.2 1M22 12s-3.6 6.5-10 6.5c-1.6 0-3-.4-4.2-1"), P("M4 20L20 4")] },
  // شارات الحالة (شكل + نص، G4 §4)
  "st-un": { vb: 16, sw: 2, els: [C(8, 8, 5.5)] },
  "st-ok": { vb: 16, sw: 2.4, els: [P("M3 8.5l3.2 3.2L13 4.8")] },
  "st-pt": { vb: 16, sw: 2, els: [C(8, 8, 5.5), P("M8 2.5a5.5 5.5 0 0 0 0 11z", { fill: "currentColor" })] },
  "st-lt": { vb: 16, sw: 2, els: [C(8, 8, 6.5, { fill: "currentColor", stroke: "none" }), P("M8 4.6v4M8 11.2v.2", { class: "icon__knock" })] },
  "st-cut": { vb: 16, sw: 2, els: [C(8, 8, 5.5), P("M4.1 11.9l7.8-7.8")] },
};

/** نجمة «مشترك استثنائي» معبّاة بدل الإيموجي */
export function starMark(title = "مشترك استثنائي") {
  const el = icon("star", 15, "star-mark");
  el.setAttribute("role", "img");
  el.setAttribute("aria-hidden", "false");
  el.setAttribute("aria-label", title);
  el.append(svgEl("title", {}, title));
  return el;
}

export function icon(name, size = 22, cls = "") {
  const g = G4[name];
  if (g) {
    return svgEl("svg", {
      viewBox: `0 0 ${g.vb ?? 24} ${g.vb ?? 24}`, width: size, height: size, fill: "none", stroke: "currentColor",
      "stroke-width": g.sw ?? 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", class: `icon ${cls}`.trim(), "aria-hidden": "true",
    }, ...g.els.map(([tag, a]) => svgEl(tag, a)));
  }
  const paths = ICONS[name] ?? ICONS.more;
  return svgEl("svg", {
    viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor",
    "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round", class: `icon ${cls}`.trim(), "aria-hidden": "true",
  }, ...paths.map((d) => svgEl("path", { d })));
}

export const qs = (sel, root = document) => root.querySelector(sel);
export const qsa = (sel, root = document) => [...root.querySelectorAll(sel)];

export function debounce(fn, ms = 200) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const x = [...b].map((v) => v.toString(16).padStart(2, "0")).join("");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
