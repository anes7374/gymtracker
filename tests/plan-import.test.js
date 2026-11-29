// Tests: Wochenplan-Import (prüfen, Rezept-Makros, anwenden, keine Duplikate,
// Protokoll unberührt, Rückgängig, Plan für heute).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePlan, berechneRezept, planAnwenden, rueckgaengigAnwenden, planFuerTag, zusammenfassung, weekdayKey } from '../app/js/lib/plan-import.js';

const datei = () => ({
  version: 1,
  ziele: { kcal: 3000, protein: 190, fett: 80 },
  lebensmittel: [
    { name: 'Hähnchenbrust roh', kcal100: 110, protein100: 23.0, kh100: 0, fett100: 1.2 },
    { name: 'Penne roh', kcal100: 355, protein100: 12.5, kh100: 70, fett100: 1.8 },
    { name: 'Unbekanntes Feld', kcal100: 50, protein100: 1, kh100: 10, fett100: 0, farbe: 'rot' },
  ],
  rezepte: [
    { name: 'Penne mit Hähnchen', portionen: 1, zutaten: [{ lebensmittel: 'Hähnchenbrust roh', gramm: 175 }, { lebensmittel: 'penne ROH', gramm: 100 }] },
  ],
  wochenplan: {
    mo: [
      { mahlzeit: 'mittag', uhrzeit: '13:30', rezept: 'Penne mit Hähnchen', portionen: 1 },
      { mahlzeit: 'fruehstueck', uhrzeit: '10:30', lebensmittel: 'Penne roh', gramm: 80 },
    ],
    di: [{ mahlzeit: 'snack', uhrzeit: '15:30', lebensmittel: 'Dr. Oetker Protein-Milchreis', gramm: 400 }],
  },
});
// In der App schon vorhanden (z. B. aus Open Food Facts gespeichert)
const appFoods = [{ id: 'off1', name: 'Dr. Oetker Protein-Milchreis', kcal: 90, protein: 8, carbs: 11, fat: 1.5, unit: 'g', source: 'off' }];
let n = 0;
const uid = () => 'id' + ++n;

test('parsePlan: gültige Datei, Namen ohne Groß-/Kleinschreibung, unbekannte Felder ignoriert', () => {
  const r = parsePlan(JSON.stringify(datei()), { foods: appFoods });
  assert.equal(r.ok, true, JSON.stringify(r.fehler));
  assert.equal(r.plan.lebensmittel.length, 3);
  assert.equal('farbe' in r.plan.lebensmittel[2], false);
  assert.deepEqual(r.plan.wochenplan.mo.map((e) => e.meal), ['breakfast', 'lunch']); // nach Uhrzeit sortiert, 10:30 = Frühstück
  assert.equal(r.plan.ziele.fett, 80);
});

test('parsePlan: verständliche Fehler', () => {
  const fehler = (mut, bestand = { foods: appFoods }) => {
    const d = datei();
    mut(d);
    const r = parsePlan(JSON.stringify(d), bestand);
    assert.equal(r.ok, false);
    return r.fehler.join('\n');
  };
  assert.match(fehler((d) => { delete d.lebensmittel[0].kcal100; }), /Lebensmittel „Hähnchenbrust roh“: kcal100 fehlt/);
  assert.match(fehler((d) => { d.lebensmittel[0].protein100 = 'viel'; }), /protein100 muss eine Zahl sein/);
  assert.match(fehler((d) => { d.lebensmittel[0].kcal100 = 1200; }), /kcal100 muss zwischen 0 und 900 liegen \(ist 1200\)/);
  assert.match(fehler((d) => { d.ziele.kcal = 9000; }), /Ziel Kalorien muss zwischen 1500 und 5000/);
  assert.match(fehler((d) => { d.wochenplan.mo[0].rezept = 'Nudelauflauf'; }), /Wochenplan Mo: Rezept „Nudelauflauf“ fehlt/);
  assert.match(fehler(() => {}, { foods: [] }), /Wochenplan Di: Lebensmittel „Dr\. Oetker Protein-Milchreis“ fehlt/);
  assert.match(fehler((d) => { d.wochenplan.xy = []; }), /„xy“ ist kein Wochentag/);
  assert.match(fehler((d) => { d.wochenplan.mo[0].mahlzeit = 'brunch'; }), /Mahlzeit „brunch“ unbekannt/);
  assert.match(fehler((d) => { d.wochenplan.di[0].gramm = 5000; }), /gramm muss zwischen 0 und 3000/);
  assert.match(fehler((d) => { d.rezepte[0].portionen = 0; }), /portionen muss zwischen 0.1 und 20/);
  assert.match(fehler((d) => { d.version = 2; }), /Version 2 wird nicht unterstützt/);
  assert.match(parsePlan('{kaputt').fehler[0], /kein lesbares JSON/);
  assert.match(parsePlan('x'.repeat(1024 * 1024 + 1)).fehler[0], /zu groß/);
  // zu lange Namen werden gekürzt, nicht abgelehnt
  const d = datei(); d.lebensmittel.push({ name: 'A'.repeat(120), kcal100: 1, protein100: 0, kh100: 0, fett100: 0 });
  const r = parsePlan(d, { foods: appFoods });
  assert.equal(r.ok, true);
  assert.equal(r.plan.lebensmittel[3].name.length, 80);
  assert.match(r.warnungen.join(), /gekürzt/);
});

test('berechneRezept: Makros pro Portion', () => {
  const r = parsePlan(datei(), { foods: appFoods }).plan;
  const m = berechneRezept(r.rezepte[0], r.lebensmittel);
  // 175 g Hähnchen (192,5 kcal, 40,25 g P) + 100 g Penne (355 kcal, 12,5 g P)
  assert.equal(m.kcal, 548);
  assert.equal(m.protein, 52.8);
  assert.deepEqual(m.fehlend, []);
  assert.equal(berechneRezept({ ...r.rezepte[0], portionen: 2 }, r.lebensmittel).kcal, 274);
});

test('planAnwenden: neu, dann zweimal importieren = keine Duplikate; Datenbank-Lebensmittel bleiben', () => {
  const plan = parsePlan(datei(), { foods: appFoods }).plan;
  const bestand = { foods: [...appFoods, { id: 'own', name: 'hähnchenbrust ROH', kcal: 120, protein: 22, carbs: 0, fat: 2, unit: 'g', source: 'custom' }], recipes: [], goals: { kcal: 2650, protein: 190, fat: 80, corridor: 150 }, wochenplan: null };
  const a = planAnwenden(plan, bestand, { uid, now: 1 });
  const s = zusammenfassung(a.aenderungen);
  assert.deepEqual(s.lebensmittel, { neu: 2, aktualisiert: 1, unveraendert: 0 }); // Hähnchen: eigenes Lebensmittel aktualisiert
  assert.equal(a.schreiben.foods.find((f) => f.id === 'own').kcal, 110);
  assert.equal(s.rezepte.neu, 1);
  assert.equal(s.eintraege, 3);
  assert.deepEqual(a.aenderungen.ziele.neu, { kcal: 3000, protein: 190, fat: 80, corridor: 150 }); // Korridor bleibt
  assert.equal(a.schreiben.wochenplan.days.di[0].id, 'off1');
  assert.equal(a.schreiben.wochenplan.days.mo[1].type, 'recipe');

  // Zustand nach dem Schreiben simulieren und nochmal importieren
  const merge = (list, put) => [...new Map([...list, ...put].map((x) => [x.id, x])).values()];
  const nach = { foods: merge(bestand.foods, a.schreiben.foods), recipes: merge(bestand.recipes, a.schreiben.recipes), goals: a.schreiben.goals, wochenplan: a.schreiben.wochenplan };
  const b = planAnwenden(plan, nach, { uid, now: 2 });
  assert.equal(b.schreiben.foods.length, 0);
  assert.equal(b.schreiben.recipes.length, 0);
  assert.equal(b.schreiben.goals, null);
  assert.deepEqual(zusammenfassung(b.aenderungen).rezepte, { neu: 0, aktualisiert: 0, unveraendert: 1 });

  // Werte aus Open Food Facts werden nicht überschrieben
  const d = datei(); d.lebensmittel.push({ name: 'Dr. Oetker Protein-Milchreis', kcal100: 999 % 900, protein100: 1, kh100: 1, fett100: 1 });
  const c = planAnwenden(parsePlan(d, { foods: appFoods }).plan, { foods: appFoods, recipes: [], goals: {} }, { uid });
  assert.equal(c.schreiben.foods.some((f) => f.id === 'off1'), false);
  assert.match(c.aenderungen.lebensmittel.find((l) => l.name.startsWith('Dr.')).hinweis, /Datenbank/);
});

test('Import fasst das Ernährungsprotokoll nicht an', () => {
  const log = [{ id: 'l1', day: '2026-11-30', meal: 'lunch', name: 'Alt', ref: { type: 'food', id: 'off1' }, amount: 100, unit: 'g', kcal: 90, protein: 8, carbs: 11, fat: 1.5 }];
  const vorher = structuredClone(log);
  const a = planAnwenden(parsePlan(datei(), { foods: appFoods }).plan, { foods: appFoods, recipes: [], goals: {}, foodlog: log }, { uid });
  assert.deepEqual(Object.keys(a.schreiben).sort(), ['foods', 'goals', 'recipes', 'wochenplan']); // kein foodlog
  assert.deepEqual(log, vorher);
});

test('Rückgängig stellt den Vorzustand her', () => {
  const ownFood = { id: 'own', name: 'Hähnchenbrust roh', kcal: 120, protein: 22, carbs: 0, fat: 2, unit: 'g', source: 'custom' };
  const prevPlan = { version: 1, importedAt: 0, days: { mo: [] } };
  const bestand = { foods: [...appFoods, ownFood], recipes: [], goals: { kcal: 2650, protein: 190, fat: 80 }, wochenplan: prevPlan };
  const a = planAnwenden(parsePlan(datei(), { foods: appFoods }).plan, bestand, { uid });
  const after = { recipes: a.schreiben.recipes };
  const u = rueckgaengigAnwenden(a.rueckgaengig, after);
  assert.deepEqual(u.putFoods, [ownFood]);                     // alter Stand des geänderten Lebensmittels
  assert.equal(u.deleteFoods.length, 2);                        // die zwei neu angelegten
  assert.deepEqual(u.deleteRecipes, a.rueckgaengig.createdRecipes);
  assert.deepEqual(u.goals, { kcal: 2650, protein: 190, fat: 80 });
  assert.deepEqual(u.wochenplan, { restore: prevPlan });
  // ein neu angelegtes Lebensmittel, das inzwischen ein eigenes Rezept nutzt, bleibt
  const used = a.rueckgaengig.createdFoods[0];
  const u2 = rueckgaengigAnwenden(a.rueckgaengig, { recipes: [...a.schreiben.recipes, { id: 'mine', items: [{ foodId: used, grams: 50 }] }] });
  assert.equal(u2.deleteFoods.includes(used), false);
});

test('planFuerTag: Makros und abgehakt', () => {
  const plan = parsePlan(datei(), { foods: appFoods }).plan;
  const a = planAnwenden(plan, { foods: appFoods, recipes: [], goals: {} }, { uid });
  const foods = [...appFoods, ...a.schreiben.foods];
  const monday = new Date(2026, 10, 30, 12).getTime();
  assert.equal(weekdayKey(monday), 'mo');
  const recipe = a.schreiben.recipes[0];
  const log = [{ ref: { type: 'recipe', id: recipe.id }, meal: 'lunch' }];
  const list = planFuerTag(a.schreiben.wochenplan, monday, { foods, recipes: a.schreiben.recipes, log });
  assert.deepEqual(list.map((e) => [e.time, e.name, e.logged]), [['10:30', 'Penne roh', false], ['13:30', 'Penne mit Hähnchen', true]]);
  assert.equal(list[1].macros.kcal, 548);
  assert.equal(list[0].macros.kcal, 284); // 80 g Penne
  assert.deepEqual(list[1].zutaten, [{ name: 'Hähnchenbrust roh', gramm: 175 }, { name: 'Penne roh', gramm: 100 }]);
  assert.equal(list[0].zutaten, null);
  // 1,5 geplante Portionen eines 2-Portionen-Rezepts -> 75 % der Mengen
  const big = { ...a.schreiben.recipes[0], portions: 2 };
  const p2 = { days: { mo: [{ meal: 'lunch', type: 'recipe', id: big.id, name: big.name, amount: 1.5, unit: 'portion' }] } };
  assert.deepEqual(planFuerTag(p2, monday, { foods, recipes: [big] })[0].zutaten.map((z) => z.gramm), [131, 75]);
});
