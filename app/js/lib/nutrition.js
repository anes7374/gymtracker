// Ernährung: Nährwerte umrechnen, Rezepte, Tagesbilanz, Verlauf, Erhaltungsbedarf,
// Open-Food-Facts-Daten übernehmen. Rein, ohne DOM – auch in Node testbar.
//
// Lebensmittel: { id, name, brand?, kcal, protein, carbs, fat (je 100 g/ml),
//                 unit: 'g'|'ml', portion?: { name, grams }, barcode?, source, fav? }
// Rezept:       { id, name, portions, cookedGrams?, items: [{ foodId, grams }], fav? }
// Tagebuch:     { id, day: 'YYYY-MM-DD', at, meal, name, ref: { type, id }, amount,
//                 unit: 'g'|'portion', kcal, protein, carbs, fat }
//               Die Nährwerte sind ein Schnappschuss: Ändert sich später ein Rezept,
//               bleiben vergangene Tage unverändert.

import { dayKey, addDays } from './stats.js';
import { dailyWeights } from './bulk.js';

export const MACROS = ['kcal', 'protein', 'carbs', 'fat'];
export const MEALS = [
  { key: 'breakfast', label: 'Frühstück' },
  { key: 'lunch', label: 'Mittagessen' },
  { key: 'dinner', label: 'Abendessen' },
  { key: 'snack', label: 'Snacks' },
];
export const DEFAULT_GOALS = { kcal: 2650, protein: 190, fat: 80, corridor: 150 };
export const KCAL_PER_KG = 7700; // grobe Energiedichte von Körpergewebe

const zero = () => ({ kcal: 0, protein: 0, carbs: 0, fat: 0 });
const r1 = (v) => Math.round(v * 10) / 10;

/** Nährwerte für `grams` eines Lebensmittels (Werte je 100 g). */
export function macrosFor(food, grams) {
  const f = grams / 100;
  return { kcal: Math.round((food.kcal || 0) * f), protein: r1((food.protein || 0) * f), carbs: r1((food.carbs || 0) * f), fat: r1((food.fat || 0) * f) };
}

/** Summe mehrerer Nährwert-Objekte (ungerundet bis auf kcal). */
export function sumMacros(list) {
  const t = zero();
  for (const x of list) for (const k of MACROS) t[k] += x[k] || 0;
  return { kcal: Math.round(t.kcal), protein: r1(t.protein), carbs: r1(t.carbs), fat: r1(t.fat) };
}

/**
 * Nährwerte eines Rezepts: gesamt, pro Portion und (falls das gekochte
 * Gesamtgewicht bekannt ist) je 100 g. Fehlende Zutaten werden übersprungen
 * und in `missing` gezählt.
 */
export function recipeTotals(recipe, foodsById) {
  let missing = 0;
  const parts = [];
  let rawGrams = 0;
  for (const it of recipe.items || []) {
    const f = foodsById.get(it.foodId);
    if (!f) { missing++; continue; }
    parts.push(macrosFor(f, it.grams));
    rawGrams += it.grams;
  }
  const total = sumMacros(parts);
  const portions = recipe.portions > 0 ? recipe.portions : 1;
  const per = (d) => ({ kcal: Math.round(total.kcal / d), protein: r1(total.protein / d), carbs: r1(total.carbs / d), fat: r1(total.fat / d) });
  const grams = recipe.cookedGrams > 0 ? recipe.cookedGrams : rawGrams;
  return { total, perPortion: per(portions), per100: grams > 0 ? per(grams / 100) : null, grams, missing };
}

/**
 * Neuer Tagebuch-Eintrag mit Nährwert-Schnappschuss.
 * item: Lebensmittel oder Rezept; für Rezepte `totals` = recipeTotals(...).
 * unit 'g' (Gramm/ml) oder 'portion'.
 */
export function makeEntry({ item, type, totals = null, amount, unit, meal, day, at = Date.now(), id }) {
  let m;
  if (type === 'recipe') {
    m = unit === 'portion'
      ? scale(totals.perPortion, amount)
      : scale(totals.per100 || zero(), amount / 100);
  } else {
    m = unit === 'portion' ? macrosFor(item, (item.portion?.grams || 100) * amount) : macrosFor(item, amount);
  }
  return { id, day, at, meal, name: item.name, ref: { type, id: item.id }, amount, unit, ...m };
}

function scale(m, f) {
  return { kcal: Math.round(m.kcal * f), protein: r1(m.protein * f), carbs: r1(m.carbs * f), fat: r1(m.fat * f) };
}

/** Eintrag auf eine neue Menge umrechnen (gleiches Verhältnis wie beim Speichern). */
export function rescaleEntry(entry, amount) {
  if (!(entry.amount > 0)) return { ...entry, amount };
  return { ...entry, ...scale(entry, amount / entry.amount), amount };
}

/** Kohlenhydrat-Ziel: was von den Kalorien nach Protein (4) und Fett (9) übrig bleibt. */
export function carbsGoal(goals) {
  return Math.max(0, Math.round((goals.kcal - goals.protein * 4 - goals.fat * 9) / 4));
}

/** Tagesbilanz: Summen, je Mahlzeit, Rest zum Ziel. */
export function daySummary(entries, goals = DEFAULT_GOALS) {
  const g = { ...DEFAULT_GOALS, ...goals };
  const target = { kcal: g.kcal, protein: g.protein, fat: g.fat, carbs: carbsGoal(g) };
  const total = sumMacros(entries);
  const byMeal = Object.fromEntries(MEALS.map((m) => [m.key, sumMacros(entries.filter((e) => e.meal === m.key))]));
  const left = Object.fromEntries(MACROS.map((k) => [k, k === 'kcal' ? target.kcal - total.kcal : r1(target[k] - total[k])]));
  // Kalorien-Korridor (z. B. ±150): darin = Ziel erreicht
  const corridor = g.corridor ?? 0;
  const kcalStatus = total.kcal < g.kcal - corridor ? 'under' : total.kcal > g.kcal + corridor ? 'over' : 'in';
  return { total, byMeal, target, left, corridor, kcalStatus, count: entries.length };
}

/**
 * Zuletzt verwendete Lebensmittel/Rezepte (ohne Duplikate), neueste zuerst,
 * jeweils mit der zuletzt gegessenen Menge. `meal` bevorzugt Einträge dieser Mahlzeit.
 */
export function recentItems(log, { limit = 12, meal = null } = {}) {
  const sorted = log.filter((e) => e.ref.type !== 'quick').sort((a, b) => b.at - a.at);
  const pick = (list) => {
    const seen = new Map();
    for (const e of list) {
      const k = e.ref.type + ':' + e.ref.id;
      if (!seen.has(k)) seen.set(k, { ref: e.ref, name: e.name, amount: e.amount, unit: e.unit, at: e.at });
    }
    return [...seen.values()];
  };
  const preferred = meal ? pick(sorted.filter((e) => e.meal === meal)) : [];
  const rest = pick(sorted).filter((x) => !preferred.some((p) => p.ref.type === x.ref.type && p.ref.id === x.ref.id));
  return [...preferred, ...rest].slice(0, limit);
}

/**
 * Am häufigsten gegessen in den letzten `days` Tagen (ohne Doppelte), mit der
 * zuletzt gegessenen Menge.
 */
export function frequentItems(log, { days = 60, now = Date.now(), limit = 25 } = {}) {
  const from = now - days * 86400000;
  const map = new Map();
  for (const e of log) {
    if (e.at < from || e.ref.type === 'quick') continue;
    const k = e.ref.type + ':' + e.ref.id;
    const cur = map.get(k);
    if (!cur) map.set(k, { ref: e.ref, name: e.name, amount: e.amount, unit: e.unit, at: e.at, count: 1 });
    else { cur.count++; if (e.at > cur.at) Object.assign(cur, { amount: e.amount, unit: e.unit, at: e.at }); }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || b.at - a.at).slice(0, limit);
}

/** Schnell-Eintrag ohne Lebensmittel (z. B. auswärts gegessen). */
export function quickEntry({ name, kcal, protein = 0, carbs = 0, fat = 0, meal, day, at = Date.now(), id }) {
  return {
    id, day, at, meal, name: name || 'Schnell-Eintrag', ref: { type: 'quick', id: 'quick' }, amount: 1, unit: 'portion',
    kcal: Math.round(kcal), protein: r1(protein), carbs: r1(carbs), fat: r1(fat),
  };
}

/** Summen je Tag von `from` bis `to` (Zeitstempel, inklusive), auch Tage ohne Eintrag. */
export function dailyTotals(log, from, to) {
  const byDay = new Map();
  for (const e of log) {
    if (!byDay.has(e.day)) byDay.set(e.day, []);
    byDay.get(e.day).push(e);
  }
  const out = [];
  for (let t = from; dayKey(t) <= dayKey(to); t = addDays(t, 1)) {
    const k = dayKey(t);
    const list = byDay.get(k) || [];
    out.push({ day: k, x: t, count: list.length, ...sumMacros(list) });
  }
  return out;
}

/** Schnitt über die Tage mit Einträgen. */
export function averageLogged(days) {
  const logged = days.filter((d) => d.count > 0);
  if (!logged.length) return { days: 0, kcal: null, protein: null, carbs: null, fat: null };
  const s = sumMacros(logged);
  const n = logged.length;
  return { days: n, kcal: Math.round(s.kcal / n), protein: r1(s.protein / n), carbs: r1(s.carbs / n), fat: r1(s.fat / n) };
}

/**
 * Geschätzter Erhaltungsbedarf: Ø gegessene Kalorien minus die Energie, die in
 * der Gewichtsänderung steckt (7700 kcal/kg). Gewichtsänderung als lineare
 * Regression über die Tageswerte – robuster als erster gegen letzten Wert.
 * Braucht mindestens `minDays` Tage mit Essen und ebenso viele Wiegungen.
 * Rückgabe: { tdee, intake, kgPerWeek, loggedDays, weighDays, confidence } oder null.
 */
export function estimateMaintenance(log, measurements, { now = Date.now(), days = 21, minDays = 14 } = {}) {
  const from = addDays(now, -(days - 1));
  const intakeDays = dailyTotals(log, from, now).filter((d) => d.count > 0);
  const weights = dailyWeights(measurements).filter((p) => p.x >= from && p.x <= now);
  if (intakeDays.length < minDays || weights.length < minDays) return null;
  const intake = intakeDays.reduce((s, d) => s + d.kcal, 0) / intakeDays.length;
  const n = weights.length;
  const mx = weights.reduce((s, p) => s + p.x, 0) / n;
  const my = weights.reduce((s, p) => s + p.y, 0) / n;
  let sxy = 0, sxx = 0;
  for (const p of weights) { sxy += (p.x - mx) * (p.y - my); sxx += (p.x - mx) ** 2; }
  const kgPerDay = sxx ? (sxy / sxx) * 86400000 : 0;
  const tdee = Math.round((intake - kgPerDay * KCAL_PER_KG) / 10) * 10;
  const coverage = Math.min(intakeDays.length, n) / days;
  return {
    tdee, intake: Math.round(intake), kgPerWeek: kgPerDay * 7,
    loggedDays: intakeDays.length, weighDays: n,
    confidence: coverage >= 0.85 ? 'gut' : coverage >= 0.65 ? 'mittel' : 'grob',
  };
}

// --- Open Food Facts --------------------------------------------------------------

const OFF_FIELDS = 'code,product_name,product_name_de,generic_name_de,brands,nutriments,serving_size,serving_quantity,quantity';
// Volltextsuche über search.openfoodfacts.org (die alte cgi-Suche erlaubt keine Browser-Anfragen).
// Der Suchindex enthält bei den meisten Produkten keine Nährwerte – die kommen beim
// Antippen über OFF_PRODUCT. Produkte aus Österreich/Deutschland zuerst.
const OFF_LIST_FIELDS = 'code,product_name,product_name_de,brands,quantity';
const luceneEscape = (q) => q.replace(/[+\-!(){}[\]^"~*?:\\/]|&&|\|\|/g, ' ').replace(/\b(AND|OR|NOT)\b/g, ' ').trim();
export const OFF_SEARCH = (q, { local = true } = {}) => {
  const terms = luceneEscape(q);
  const query = local ? `${terms} AND (countries:"en:austria" OR countries:"en:germany")` : terms;
  return `https://search.openfoodfacts.org/search?q=${encodeURIComponent(query)}&page_size=30&langs=de,en&fields=${OFF_LIST_FIELDS}`;
};

/** Treffer der Suche -> { code, name, brand, quantity } (ohne Nährwerte). */
export function offCandidate(hit) {
  const name = String(hit?.product_name_de || hit?.product_name || '').trim();
  if (!name || !hit.code) return null;
  const brand = [].concat(hit.brands || []).join(',').split(',')[0].replace(/^xx:/, '').trim();
  return { code: String(hit.code), name, brand: brand || undefined, quantity: hit.quantity ? String(hit.quantity) : undefined };
}
export const OFF_PRODUCT = (code) => `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${OFF_FIELDS}`;

/** Nur Ziffern, 8–14 Stellen = wahrscheinlich ein Barcode. */
export const looksLikeBarcode = (s) => /^\d{8,14}$/.test(String(s).replace(/\s/g, ''));

/**
 * Open-Food-Facts-Produkt -> Lebensmittel-Vorschlag (Werte je 100 g).
 * Ohne Kalorien oder Namen: null. Energie in kJ wird umgerechnet.
 */
export function foodFromOFF(p) {
  if (!p || typeof p !== 'object') return null;
  const n = p.nutriments || {};
  const val = (k) => {
    const v = n[k];
    const x = typeof v === 'string' ? parseFloat(v.replace(',', '.')) : v;
    return Number.isFinite(x) && x >= 0 ? x : null;
  };
  let kcal = val('energy-kcal_100g');
  if (kcal == null && val('energy-kj_100g') != null) kcal = val('energy-kj_100g') / 4.184;
  if (kcal == null && val('energy_100g') != null) kcal = val('energy_100g') / 4.184; // „energy“ ist in kJ
  const name = String(p.product_name_de || p.product_name || p.generic_name_de || '').trim();
  if (kcal == null || !name) return null;
  const servingGrams = Number(p.serving_quantity);
  const food = {
    name,
    brand: String(p.brands || '').split(',')[0].trim() || undefined,
    kcal: Math.round(kcal),
    protein: r1(val('proteins_100g') ?? 0),
    carbs: r1(val('carbohydrates_100g') ?? 0),
    fat: r1(val('fat_100g') ?? 0),
    unit: /ml|l\b/i.test(String(p.quantity || '')) && !/kg|\bg\b/i.test(String(p.quantity || '')) ? 'ml' : 'g',
    barcode: p.code ? String(p.code) : undefined,
    source: 'off',
  };
  if (servingGrams > 0 && servingGrams < 2000) {
    // „145.0g“ sagt nichts Neues – dann einfach „Portion“
    const label = String(p.serving_size || '').trim();
    food.portion = { name: !label || /^[\d.,\s]+(g|ml)?$/i.test(label) ? 'Portion' : label.slice(0, 40), grams: servingGrams };
  }
  // Plausibilität: Makros passen grob zu den Kalorien?
  const est = food.protein * 4 + food.carbs * 4 + food.fat * 9;
  food.suspicious = food.kcal > 0 && (est > food.kcal * 1.35 + 15 || est < food.kcal * 0.6 - 15);
  return food;
}
