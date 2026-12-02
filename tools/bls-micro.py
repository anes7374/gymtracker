"""BLS 4.0 (xlsx) -> app/data/bls-micro.json: Mikronährstoffe je 100 g.

Aufruf: python -I tools/bls-micro.py <BLS_4_0_Daten_2025_DE.xlsx> app/data/bls-micro.json
Quelle: Max Rubner-Institut, Bundeslebensmittelschlüssel 4.0 (CC BY 4.0), Download
unter https://www.blsdb.de. Wird nur bei Bedarf geladen (Seite „Nährstoffe“, Coach).
Format: { "source", "fields": [...], "items": { "<BLS-Code>": [Werte in Feld-Reihenfolge] } }
"""
import json, sys, openpyxl

src, dst = sys.argv[1], sys.argv[2]

# Feldname in der App -> Kürzel in der BLS-Tabelle (Einheiten wie im BLS)
FIELDS = [
    ('fiber', 'FIBT'),       # g
    ('salt', 'NACL'),        # g
    ('vitC', 'VITC'),        # mg
    ('vitD', 'VITD'),        # µg
    ('b12', 'VITB12'),       # µg
    ('folate', 'FOL'),       # µg Folat-Äquivalent
    ('vitA', 'VITAA'),       # µg RAE
    ('calcium', 'CA'),       # mg
    ('magnesium', 'MG'),     # mg
    ('iron', 'FE'),          # mg
    ('zinc', 'ZN'),          # mg
    ('potassium', 'K'),      # mg
    ('iodine', 'ID'),        # µg
]

wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
ws = wb.worksheets[0]
rows = ws.iter_rows(values_only=True)
header = [str(h or '') for h in next(rows)]

def col(code):
    for i, h in enumerate(header):
        if h.startswith(code + ' ') and 'Datenherkunft' not in h and 'Referenz' not in h:
            return i
    raise SystemExit('Spalte fehlt: ' + code)

C = [col(code) for _, code in FIELDS]

def num(v):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return 0
    if x <= 0:
        return 0
    # 3 gültige Stellen reichen – hält die Datei klein
    return float(f'{x:.3g}') if x < 100 else round(x)

items = {}
for r in rows:
    code = r[0]
    if not code:
        continue
    items[str(code)] = [num(r[i]) for i in C]

out = {
    'source': 'Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0 – Deutsche Nährstoffdatenbank. Karlsruhe. DOI: 10.25826/Data20251217-134202-0. Lizenz: CC BY 4.0',
    'fields': [f for f, _ in FIELDS],
    'items': items,
}
with open(dst, 'w', encoding='utf-8') as f:
    json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
print('Lebensmittel:', len(items))
