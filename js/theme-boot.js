// يطبّق الوضع الداكن/الفاتح قبل رسم الصفحة (ملف خارجي بسبب CSP)
(function () {
  try {
    var t = localStorage.getItem("addad.theme");
    if (t === "dark" || t === "light") document.documentElement.setAttribute("data-theme", t);
  } catch (e) { /* تخزين غير متاح */ }
})();
