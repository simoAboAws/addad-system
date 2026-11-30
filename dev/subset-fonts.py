# تقليص الخطوط المحفوظة بـ fonts/ (أداة تطوير، مش جزء من الموقع).
# المصادر (OFL-1.1) من github.com/google/fonts:
#   ofl/ibmplexsansarabic/IBMPlexSansArabic-Regular.ttf و IBMPlexSansArabic-Bold.ttf
#   ofl/alexandria/Alexandria[wght].ttf   (متغيّر 100-900، نأخذ منه 700 فقط)
# التشغيل:  pip install fonttools brotli
#           python3 dev/subset-fonts.py <مجلد الملفات الأصلية>
# الناتج: fonts/plex-arabic-latin-{400,700}.woff2 (مع ₪ U+20AA) و fonts/alexandria-{arabic,latin}-700.woff2
# ملفات Plex العربية (plex-arabic-arabic-*) ما بتتغيّر.
import sys, os
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

SRC = sys.argv[1] if len(sys.argv) > 1 else "."
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "fonts")

def ranges(spec):
    out = set()
    for part in spec.split(","):
        a, _, b = part.strip().partition("-")
        out.update(range(int(a, 16), int(b or a, 16) + 1))
    return out

# نفس محارف ملفات Plex اللاتينية السابقة + ₪ (كان معلَن بـ unicode-range بس مش موجود بالملف)
PLEX_LATIN = ranges("0000,000D,0020-007E,00A0-00FF,0131,0152-0153,02BB-02BC,02C6,02DA,02DC,0300-0301,0303-0304,0308,"
                    "2013-2014,2018-201A,201C-201E,2022,2026,2039-203A,2044,20AA,20AC,2122,2191,2193,2212,2215")
PLEX_FEATURES = ["ccmp", "dnom", "frac", "kern", "liga", "locl", "mark", "numr"]

# Alexandria 700: حروف العناوين العربية الأساسية + اللاتيني والأرقام (tnum لازم للأرقام الجدولية)
ALEX_ARABIC = ranges("060C,061B,061F,0621-063A,0640-0652,0660-066D,0670,200C-200D")
ALEX_LATIN = ranges("0020-007E,00A0,00D7,2013-2014,2018-201A,201C-201D,2026,2212")
ALEX_FEATURES = ["ccmp", "init", "medi", "fina", "rlig", "liga", "calt", "mark", "mkmk", "kern", "locl", "tnum", "lnum"]

def run(font, unicodes, features, out):
    o = subset.Options()
    o.flavor = "woff2"
    o.layout_features = features
    o.hinting = False
    o.desubroutinize = True
    o.name_IDs = [0, 1, 2, 3, 4, 5, 6]
    o.notdef_outline = True
    s = subset.Subsetter(o)
    s.populate(unicodes=unicodes)
    s.subset(font)
    font.flavor = "woff2"
    font.save(out)
    print(os.path.basename(out), os.path.getsize(out))

for w, name in ((400, "Regular"), (700, "Bold")):
    run(TTFont(os.path.join(SRC, f"IBMPlexSansArabic-{name}.ttf")), PLEX_LATIN, PLEX_FEATURES, os.path.join(OUT, f"plex-arabic-latin-{w}.woff2"))

alex = os.path.join(SRC, "Alexandria[wght].ttf")
for part, uni in (("arabic", ALEX_ARABIC), ("latin", ALEX_LATIN)):
    f = instancer.instantiateVariableFont(TTFont(alex), {"wght": 700})
    run(f, uni, ALEX_FEATURES, os.path.join(OUT, f"alexandria-{part}-700.woff2"))
