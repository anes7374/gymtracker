// Wochenplan-Import (z. B. vom Coach): Ziele, Lebensmittel, Rezepte und ein
// Plan je Wochentag. Prüfen, Änderungen berechnen, Rückgängig – alles rein,
// ohne Datenbank und Bildschirm (auch in Node testbar und später vom Pi nutzbar).
//
// Datei (Version 1):
// { version: 1, ziele?: { kcal, protein, fett },
//   lebensmittel?: [{ name, kcal100, protein100, kh100, fett100 }],
//   rezepte?: [{ name, portionen, zutaten: [{ lebensmittel, gramm }] }],
//   wochenplan?: { mo: [{ mahlzeit, uhrzeit?, rezept, portionen } | { mahlzeit, uhrzeit?, lebensmittel, gramm }], di, … } }
//
// Gespeicherter Plan (meta „wochenplan“):
// { version: 1, importedAt, days: { mo: [{ meal, time, type: 'food'|'recipe', id, name, amount, unit: 'g'|'portion' }] } }

import { macrosFor, recipeTotals } from './nutrition.js';
import { uid as defaultUid } from './uid.js';

export const PLAN_VERSION = 1;
export const MAX_BYTES = 1024 * 1024;
export const WEEKDAYS = ['mo', 'di', 'mi', 'do', 'fr', 'sa', 'so'];
export const WEEKDAY_LABEL = { mo: 'Mo', di: 'Di', mi: 'Mi', do: 'Do', fr: 'Fr', sa: 'Sa', so: 'So' };
export const MEAL_MAP = { fruehstueck: 'breakfast', 'frühstück': 'breakfast', mittag: 'lunch', abend: 'dinner', snack: 'snack' };
const NAME_MAX = 80;

/** Wochentag-Schlüssel ('mo' … 'so') zu einem Datum. */
export const weekdayKey = (ts) => WEEKDAYS[(new Date(ts).getDay() + 6) % 7];

/** Zuordnung über den Namen: ohne Groß-/Kleinschreibung und doppelte Leerzeichen. */
export const nameKey = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const cleanName = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').slice(0, NAME_MAX);
const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const r1 = (v) => Math.round(v * 10) / 10;

/**
 * Datei lesen und prüfen. text: Inhalt (String) oder schon gelesenes Objekt.
 * bestand: { foods, recipes } aus der App – Verweise dürfen auch darauf zeigen.
 * Rückgabe: { ok: true, plan, warnungen } oder { ok: false, fehler: [...], warnungen }
 * plan ist bereinigt: Namen gekürzt, unbekannte Felder weg, Zahlen geprüft.
 */
export function parsePlan(text, bestand = {}) {
  const fehler = [];
  const warnungen = [];
  let raw = text;
  if (typeof text === 'string') {
    const bytes = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text).length : text.length;
    if (bytes > MAX_BYTES) return { ok: false, fehler: [`Die Datei ist zu groß (${Math.round(bytes / 1024)} KB, höchstens 1024 KB).`], warnungen };
    try {
      raw = JSON.parse(text.replace(/^﻿/, ''));
    } catch {
      return { ok: false, fehler: ['Die Datei ist keine gültige Wochenplan-Datei (kein lesbares JSON).'], warnungen };
    }
  } else if (JSON.stringify(text ?? null).length > MAX_BYTES) {
    return { ok: false, fehler: ['Die Datei ist zu groß (höchstens 1024 KB).'], warnungen };
  }
  if (!isObj(raw)) return { ok: false, fehler: ['Die Datei enthält keinen Wochenplan.'], warnungen };
  if (raw.version !== PLAN_VERSION) {
    return { ok: false, fehler: [raw.version == null ? 'Die Angabe „version“ fehlt.' : `Version ${raw.version} wird nicht unterstützt (erwartet: ${PLAN_VERSION}).`], warnungen };
  }

  // Zahl prüfen: Pflicht/optional, Bereich
  const num = (v, label, min, max, { required = true } = {}) => {
    if (v == null || v === '') {
      if (required) fehler.push(`${label} fehlt.`);
      return null;
    }
    const x = typeof v === 'string' ? Number(v.replace(',', '.')) : v;
    if (typeof x !== 'number' || !Number.isFinite(x)) { fehler.push(`${label} muss eine Zahl sein.`); return null; }
    if (x < min || x > max) { fehler.push(`${label} muss zwischen ${min} und ${max} liegen (ist ${x}).`); return null; }
    return x;
  };
  const name = (v, label) => {
    if (typeof v !== 'string' || !v.trim()) { fehler.push(`${label}: Name fehlt.`); return null; }
    if (v.trim().length > NAME_MAX) warnungen.push(`${label}: Name auf ${NAME_MAX} Zeichen gekürzt.`);
    return cleanName(v);
  };
  const list = (v, label) => {
    if (v == null) return [];
    if (!Array.isArray(v)) { fehler.push(`„${label}“ muss eine Liste sein.`); return []; }
    return v;
  };

  // Ziele
  let ziele = null;
  if (raw.ziele != null) {
    if (!isObj(raw.ziele)) fehler.push('„ziele“ hat das falsche Format.');
    else {
      ziele = {
        kcal: num(raw.ziele.kcal, 'Ziel Kalorien', 1500, 5000),
        protein: num(raw.ziele.protein, 'Ziel Protein', 50, 400),
        fett: num(raw.ziele.fett, 'Ziel Fett', 20, 200),
      };
    }
  }

  // Lebensmittel
  const lebensmittel = [];
  const seenFood = new Set();
  list(raw.lebensmittel, 'lebensmittel').forEach((l, i) => {
    const label = `Lebensmittel ${i + 1}`;
    if (!isObj(l)) { fehler.push(`${label} hat das falsche Format.`); return; }
    const n = name(l.name, label);
    const lab = n ? `Lebensmittel „${n}“` : label;
    const item = {
      name: n,
      kcal100: num(l.kcal100, `${lab}: kcal100`, 0, 900),
      protein100: num(l.protein100, `${lab}: protein100`, 0, 100),
      kh100: num(l.kh100, `${lab}: kh100`, 0, 100),
      fett100: num(l.fett100, `${lab}: fett100`, 0, 100),
    };
    if (!n) return;
    if (seenFood.has(nameKey(n))) { warnungen.push(`${lab} steht doppelt in der Datei – der erste Eintrag zählt.`); return; }
    seenFood.add(nameKey(n));
    lebensmittel.push(item);
  });

  // Was gibt es schon (Datei + App)?
  const foodNames = new Set([...lebensmittel.map((l) => nameKey(l.name)), ...(bestand.foods || []).map((f) => nameKey(f.name))]);

  // Rezepte
  const rezepte = [];
  const seenRecipe = new Set();
  list(raw.rezepte, 'rezepte').forEach((r, i) => {
    const label = `Rezept ${i + 1}`;
    if (!isObj(r)) { fehler.push(`${label} hat das falsche Format.`); return; }
    const n = name(r.name, label);
    const lab = n ? `Rezept „${n}“` : label;
    const portionen = num(r.portionen ?? 1, `${lab}: portionen`, 0.1, 20);
    const zutaten = [];
    const zl = list(r.zutaten, `${lab}: zutaten`);
    if (!zl.length) fehler.push(`${lab}: Zutaten fehlen.`);
    zl.forEach((z, j) => {
      const zlab = `${lab}, Zutat ${j + 1}`;
      if (!isObj(z)) { fehler.push(`${zlab} hat das falsche Format.`); return; }
      const ln = typeof z.lebensmittel === 'string' ? cleanName(z.lebensmittel) : '';
      if (!ln) { fehler.push(`${zlab}: Lebensmittel fehlt.`); return; }
      const gramm = num(z.gramm, `${zlab} („${ln}“): gramm`, 0, 3000);
      if (!foodNames.has(nameKey(ln))) fehler.push(`${lab}: Lebensmittel „${ln}“ fehlt (weder in der Datei noch in der App).`);
      zutaten.push({ lebensmittel: ln, gramm });
    });
    if (!n) return;
    if (seenRecipe.has(nameKey(n))) { warnungen.push(`${lab} steht doppelt in der Datei – der erste Eintrag zählt.`); return; }
    seenRecipe.add(nameKey(n));
    rezepte.push({ name: n, portionen, zutaten });
  });
  const recipeNames = new Set([...rezepte.map((r) => nameKey(r.name)), ...(bestand.recipes || []).map((r) => nameKey(r.name))]);

  // Wochenplan
  let wochenplan = null;
  if (raw.wochenplan != null) {
    if (!isObj(raw.wochenplan)) fehler.push('„wochenplan“ hat das falsche Format.');
    else {
      wochenplan = {};
      for (const [tag, eintraege] of Object.entries(raw.wochenplan)) {
        const t = String(tag).toLowerCase();
        if (!WEEKDAYS.includes(t)) { fehler.push(`Wochenplan: „${tag}“ ist kein Wochentag (erlaubt: ${WEEKDAYS.join(', ')}).`); continue; }
        const lab = `Wochenplan ${WEEKDAY_LABEL[t]}`;
        wochenplan[t] = [];
        list(eintraege, lab).forEach((e, i) => {
          const elab = `${lab}, Eintrag ${i + 1}`;
          if (!isObj(e)) { fehler.push(`${elab} hat das falsche Format.`); return; }
          const meal = MEAL_MAP[String(e.mahlzeit ?? '').toLowerCase()];
          if (!meal) fehler.push(`${elab}: Mahlzeit „${e.mahlzeit ?? ''}“ unbekannt (erlaubt: fruehstueck, mittag, abend, snack).`);
          let uhrzeit = null;
          if (e.uhrzeit != null) {
            if (typeof e.uhrzeit === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(e.uhrzeit.trim())) uhrzeit = e.uhrzeit.trim().padStart(5, '0');
            else warnungen.push(`${elab}: Uhrzeit „${e.uhrzeit}“ ignoriert (Format HH:MM).`);
          }
          const hasR = typeof e.rezept === 'string' && e.rezept.trim();
          const hasL = typeof e.lebensmittel === 'string' && e.lebensmittel.trim();
          if (hasR && hasL) { fehler.push(`${elab}: entweder ein Rezept oder ein Lebensmittel, nicht beides.`); return; }
          if (hasR) {
            const rn = cleanName(e.rezept);
            if (!recipeNames.has(nameKey(rn))) fehler.push(`${lab}: Rezept „${rn}“ fehlt.`);
            const portionen = num(e.portionen ?? 1, `${elab} („${rn}“): portionen`, 0.1, 20);
            wochenplan[t].push({ meal, uhrzeit, rezept: rn, portionen });
          } else if (hasL) {
            const ln = cleanName(e.lebensmittel);
            if (!foodNames.has(nameKey(ln))) fehler.push(`${lab}: Lebensmittel „${ln}“ fehlt.`);
            const gramm = num(e.gramm, `${elab} („${ln}“): gramm`, 0, 3000);
            wochenplan[t].push({ meal, uhrzeit, lebensmittel: ln, gramm });
          } else {
            fehler.push(`${elab}: Rezept oder Lebensmittel fehlt.`);
          }
        });
        wochenplan[t].sort((a, b) => (a.uhrzeit || '99').localeCompare(b.uhrzeit || '99'));
      }
    }
  }

  if (!ziele && !lebensmittel.length && !rezepte.length && !wochenplan) fehler.push('Die Datei enthält weder Ziele noch Lebensmittel, Rezepte oder einen Wochenplan.');
  if (fehler.length) return { ok: false, fehler, warnungen };
  return { ok: true, plan: { version: PLAN_VERSION, ziele, lebensmittel, rezepte, wochenplan }, warnungen };
}

/** Datei-Lebensmittel -> Werte je 100 g im App-Format. */
const foodValues = (l) => ({ kcal: Math.round(l.kcal100), protein: r1(l.protein100), carbs: r1(l.kh100), fat: r1(l.fett100) });

/**
 * Makros pro Portion. rezept im Datei-Format ({ portionen, zutaten: [{ lebensmittel, gramm }] }),
 * lebensmittel: Datei- oder App-Lebensmittel (Namen werden ohne Groß-/Kleinschreibung zugeordnet).
 * Rückgabe: { kcal, protein, carbs, fat, fehlend: [Namen] }
 */
export function berechneRezept(rezept, lebensmittel) {
  const byName = new Map(lebensmittel.map((l) => [nameKey(l.name), 'kcal100' in l ? { ...l, ...foodValues(l) } : l]));
  const fehlend = [];
  const sum = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  for (const z of rezept.zutaten) {
    const f = byName.get(nameKey(z.lebensmittel));
    if (!f) { fehlend.push(z.lebensmittel); continue; }
    const m = macrosFor(f, z.gramm);
    for (const k of Object.keys(sum)) sum[k] += m[k];
  }
  const p = rezept.portionen > 0 ? rezept.portionen : 1;
  return { kcal: Math.round(sum.kcal / p), protein: r1(sum.protein / p), carbs: r1(sum.carbs / p), fat: r1(sum.fat / p), fehlend };
}

const sameFood = (a, b) => a.kcal === b.kcal && a.protein === b.protein && a.carbs === b.carbs && a.fat === b.fat;
const sameItems = (a, b) => a.length === b.length && a.every((x, i) => x.foodId === b[i].foodId && x.grams === b[i].grams);
// Nur selbst angelegte Lebensmittel werden überschrieben – Werte aus den Datenbanken (BLS, Open Food Facts) bleiben.
const ownFood = (f) => !f.source || f.source === 'custom' || f.source === 'plan';

/**
 * Berechnet, was ein Import ändern würde – ohne zu schreiben.
 * bestand: { foods, recipes, goals, wochenplan }
 * Rückgabe: {
 *   aenderungen: { lebensmittel: [{ name, art, hinweis? }], rezepte: [...], ziele: { alt, neu, geaendert } | null, tage: { mo: n, … } },
 *   schreiben: { foods: [...], recipes: [...], goals: {...} | null, wochenplan: {...} | null },
 *   rueckgaengig: { createdFoods: [ids], createdRecipes: [ids], foods: [vorher], recipes: [vorher], goals: vorher | null, wochenplan: vorher | null, hadPlan }
 * }
 * Das Ernährungsprotokoll wird nie angefasst; gelöscht wird nichts.
 */
export function planAnwenden(plan, bestand, { uid = defaultUid, now = Date.now() } = {}) {
  const foods = [...(bestand.foods || [])];
  const recipes = [...(bestand.recipes || [])];
  const foodByName = new Map(foods.map((f) => [nameKey(f.name), f]));
  const recipeByName = new Map(recipes.map((r) => [nameKey(r.name), r]));
  const aend = { lebensmittel: [], rezepte: [], ziele: null, tage: {} };
  const write = { foods: [], recipes: [], goals: null, wochenplan: null };
  const undo = { createdFoods: [], createdRecipes: [], foods: [], recipes: [], goals: null, wochenplan: bestand.wochenplan ?? null, hadPlan: plan.wochenplan != null };

  for (const l of plan.lebensmittel) {
    const v = foodValues(l);
    const cur = foodByName.get(nameKey(l.name));
    if (!cur) {
      const f = { id: uid(), name: l.name, ...v, unit: 'g', source: 'plan', createdAt: now, updatedAt: now };
      write.foods.push(f); foodByName.set(nameKey(l.name), f); undo.createdFoods.push(f.id);
      aend.lebensmittel.push({ name: l.name, art: 'neu' });
    } else if (sameFood(cur, v)) {
      aend.lebensmittel.push({ name: cur.name, art: 'unveraendert' });
    } else if (!ownFood(cur)) {
      aend.lebensmittel.push({ name: cur.name, art: 'unveraendert', hinweis: 'aus der Nährwert-Datenbank – Werte der App bleiben' });
    } else {
      const f = { ...cur, ...v, updatedAt: now };
      write.foods.push(f); foodByName.set(nameKey(l.name), f); undo.foods.push(cur);
      aend.lebensmittel.push({ name: cur.name, art: 'aktualisiert', hinweis: `${cur.kcal} → ${v.kcal} kcal/100 g` });
    }
  }

  for (const r of plan.rezepte) {
    const items = r.zutaten.map((z) => ({ foodId: foodByName.get(nameKey(z.lebensmittel)).id, grams: z.gramm }));
    const cur = recipeByName.get(nameKey(r.name));
    if (!cur) {
      const rec = { id: uid(), name: r.name, portions: r.portionen, items, source: 'plan', createdAt: now, updatedAt: now };
      write.recipes.push(rec); recipeByName.set(nameKey(r.name), rec); undo.createdRecipes.push(rec.id);
      aend.rezepte.push({ name: r.name, art: 'neu' });
    } else if (cur.portions === r.portionen && sameItems(cur.items, items)) {
      aend.rezepte.push({ name: cur.name, art: 'unveraendert' });
    } else {
      const rec = { ...cur, portions: r.portionen, items, updatedAt: now };
      write.recipes.push(rec); recipeByName.set(nameKey(r.name), rec); undo.recipes.push(cur);
      aend.rezepte.push({ name: cur.name, art: 'aktualisiert' });
    }
  }

  if (plan.ziele) {
    const alt = bestand.goals || {};
    const neu = { ...alt, kcal: plan.ziele.kcal, protein: plan.ziele.protein, fat: plan.ziele.fett };
    const geaendert = alt.kcal !== neu.kcal || alt.protein !== neu.protein || alt.fat !== neu.fat;
    aend.ziele = { alt, neu, geaendert };
    if (geaendert) { write.goals = neu; undo.goals = alt; }
  }

  if (plan.wochenplan) {
    const days = {};
    for (const t of WEEKDAYS) {
      days[t] = (plan.wochenplan[t] || []).map((e) => (e.rezept
        ? { meal: e.meal, time: e.uhrzeit, type: 'recipe', id: recipeByName.get(nameKey(e.rezept)).id, name: recipeByName.get(nameKey(e.rezept)).name, amount: e.portionen, unit: 'portion' }
        : { meal: e.meal, time: e.uhrzeit, type: 'food', id: foodByName.get(nameKey(e.lebensmittel)).id, name: foodByName.get(nameKey(e.lebensmittel)).name, amount: e.gramm, unit: 'g' }));
      aend.tage[t] = days[t].length;
    }
    write.wochenplan = { version: PLAN_VERSION, importedAt: now, days };
  }
  return { aenderungen: aend, schreiben: write, rueckgaengig: undo };
}

/** Zählt die Änderungen für die Vorschau. */
export function zusammenfassung(aend) {
  const c = (list, art) => list.filter((x) => x.art === art).length;
  return {
    lebensmittel: { neu: c(aend.lebensmittel, 'neu'), aktualisiert: c(aend.lebensmittel, 'aktualisiert'), unveraendert: c(aend.lebensmittel, 'unveraendert') },
    rezepte: { neu: c(aend.rezepte, 'neu'), aktualisiert: c(aend.rezepte, 'aktualisiert'), unveraendert: c(aend.rezepte, 'unveraendert') },
    eintraege: Object.values(aend.tage).reduce((s, n) => s + n, 0),
  };
}

/**
 * Was „Rückgängig“ schreiben/löschen muss. Angelegte Lebensmittel/Rezepte werden
 * entfernt – außer sie werden inzwischen von einem anderen Rezept verwendet.
 * bestand: { recipes } (aktuell). Rückgabe: { putFoods, putRecipes, deleteFoods, deleteRecipes, goals, wochenplan }
 */
export function rueckgaengigAnwenden(undo, bestand = {}) {
  const createdRecipes = new Set(undo.createdRecipes);
  const stillUsed = new Set((bestand.recipes || []).filter((r) => !createdRecipes.has(r.id)).flatMap((r) => r.items.map((i) => i.foodId)));
  return {
    putFoods: undo.foods,
    putRecipes: undo.recipes,
    deleteFoods: undo.createdFoods.filter((id) => !stillUsed.has(id)),
    deleteRecipes: undo.createdRecipes,
    goals: undo.goals,
    wochenplan: undo.hadPlan ? { restore: undo.wochenplan } : null,
  };
}

/**
 * Plan-Einträge eines Tages mit Makros (Schnappschuss wie im Protokoll) und
 * „schon geloggt“ (gleiches Lebensmittel/Rezept in derselben Mahlzeit an dem Tag).
 */
export function planFuerTag(wochenplan, ts, { foods = [], recipes = [], log = [] } = {}) {
  const t = weekdayKey(ts);
  const entries = wochenplan?.days?.[t] || [];
  const foodById = new Map(foods.map((f) => [f.id, f]));
  const recipeById = new Map(recipes.map((r) => [r.id, r]));
  const used = new Map(); // gleiche Einträge mehrfach im Plan -> der Reihe nach abhaken
  return entries.map((e, idx) => {
    const item = e.type === 'recipe' ? recipeById.get(e.id) : foodById.get(e.id);
    let macros = null;
    if (item && e.type === 'food') macros = macrosFor(item, e.amount);
    else if (item) {
      const t2 = recipeTotals(item, foodById);
      macros = { kcal: Math.round(t2.perPortion.kcal * e.amount), protein: r1(t2.perPortion.protein * e.amount), carbs: r1(t2.perPortion.carbs * e.amount), fat: r1(t2.perPortion.fat * e.amount) };
    }
    const k = `${e.type}:${e.id}:${e.meal}`;
    const n = used.get(k) || 0;
    const logged = log.filter((x) => x.ref.type === e.type && x.ref.id === e.id && x.meal === e.meal).length > n;
    used.set(k, n + 1);
    // Zutaten eines Rezepts mit Gramm – umgerechnet auf die geplanten Portionen
    const zutaten = item && e.type === 'recipe'
      ? item.items.map((z) => ({ name: foodById.get(z.foodId)?.name ?? 'Gelöschtes Lebensmittel', gramm: Math.round((z.grams * e.amount) / (item.portions > 0 ? item.portions : 1)) }))
      : null;
    return { ...e, idx, weekday: t, item, macros, zutaten, logged, missing: !item };
  });
}
