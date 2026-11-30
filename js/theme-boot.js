// يطبّق المظهر قبل رسم الصفحة (ملف خارجي بسبب CSP). الفاتح افتراضي (قرار المالك، G4)، والداكن باختيار المستخدم فقط.
(function () {
  var t = "light";
  try { if (localStorage.getItem("addad.theme") === "dark") t = "dark"; } catch (e) { /* تخزين غير متاح */ }
  document.documentElement.setAttribute("data-theme", t);
  var m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute("content", t === "dark" ? "#0B0C0E" : "#FFFFFF");
})();
