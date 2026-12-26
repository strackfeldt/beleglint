"""Writes src/pdf/noto-sans.ts. Needs fonttools and the unhinted fonts of github.com/notofonts:

    python3 scripts/pdf-fonts.py NotoSans-Regular.ttf NotoSans-Bold.ttf > src/pdf/noto-sans.ts
"""
import base64
import io
import sys
import zlib

from fontTools import subset
from fontTools.ttLib import TTFont

# European languages: Latin with the letters of Sami, Romanian, Irish and Welsh, modern Greek, and
# Cyrillic from Bulgarian to Ukrainian. Not Vietnamese, pinyin and historical letters.
RANGES = """
20-7E A0-17F 18F 192 1E4-1E9 1EE-1EF 1FA-1FF 218-21B 259 292 2BB-2BC 2C6-2C7 2D8-2DD 37E 384-38A 38C 38E-3A1 3A3-3CE
400-45F 490-493 1E02-1E03 1E0A-1E0B 1E1E-1E1F 1E40-1E41 1E56-1E57 1E60-1E61 1E6A-1E6B 1E80-1E85 1E9E 1EF2-1EF3
2010-2027 202F-203A 2044 2070-208E 20A0-20BF 2113 2116-2117 2120-2122 2126 212E 2153-215E 2190-2193
2212 2215 221A 221E 2248 2260 2264-2265 25CF FB01-FB02
"""


def characters():
    for part in RANGES.split():
        first, _, last = part.partition("-")
        yield from range(int(first, 16), int(last or first, 16) + 1)


def reduced(path):
    font = TTFont(path, recalcTimestamp=False)
    options = subset.Options(layout_features=[], hinting=False, name_IDs=[0, 1, 2, 5, 6, 13], notdef_outline=True)
    options.drop_tables += ["GSUB", "GPOS", "GDEF", "DSIG", "STAT", "meta"]
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=characters())
    subsetter.subset(font)
    data = io.BytesIO()
    font.save(data)
    return base64.b64encode(zlib.compress(data.getvalue(), 9)).decode()


regular, bold = sys.argv[1:]
print(f"""// Noto Sans 2.015 without hints and layout tables, with the Latin, Greek and Cyrillic letters and the
// signs invoices use. Compressed (zlib) and in Base64. Licence: SIL Open Font License 1.1, see
// THIRD_PARTY_NOTICES.md. Written by scripts/pdf-fonts.py; do not edit.
export const REGULAR = "{reduced(regular)}"
export const BOLD = "{reduced(bold)}\"""")
