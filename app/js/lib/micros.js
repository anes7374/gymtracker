// Mikronährstoffe: Ballaststoffe, Gemüse/Obst, Salz, Vitamine, Mineralstoffe.
// Rein, ohne DOM – auch in Node testbar.
//
// Datenquelle: BLS 4.0 (app/data/bls-micro.json, Werte je 100 g). Ein Lebensmittel
// hat Mikro-Daten, wenn es einen BLS-Code hat: direkt (blsCode, aus der Suche
// übernommen) oder über eine Zuordnung (microRef, z. B. „Haferflocken“ aus dem
// Ernährungsplan ≈ BLS „Hafer Flocken“). Schnelleinträge und Markenprodukte ohne
// Zuordnung zählen nicht mit – die „Abdeckung“ sagt, wie viel der Kalorien erfasst ist.

import { searchAll, scoreName } from './food-search.js';
import { dayKey, addDays } from './stats.js';

/**
 * Bedarf: D-A-CH-Referenzwerte (DGE/ÖGE/SGE) für Männer 19–24 Jahre.
 * kind 'min' = mindestens, 'max' = höchstens. Reihenfolge = Anzeige.
 * note: kurzer Hinweis, warum der Wert aus dem Essen allein zu niedrig aussehen kann.
 */
export const NUTRIENTS = [
  { key: 'fiber', label: 'Ballaststoffe', unit: 'g', target: 30, kind: 'min', group: 'basis' },
  { key: 'veg', label: 'Gemüse', unit: 'g', target: 400, kind: 'min', group: 'basis' },
  { key: 'fruit', label: 'Obst', unit: 'g', target: 250, kind: 'min', group: 'basis' },
  { key: 'salt', label: 'Salz', unit: 'g', target: 6, kind: 'max', group: 'basis', note: 'Ohne nachgesalzenes Salz – das kommt noch dazu.' },
  { key: 'vitC', label: 'Vitamin C', unit: 'mg', target: 110, kind: 'min', group: 'vit' },
  { key: 'vitD', label: 'Vitamin D', unit: 'µg', target: 20, kind: 'min', group: 'vit', note: 'Kommt fast nur über Sonne auf die Haut, übers Essen kaum erreichbar – zählt nicht als Lücke.', noGap: true },
  { key: 'b12', label: 'Vitamin B12', unit: 'µg', target: 4, kind: 'min', group: 'vit' },
  { key: 'folate', label: 'Folat', unit: 'µg', target: 300, kind: 'min', group: 'vit' },
  { key: 'vitA', label: 'Vitamin A', unit: 'µg', target: 850, kind: 'min', group: 'vit' },
  { key: 'calcium', label: 'Calcium', unit: 'mg', target: 1000, kind: 'min', group: 'min' },
  { key: 'magnesium', label: 'Magnesium', unit: 'mg', target: 350, kind: 'min', group: 'min' },
  { key: 'iron', label: 'Eisen', unit: 'mg', target: 11, kind: 'min', group: 'min' },
  { key: 'zinc', label: 'Zink', unit: 'mg', target: 14, kind: 'min', group: 'min' },
  { key: 'potassium', label: 'Kalium', unit: 'mg', target: 4000, kind: 'min', group: 'min' },
  { key: 'iodine', label: 'Jod', unit: 'µg', target: 150, kind: 'min', group: 'min', note: 'Jodsalz beim Kochen ist nicht erfasst – das bringt meist viel.' },
];
export const NUTRIENT = Object.fromEntries(NUTRIENTS.map((n) => [n.key, n]));
/** Unter diesem Anteil des Bedarfs gilt ein Wert als Lücke. */
export const GAP_BELOW = 0.66;
/** Unter dieser Abdeckung sind die Werte nur grob (zu viel fehlt). */
export const LOW_COVERAGE = 0.8;

/** Tabelle aus bls-micro.json: Code -> { fiber, salt, … } je 100 g. */
export function microTable(json) {
  const map = new Map();
  for (const [code, vals] of Object.entries(json?.items || {})) {
    const o = {};
    json.fields.forEach((f, i) => { o[f] = vals[i] || 0; });
    map.set(code, o);
  }
  return map;
}

/** Gemüse/Obst nach BLS-Gruppe (G = Gemüse, F = Obst); Säfte, Getrocknetes, Pulver zählen nicht. */
export function produceKind(code, name = '') {
  if (!code) return null;
  if (/saft|getrocknet|pulver|instant|suppe|konserve, gezuckert|kompott/i.test(name)) return null;
  if (code[0] === 'G') return 'veg';
  if (code[0] === 'F') return 'fruit';
  if (/^R16/.test(code) && /tomate/i.test(name)) return 'veg'; // passierte Tomaten u. ä.
  return null;
}

/** BLS-Code eines Lebensmittels (direkt oder zugeordnet) – oder null. */
export function codeOf(food) {
  if (!food) return null;
  if (food.blsCode) return food.blsCode;
  if (food.microRef?.code) return food.microRef.code;
  return null;
}

/** Nur Lebensmittel aus dem Ernährungsplan automatisch zuordnen (allgemeine Namen) – eigene und Markenprodukte nicht. */
export function canAutoMatch(food) {
  return !!food && !codeOf(food) && !food.microRef && food.source === 'plan';
}

const norm = (t) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');
// Zusammengesetzte Gerichte/Backwaren – nur, wenn danach gesucht wurde
const COMPOSITE = /sauce|sosse|dressing|plunder|kuchen|torte|brotchen|auflauf|eintopf|suppe|salat|mit |gebrannt|dragiert|gezuckert|kandiert|frittiert|paniert/;
// Übliche Namen, die im BLS anders heißen
const SYNONYMS = [
  [/cottage/, 'Körniger Frischkäse'],
  [/penne|spaghetti|fusilli|nudel|pasta|makkaroni/, 'Teigwaren eifrei roh'],
  [/rinderhack|faschiert/, 'Rind Hackfleisch roh'],
  [/gemuse gemischt|mischgemuse/, 'Gemüsemischung'],
  [/^paprika/, 'Gemüsepaprika roh'],
  [/beeren gemischt|beerenmix/, 'Beerenmischung'],
];

/**
 * Passenden BLS-Eintrag für ein eigenes Lebensmittel finden (z. B. aus dem
 * Ernährungsplan). Probiert den ganzen Namen und Teile davon. Lieber keine
 * Zuordnung als eine falsche: Der BLS-Name muss mit einem Wort des Namens
 * beginnen, die Kalorien müssen passen (±25 %), keine Fertiggerichte.
 * Rückgabe: { code, name } oder null.
 */
export function autoMatch(food, base) {
  const words = food.name.replace(/[(),]/g, ' ').split(/\s+/).filter((w) => w && !/^\d/.test(w) && !/^(tk|roh|natur|normal|ohne|mit|bio)$/i.test(w));
  const stems = words.map((w) => norm(w).slice(0, 4)).filter((w) => w.length >= 2);
  const queries = [food.name, words.join(' ')];
  for (let i = 0; i < words.length; i++) queries.push(words.filter((_, k) => k !== i).join(' '));
  queries.push(...words.filter((w) => w.length >= 4).sort((a, b) => b.length - a.length));
  // Wortanfang reicht („Passierte“ -> „passiert“, „Mandeln“ -> „Mandel“)
  queries.push(...words.filter((w) => w.length >= 6).map((w) => w.slice(0, -1)));
  const wanted = norm(food.name);
  const synonyms = SYNONYMS.filter(([re]) => re.test(wanted)).map(([, q]) => q);
  queries.unshift(...synonyms);
  const seen = new Map();
  queries.forEach((q, qi) => {
    if (!q.trim()) return;
    const trusted = qi < synonyms.length;
    for (const b of searchAll(q, { base, limitBase: 20, limitOwn: 0 }).base) {
      // Ein Wort des BLS-Namens muss mit einem Wort des Namens beginnen („Hühnerei“ passt zu „Ei“)
      const bw = norm(b.name).split(/[\s,/()-]+/).filter(Boolean);
      if (!trusted && !stems.some((st) => bw.some((w) => w.startsWith(st) || (st.length <= 3 && w.endsWith(st))))) continue;
      if ('DXY'.includes(b.code[0]) || (COMPOSITE.test(norm(b.name)) && !COMPOSITE.test(wanted))) continue;
      // frühere (genauere) Anfragen zählen mehr
      const s = scoreName(b.idx, q) - qi * 0.4;
      if (!seen.has(b.code) || seen.get(b.code).s < s) seen.set(b.code, { b, s });
    }
  });
  const kcal = food.kcal || 0;
  let best = null;
  for (const { b, s } of seen.values()) {
    const diff = Math.abs(b.kcal - kcal);
    if (diff > Math.max(20, kcal * 0.25)) continue; // bei sehr leichten Lebensmitteln ±20 kcal
    const score = s - (diff / Math.max(kcal, 50)) * 4;
    if (!best || score > best.score) best = { b, score };
  }
  return best ? { code: best.b.code, name: best.b.name } : null;
}

/**
 * Gegessene Lebensmittel eines Eintrags: [{ food, grams }].
 * Rezepte über die Zutaten-Momentaufnahme (bzw. das aktuelle Rezept).
 * kcalOf: Kalorien des Eintrags (für die Abdeckung).
 */
export function entryParts(entry, { foods, recipes }) {
  const ref = entry.ref || {};
  if (ref.type === 'food') {
    const food = foods.get(ref.id);
    if (!food) return [];
    const grams = entry.unit === 'portion' ? (food.portion?.grams || 100) * entry.amount : entry.amount;
    return [{ food, grams, kcal: entry.kcal || 0 }];
  }
  if (ref.type === 'recipe') {
    let list = Array.isArray(entry.ingredients) ? entry.ingredients : null;
    if (!list) {
      const r = recipes.get(ref.id);
      if (!r) return [{ food: null, grams: 0, kcal: entry.kcal || 0 }];
      const total = (r.items || []).reduce((s, i) => s + i.grams, 0);
      const cooked = r.cookedGrams > 0 ? r.cookedGrams : total;
      const f = entry.unit === 'portion' ? entry.amount / (r.portions > 0 ? r.portions : 1) : entry.amount / (cooked || 1);
      list = (r.items || []).map((i) => ({ foodId: i.foodId, grams: i.grams * f }));
    }
    return list.map((i) => {
      const food = foods.get(i.foodId) || null;
      const kcal100 = i.kcal100 ?? food?.kcal ?? 0;
      return { food, grams: i.grams, kcal: (kcal100 * i.grams) / 100 };
    });
  }
  return [{ food: null, grams: 0, kcal: entry.kcal || 0 }]; // Schnelleintrag
}

const zeroTotals = () => Object.fromEntries(NUTRIENTS.map((n) => [n.key, 0]));

/**
 * Summe für eine Liste von Einträgen.
 * Rückgabe: { totals: { fiber, veg, … }, kcal, kcalKnown, coverage, missing: [Namen ohne Daten] }
 */
export function sumMicros(entries, ctx) {
  const totals = zeroTotals();
  let kcal = 0;
  let kcalKnown = 0;
  const missing = new Map();
  for (const e of entries) {
    for (const p of entryParts(e, ctx)) {
      kcal += p.kcal;
      const code = codeOf(p.food);
      const m = code && ctx.table.get(code);
      if (!m) {
        const name = p.food?.name || e.name;
        if (p.kcal > 0) missing.set(name, (missing.get(name) || 0) + p.kcal);
        continue;
      }
      kcalKnown += p.kcal;
      const f = p.grams / 100;
      for (const n of NUTRIENTS) if (n.key in m) totals[n.key] += m[n.key] * f;
      const kind = produceKind(code, ctx.baseNames?.get(code) || p.food.microRef?.name || p.food.name);
      if (kind) totals[kind] += p.grams;
    }
  }
  return {
    totals, kcal: Math.round(kcal), kcalKnown: Math.round(kcalKnown),
    coverage: kcal > 0 ? kcalKnown / kcal : 1,
    missing: [...missing.entries()].sort((a, b) => b[1] - a[1]).map(([name, k]) => ({ name, kcal: Math.round(k) })),
  };
}

/** Bewertung eines Werts: 'ok' | 'low' | 'gap' | 'over'. */
export function rate(n, value) {
  const share = value / n.target;
  if (n.kind === 'max') return share > 1 ? 'over' : 'ok';
  if (share >= 1) return 'ok';
  return share >= GAP_BELOW ? 'low' : 'gap';
}

/**
 * Bericht: Schnitt der letzten `days` Tage mit Einträgen (bis einschließlich `day`)
 * und der einzelne Tag. Rückgabe:
 * { day: {…sumMicros, rows}, avg: { days, coverage, rows, missing }, gaps: [keys] }
 * rows: [{ ...nutrient, value, share, status }]
 */
export function microReport(log, ctx, { day, days = 7 }) {
  const [y, m, d] = day.split('-').map(Number);
  const end = new Date(y, m - 1, d, 12).getTime();
  const keys = new Set(Array.from({ length: days }, (_, i) => dayKey(addDays(end, -i))));
  const byDay = new Map();
  for (const e of log) if (keys.has(e.day)) (byDay.get(e.day) || byDay.set(e.day, []).get(e.day)).push(e);
  const rowsOf = (totals, divisor = 1) => NUTRIENTS.map((n) => {
    const value = totals[n.key] / divisor;
    return { ...n, value, share: value / n.target, status: rate(n, value) };
  });
  const today = sumMicros(byDay.get(day) || [], ctx);
  const all = sumMicros([...byDay.values()].flat(), ctx);
  const n = byDay.size;
  const avgRows = rowsOf(all.totals, n || 1);
  return {
    day: { ...today, rows: rowsOf(today.totals), logged: byDay.has(day) },
    avg: { days: n, coverage: all.coverage, rows: avgRows, missing: all.missing },
    gaps: avgRows.filter((r) => !r.noGap && (r.status === 'gap' || r.status === 'over')).map((r) => r.key),
  };
}

/**
 * Wo steckt viel davon? Eigene Lebensmittel (mit Daten) nach Gehalt je typischer
 * Menge (Portion, sonst 100 g), nur was die Lücke spürbar füllt (≥ 10 % des Bedarfs).
 */
export function bestSources(key, foods, table, limit = 3) {
  const n = NUTRIENT[key];
  const out = [];
  for (const f of foods) {
    const code = codeOf(f);
    const m = code && table.get(code);
    if (!m) continue;
    const grams = f.portion?.grams || 100;
    const value = key === 'veg' || key === 'fruit'
      ? (produceKind(code, f.microRef?.name || f.name) === key ? grams : 0)
      : (m[key] || 0) * grams / 100;
    if (value >= n.target * 0.1) out.push({ food: f, grams, value, portion: f.portion?.name || `${grams} g` });
  }
  return out.sort((a, b) => b.value - a.value).slice(0, limit);
}

/** Für den Coach: kompakt, Prozent vom Bedarf (7-Tage-Schnitt) + heute. */
export function coachMicros(report) {
  if (!report || !report.avg.days) return null;
  const pct = (r) => Math.round(r.share * 100);
  return {
    hinweis: 'Prozent vom Tagesbedarf (D-A-CH, Männer 19–24). Salz: Höchstmenge. Nur Lebensmittel mit Nährstoffdaten zählen – bei niedriger Abdeckung sind die Werte zu niedrig.',
    abdeckung_7_tage_prozent: Math.round(report.avg.coverage * 100),
    tage_mit_eintraegen: report.avg.days,
    schnitt_7_tage: Object.fromEntries(report.avg.rows.map((r) => [r.label, `${pct(r)} % (${fmtVal(r.value, r.unit)} von ${r.kind === 'max' ? 'max. ' : ''}${r.target} ${r.unit})`])),
    heute: report.day.logged ? Object.fromEntries(report.day.rows.filter((r) => r.group === 'basis').map((r) => [r.label, `${fmtVal(r.value, r.unit)}`])) : null,
    luecken_7_tage: report.gaps.map((k) => NUTRIENT[k].label),
    ohne_daten: report.avg.missing.slice(0, 5).map((x) => x.name),
  };
}

function fmtVal(v, unit) {
  const r = v >= 100 ? Math.round(v) : v >= 10 ? Math.round(v) : Math.round(v * 10) / 10;
  return `${r} ${unit}`;
}
