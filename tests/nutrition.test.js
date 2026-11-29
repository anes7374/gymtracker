// Tests: Nährwerte, Rezepte, Tagesbilanz, Zuletzt gegessen, Verlauf,
// Erhaltungsbedarf, Open-Food-Facts-Übernahme.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  macrosFor, sumMacros, recipeTotals, makeEntry, rescaleEntry, carbsGoal, daySummary,
  recentItems, dailyTotals, averageLogged, estimateMaintenance, foodFromOFF, looksLikeBarcode,
} from '../app/js/lib/nutrition.js';

const DAY = 86400000;
const now = new Date(2026, 10, 29, 20).getTime();
const oats = { id: 'oats', name: 'Haferflocken', kcal: 372, protein: 13.5, carbs: 58.7, fat: 7, unit: 'g', portion: { name: '1 Portion', grams: 50 } };
const milk = { id: 'milk', name: 'Milch 1,5 %', kcal: 47, protein: 3.4, carbs: 4.8, fat: 1.5, unit: 'ml' };

test('macrosFor / sumMacros', () => {
  assert.deepEqual(macrosFor(oats, 80), { kcal: 298, protein: 10.8, carbs: 47, fat: 5.6 });
  assert.deepEqual(sumMacros([macrosFor(oats, 80), macrosFor(milk, 250)]), { kcal: 416, protein: 19.3, carbs: 59, fat: 9.4 });
});

test('recipeTotals: gesamt, je Portion, je 100 g (gekocht)', () => {
  const foods = new Map([[oats.id, oats], [milk.id, milk]]);
  const r = recipeTotals({ portions: 2, items: [{ foodId: 'oats', grams: 160 }, { foodId: 'milk', grams: 500 }, { foodId: 'gone', grams: 10 }] }, foods);
  assert.equal(r.total.kcal, 830);
  assert.equal(r.perPortion.kcal, 415);
  assert.equal(r.missing, 1);
  assert.equal(r.grams, 660);
  const cooked = recipeTotals({ portions: 2, cookedGrams: 830, items: [{ foodId: 'oats', grams: 160 }, { foodId: 'milk', grams: 500 }] }, foods);
  assert.equal(cooked.per100.kcal, 100);
});

test('makeEntry: Gramm, Portion, Rezept – mit Schnappschuss', () => {
  const g = makeEntry({ item: oats, type: 'food', amount: 80, unit: 'g', meal: 'breakfast', day: '2026-11-29', id: 'e1' });
  assert.equal(g.kcal, 298);
  assert.deepEqual(g.ref, { type: 'food', id: 'oats' });
  const p = makeEntry({ item: oats, type: 'food', amount: 2, unit: 'portion', meal: 'breakfast', day: '2026-11-29', id: 'e2' });
  assert.equal(p.kcal, 372); // 2 × 50 g
  const totals = { perPortion: { kcal: 415, protein: 30, carbs: 50, fat: 10 }, per100: { kcal: 100, protein: 7, carbs: 12, fat: 2 } };
  const rp = makeEntry({ item: { id: 'r1', name: 'Porridge' }, type: 'recipe', totals, amount: 1.5, unit: 'portion', meal: 'breakfast', day: 'd', id: 'e3' });
  assert.equal(rp.kcal, 623);
  assert.equal(rp.protein, 45);
  const rg = makeEntry({ item: { id: 'r1', name: 'Porridge' }, type: 'recipe', totals, amount: 350, unit: 'g', meal: 'breakfast', day: 'd', id: 'e4' });
  assert.equal(rg.kcal, 350);
  assert.equal(rescaleEntry(g, 40).kcal, 149);
});

test('daySummary: Ziel, Kohlenhydrate aus dem Rest, je Mahlzeit', () => {
  assert.equal(carbsGoal({ kcal: 2650, protein: 190, fat: 80 }), 293);
  const e = [
    { meal: 'breakfast', kcal: 500, protein: 30, carbs: 60, fat: 15 },
    { meal: 'dinner', kcal: 900, protein: 60, carbs: 80, fat: 30 },
  ];
  const s = daySummary(e, { kcal: 2650, protein: 190, fat: 80 });
  assert.equal(s.total.kcal, 1400);
  assert.equal(s.left.kcal, 1250);
  assert.equal(s.left.protein, 100);
  assert.equal(s.byMeal.lunch.kcal, 0);
  assert.equal(s.target.carbs, 293);
});

test('recentItems: neueste zuerst, ohne Doppelte, Mahlzeit bevorzugt', () => {
  const log = [
    { at: 1, meal: 'breakfast', name: 'Hafer', ref: { type: 'food', id: 'oats' }, amount: 80, unit: 'g' },
    { at: 2, meal: 'dinner', name: 'Reis', ref: { type: 'food', id: 'rice' }, amount: 125, unit: 'g' },
    { at: 3, meal: 'breakfast', name: 'Hafer', ref: { type: 'food', id: 'oats' }, amount: 90, unit: 'g' },
    { at: 4, meal: 'snack', name: 'Shake', ref: { type: 'recipe', id: 'shake' }, amount: 1, unit: 'portion' },
  ];
  const r = recentItems(log);
  assert.deepEqual(r.map((x) => x.ref.id), ['shake', 'oats', 'rice']);
  assert.equal(r[1].amount, 90);
  assert.deepEqual(recentItems(log, { meal: 'dinner' }).map((x) => x.ref.id), ['rice', 'shake', 'oats']);
});

test('dailyTotals + averageLogged', () => {
  const day = (offset) => new Date(now - offset * DAY);
  const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const log = [
    { day: key(day(0)), kcal: 2000, protein: 150, carbs: 200, fat: 60 },
    { day: key(day(0)), kcal: 600, protein: 40, carbs: 50, fat: 20 },
    { day: key(day(2)), kcal: 2400, protein: 170, carbs: 250, fat: 70 },
  ];
  const d = dailyTotals(log, now - 2 * DAY, now);
  assert.deepEqual(d.map((x) => x.kcal), [2400, 0, 2600]);
  const a = averageLogged(d);
  assert.equal(a.days, 2);
  assert.equal(a.kcal, 2500);
});

test('estimateMaintenance: Essen minus Energie der Gewichtszunahme', () => {
  const log = [];
  const ms = [];
  for (let i = 0; i < 21; i++) {
    const t = now - (20 - i) * DAY;
    const d = new Date(t);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    log.push({ day: key, kcal: 3000, protein: 0, carbs: 0, fat: 0 });
    ms.push({ id: 'm' + i, date: t - 12 * 3600000, bodyweight: 80 + i * (0.5 / 7) }); // +0,5 kg/Woche
  }
  const e = estimateMaintenance(log, ms, { now });
  assert.ok(Math.abs(e.kgPerWeek - 0.5) < 1e-6);
  assert.equal(e.tdee, Math.round((3000 - (0.5 / 7) * 7700) / 10) * 10); // ≈ 2450
  assert.equal(e.confidence, 'gut');
  assert.equal(estimateMaintenance(log.slice(0, 10), ms, { now }), null);
});

test('foodFromOFF: Werte je 100 g, kJ-Umrechnung, Portion, Plausibilität', () => {
  const f = foodFromOFF({
    code: '4008400401621', product_name_de: 'Skyr Natur', brands: 'Milbona, Lidl', quantity: '500 g',
    serving_size: '150 g', serving_quantity: 150,
    nutriments: { 'energy-kcal_100g': 63, proteins_100g: 11, carbohydrates_100g: 4, fat_100g: 0.2 },
  });
  assert.equal(f.name, 'Skyr Natur');
  assert.equal(f.brand, 'Milbona');
  assert.equal(f.kcal, 63);
  assert.deepEqual(f.portion, { name: 'Portion', grams: 150 });
  assert.equal(foodFromOFF({ product_name: 'Riegel', serving_size: '1 Riegel (35 g)', serving_quantity: 35, nutriments: { 'energy-kcal_100g': 400 } }).portion.name, '1 Riegel (35 g)');
  assert.equal(f.unit, 'g');
  assert.equal(f.suspicious, false);
  const kj = foodFromOFF({ product_name: 'Saft', quantity: '1 l', nutriments: { 'energy-kj_100g': 188, carbohydrates_100g: 10.5 } });
  assert.equal(kj.kcal, 45);
  assert.equal(kj.unit, 'ml');
  assert.equal(foodFromOFF({ product_name: 'Ohne Werte', nutriments: {} }), null);
  assert.equal(foodFromOFF({ product_name: 'Falsch', nutriments: { 'energy-kcal_100g': 50, fat_100g: 30 } }).suspicious, true);
  assert.ok(looksLikeBarcode('4008400401621'));
  assert.ok(!looksLikeBarcode('Skyr'));
});

test('dailyReportText: Gewicht, Essen, Training, Woche', async () => {
  const { dailyReportText } = await import('../app/js/lib/daily-report.js');
  const { daySummary } = await import('../app/js/lib/nutrition.js');
  const entries = [
    { meal: 'breakfast', name: 'Haferflocken', amount: 80, unit: 'g', kcal: 298, protein: 10.8, carbs: 47, fat: 5.6 },
    { meal: 'dinner', name: 'Chili', amount: 1.5, unit: 'portion', kcal: 900, protein: 70, carbs: 80, fat: 25 },
  ];
  const text = dailyReportText({
    day: now, summary: daySummary(entries), entries,
    weight: { today: 82.4, avg7: 82.1 },
    advice: { status: 'ok', week: { avg: 82.1 }, change: 0.32, kcal: 0 },
    workouts: [{ name: 'Push', startedAt: now - 3600000, endedAt: now, notes: '', exercises: [{ exerciseId: 'b', notes: '', sets: [{ weight: 90, reps: 8, done: true }, { weight: 40, reps: 10, type: 'warmup' }] }] }],
    nameOf: () => 'Bankdrücken', prCount: () => 1,
    week: { trainings: 3, loggedDays: 5, kcal: 2580, protein: 184 },
  });
  assert.match(text, /Gewicht: 82,4 kg · Ø 7 Tage 82,1 kg/);
  assert.match(text, /\+0,32 kg\/Woche\) → passt/);
  assert.match(text, /Essen: 1\.198 \/ 2\.650 kcal \(−1\.452\)/);
  assert.match(text, /Abendessen \(900 kcal\): Chili 1,5 Port\./);
  assert.match(text, /Training: Push · 1 h 00 min · 1 Satz · 1 Rekord/);
  assert.match(text, /Bankdrücken: 90 × 8$/m); // Aufwärmsatz zählt nicht
  assert.match(text, /Diese Woche: 3 Trainings · Ø 2\.580 kcal/);
});
