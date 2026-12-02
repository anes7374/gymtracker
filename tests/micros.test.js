// Tests: Mikronährstoffe – Zuordnung, Summen, Abdeckung, Bewertung, Coach-Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildIndex } from '../app/js/lib/food-search.js';
import {
  NUTRIENT, microTable, produceKind, codeOf, canAutoMatch, autoMatch, entryParts, sumMicros,
  rate, microReport, bestSources, coachMicros,
} from '../app/js/lib/micros.js';
import { parseBackup, createBackup, serializeBackup } from '../app/js/lib/backup.js';

const base = buildIndex(JSON.parse(readFileSync(new URL('../app/data/bls.json', import.meta.url), 'utf8')).items);
const realTable = microTable(JSON.parse(readFileSync(new URL('../app/data/bls-micro.json', import.meta.url), 'utf8')));

// Kleine, gut nachrechenbare Tabelle
const table = microTable({
  fields: ['fiber', 'vitC', 'iron', 'salt'],
  items: { G1: [3, 50, 1, 0.1], F1: [2, 10, 0.2, 0], C1: [10, 0, 4, 0.02] },
});
const spinat = { id: 's', name: 'Spinat roh', kcal: 23, blsCode: 'G1' };
const apfel = { id: 'a', name: 'Apfel roh', kcal: 58, blsCode: 'F1', portion: { name: '1 Apfel', grams: 150 } };
const hafer = { id: 'h', name: 'Haferflocken', kcal: 370, source: 'plan', microRef: { code: 'C1', name: 'Hafer Flocken', auto: true } };
const whey = { id: 'w', name: 'ESN Whey', kcal: 386, source: 'off', barcode: '42' };
const foods = new Map([spinat, apfel, hafer, whey].map((f) => [f.id, f]));
const recipe = { id: 'r', name: 'Porridge', portions: 2, items: [{ foodId: 'h', grams: 100 }, { foodId: 'a', grams: 300 }] };
const ctx = { table, foods, recipes: new Map([[recipe.id, recipe]]) };

test('Tabelle, Code und Gemüse/Obst-Erkennung', () => {
  assert.deepEqual(table.get('G1'), { fiber: 3, vitC: 50, iron: 1, salt: 0.1 });
  assert.equal(codeOf(spinat), 'G1');
  assert.equal(codeOf(hafer), 'C1');
  assert.equal(codeOf(whey), null);
  assert.equal(produceKind('G543100', 'Gemüsepaprika rot, roh'), 'veg');
  assert.equal(produceKind('F110100', 'Apfel roh'), 'fruit');
  assert.equal(produceKind('F600100', 'Orangensaft'), null);           // Saft zählt nicht
  assert.equal(produceKind('F110200', 'Apfel getrocknet'), null);
  assert.equal(produceKind('R161200', 'Tomaten passiert/Tomatenpüree'), 'veg');
  assert.equal(produceKind('C131000', 'Hafer Flocken'), null);
});

test('Echte BLS-Werte: Spinat hat viel Folat und Vitamin A', () => {
  const s = realTable.get('G211100');
  assert.ok(s.folate > 100 && s.vitA > 300 && s.magnesium > 50);
});

test('autoMatch: Plan-Lebensmittel finden ihren BLS-Eintrag, lieber keiner als ein falscher', () => {
  const m = (name, kcal) => autoMatch({ name, kcal, source: 'plan' }, base);
  assert.equal(m('Haferflocken', 370).name, 'Hafer Flocken');
  assert.equal(m('Banane', 90).name, 'Banane roh');
  assert.equal(m('Ei ohne Schale', 140).name, 'Hühnerei roh');
  assert.equal(m('Mandeln', 580).name, 'Mandel süß');                 // nicht „gebrannt, dragiert“
  assert.equal(m('Penne roh', 355).name, 'Teigwaren eifrei, roh');
  assert.equal(m('Cottage Cheese', 95).name.startsWith('Körniger Frischkäse'), true);
  assert.equal(m('Rinderhack normal roh', 230).name, 'Rind Hackfleisch, roh');
  assert.match(m('Paprika roh', 30).name, /^Gemüsepaprika/);
  assert.equal(m('Whey Protein', 380), null);                          // gibt es im BLS nicht
  // Markenprodukte und eigene Lebensmittel werden nicht automatisch zugeordnet
  assert.equal(canAutoMatch(whey), false);
  assert.equal(canAutoMatch({ name: 'Mein Müsli', source: 'custom' }), false);
  assert.equal(canAutoMatch({ name: 'Banane', source: 'plan' }), true);
  assert.equal(canAutoMatch({ name: 'Banane', source: 'plan', microRef: { none: true } }), false);
});

test('entryParts: Lebensmittel, Portion, Rezept (Momentaufnahme und abgeleitet), Schnelleintrag', () => {
  assert.deepEqual(entryParts({ ref: { type: 'food', id: 's' }, amount: 200, unit: 'g', kcal: 46 }, ctx), [{ food: spinat, grams: 200, kcal: 46 }]);
  assert.equal(entryParts({ ref: { type: 'food', id: 'a' }, amount: 2, unit: 'portion', kcal: 174 }, ctx)[0].grams, 300);
  // abgeleitet: 1 von 2 Portionen = halbe Mengen
  const derived = entryParts({ ref: { type: 'recipe', id: 'r' }, amount: 1, unit: 'portion', kcal: 272 }, ctx);
  assert.deepEqual(derived.map((p) => [p.food.id, p.grams, Math.round(p.kcal)]), [['h', 50, 185], ['a', 150, 87]]);
  // Momentaufnahme hat Vorrang
  const snap = entryParts({ ref: { type: 'recipe', id: 'r' }, amount: 1, unit: 'portion', kcal: 0, ingredients: [{ foodId: 'h', grams: 80, kcal100: 370 }] }, ctx);
  assert.deepEqual(snap.map((p) => [p.food.id, p.grams]), [['h', 80]]);
  assert.deepEqual(entryParts({ ref: { type: 'quick' }, kcal: 500, name: 'Zeljanik' }, ctx), [{ food: null, grams: 0, kcal: 500 }]);
});

test('sumMicros: Summen, Gemüse/Obst in Gramm, Abdeckung, was fehlt', () => {
  const r = sumMicros([
    { ref: { type: 'food', id: 's' }, amount: 200, unit: 'g', kcal: 46 },
    { ref: { type: 'food', id: 'a' }, amount: 1, unit: 'portion', kcal: 87 },
    { ref: { type: 'food', id: 'w' }, amount: 30, unit: 'g', kcal: 116, name: 'ESN Whey' },
    { ref: { type: 'quick' }, kcal: 251, name: 'Zeljanik' },
  ], { ...ctx, table: new Map([['G1', { ...table.get('G1') }], ['F1', table.get('F1')]]) });
  assert.equal(r.totals.fiber, 3 * 2 + 2 * 1.5);
  assert.equal(r.totals.vitC, 50 * 2 + 10 * 1.5);
  assert.equal(r.totals.veg, 200);
  assert.equal(r.totals.fruit, 150);
  assert.equal(r.kcal, 500);
  assert.equal(r.kcalKnown, 133);
  assert.equal(Math.round(r.coverage * 100), 27);
  assert.deepEqual(r.missing.map((m) => m.name), ['Zeljanik', 'ESN Whey']);
});

test('rate: mindestens vs. höchstens', () => {
  assert.equal(rate(NUTRIENT.fiber, 30), 'ok');
  assert.equal(rate(NUTRIENT.fiber, 22), 'low');
  assert.equal(rate(NUTRIENT.fiber, 15), 'gap');
  assert.equal(rate(NUTRIENT.salt, 5), 'ok');
  assert.equal(rate(NUTRIENT.salt, 7), 'over');
});

test('microReport: Schnitt nur über Tage mit Einträgen, Vitamin D ist keine Lücke', () => {
  const log = [
    { day: '2026-12-01', ref: { type: 'food', id: 's' }, amount: 100, unit: 'g', kcal: 23 },
    { day: '2026-12-02', ref: { type: 'food', id: 's' }, amount: 300, unit: 'g', kcal: 69 },
    { day: '2026-11-20', ref: { type: 'food', id: 's' }, amount: 999, unit: 'g', kcal: 230 }, // zu alt
  ];
  const r = microReport(log, ctx, { day: '2026-12-02' });
  assert.equal(r.avg.days, 2);
  assert.equal(r.avg.rows.find((x) => x.key === 'veg').value, 200);
  assert.equal(r.day.rows.find((x) => x.key === 'veg').value, 300);
  assert.equal(r.day.logged, true);
  assert.ok(r.gaps.includes('veg'));                                     // 200 von 400 g
  assert.ok(!r.gaps.includes('vitD'));
  assert.equal(microReport(log, ctx, { day: '2026-12-10' }).avg.days, 0);
});

test('bestSources: eigene Lebensmittel je Portion, nur was spürbar hilft', () => {
  const best = bestSources('vitC', [spinat, apfel, hafer, whey], table);
  assert.deepEqual(best.map((b) => [b.food.id, b.value]), [['s', 50], ['a', 15]]);
  assert.deepEqual(bestSources('fruit', [spinat, apfel], table).map((b) => b.food.id), ['a']);
});

test('coachMicros: kompakt mit Prozent, Abdeckung und Lücken', () => {
  const log = [{ day: '2026-12-02', ref: { type: 'food', id: 's' }, amount: 100, unit: 'g', kcal: 23 }, { day: '2026-12-02', ref: { type: 'quick' }, kcal: 77, name: 'Pizza' }];
  const c = coachMicros(microReport(log, ctx, { day: '2026-12-02' }));
  assert.equal(c.abdeckung_7_tage_prozent, 23);
  assert.equal(c.schnitt_7_tage.Gemüse, '25 % (100 g von 400 g)');
  assert.equal(c.schnitt_7_tage.Salz, '2 % (0.1 g von max. 6 g)');
  assert.ok(c.luecken_7_tage.includes('Gemüse'));
  assert.deepEqual(c.ohne_daten, ['Pizza']);
  assert.equal(coachMicros(microReport([], ctx, { day: '2026-12-02' })), null);
});

test('Backup behält BLS-Code und Nährstoff-Zuordnung', () => {
  const data = { foods: [{ id: 'x', name: 'Haferflocken', kcal: 370, protein: 13, carbs: 59, fat: 7, unit: 'g', source: 'plan', microRef: { code: 'C1', name: 'Hafer Flocken', auto: true } },
    { id: 'bls-G1', name: 'Spinat', kcal: 23, protein: 3, carbs: 1, fat: 0, unit: 'g', source: 'bls', blsCode: 'G1' },
    { id: 'y', name: 'Whey', kcal: 380, protein: 80, carbs: 5, fat: 5, unit: 'g', source: 'off', microRef: { none: true } }] };
  const back = parseBackup(serializeBackup(createBackup(data)));
  assert.deepEqual(back.foods.find((f) => f.id === 'x').microRef, { code: 'C1', name: 'Hafer Flocken', auto: true });
  assert.equal(back.foods.find((f) => f.id === 'bls-G1').blsCode, 'G1');
  assert.deepEqual(back.foods.find((f) => f.id === 'y').microRef, { none: true });
});
