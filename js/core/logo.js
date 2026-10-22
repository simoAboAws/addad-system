// شعار الشركة: تصغير الصورة بالمتصفح لـ 256px وتخزينها كـ data:image (بتشتغل بدون نت)

const MAX = 256;

export class Logo {
  /** @returns {Promise<string>} data:image/png أو jpeg */
  static async fromFile(file) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("يُرجى اختيار صورة بصيغة PNG أو JPG");
    const url = URL.createObjectURL(file);
    try {
      const img = await Logo.load(url);
      const scale = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d").drawImage(img, 0, 0, w, h);
      let data = canvas.toDataURL("image/png");
      if (data.length > 280000) data = canvas.toDataURL("image/jpeg", 0.85);
      return data;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  static load(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("تعذّر قراءة الصورة"));
      img.src = src;
    });
  }

  /** يفتح اختيار ملف ويرجع data URL (أو null إذا ما اختار) */
  static pick() {
    return new Promise((resolve, reject) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/png,image/jpeg,image/webp";
      input.addEventListener("change", () => {
        const f = input.files?.[0];
        if (!f) return resolve(null);
        Logo.fromFile(f).then(resolve, reject);
      });
      input.click();
    });
  }
}
