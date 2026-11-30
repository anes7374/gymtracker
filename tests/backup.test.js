import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBackup, serializeBackup, parseBackup, planBackupImport, backupFileName } from '../app/js/lib/backup.js';

const data = {
  exercises: [
    { id: 'b-kniebeuge', name: 'Kniebeuge (Langhantel)', category: 'Beine', bodyweight: false, custom: false },
    { id: 'c1', name: 'Meine Übung', category: 'Brust', bodyweight: false, custom: true, createdAt: 1700000000000 },
  ],
  templates: [
    { id: 't1', name: 'Push', order: 0, exercises: [{ exerciseId: 'c1', sets: 3 }], createdAt: 1, updatedAt: 2 },
  ],
  workouts: [
    {
      id: 'w1', name: 'Push', templateId: 't1', startedAt: 1700000000000, endedAt: 1700003600000, notes: 'gut',
      exercises: [
        { exerciseId: 'c1', notes: '', sets: [{ weight: 40, reps: 10, type: 'warmup' }, { weight: 82.5, reps: 8 }] },
        { exerciseId: 'b-kniebeuge', notes: 'tief', sets: [{ weight: null, reps: 12 }] },
      ],
    },
    {
      id: 'w2', name: 'Import', templateId: null, startedAt: 1600000000000, endedAt: null, notes: '', source: 'strong',
      exercises: [{ exerciseId: 'c1', notes: '', sets: [{ weight: null, reps: null, distance: 2500, seconds: 900 }] }],
    },
  ],
  settings: { restSeconds: 150, theme: 'light' },
};

test('Export und Import ergeben dieselben Daten (Roundtrip)', () => {
  const text = serializeBackup(createBackup(data, Date.UTC(2026, 9, 1)));
  const parsed = parseBackup(text);
  assert.deepEqual(parsed.exercises, data.exercises);
  assert.deepEqual(parsed.templates, data.templates);
  assert.deepEqual(parsed.workouts, data.workouts);
  assert.deepEqual(parsed.settings, data.settings);
  assert.equal(parsed.invalid, 0);
  assert.equal(parsed.exportedAt, Date.UTC(2026, 9, 1));
});

test('parseBackup lehnt fremde Dateien ab', () => {
  assert.throws(() => parseBackup('kein json'), /kein gültiges JSON/);
  assert.throws(() => parseBackup('{"foo":1}'), /kein GymTracker-Backup/);
  assert.throws(() => parseBackup(JSON.stringify({ format: 'gymtracker-backup', version: 99, data: {} })), /neueren App-Version/);
});

test('parseBackup überspringt ungültige Einträge und bereinigt Werte', () => {
  const b = createBackup({
    exercises: [{ id: 'x', name: '' }, { id: 'c2', name: ' Curl ', category: 'Bizeps' }],
    templates: [{ name: 'ohne id' }],
    workouts: [
      { id: 'w', startedAt: '1700000000000', exercises: [{ exerciseId: 'c2', sets: [{ weight: '80,5', reps: '8' }, null] }] },
      { id: 'kaputt' },
    ],
  });
  const p = parseBackup(JSON.stringify(b));
  assert.equal(p.invalid, 3);
  assert.equal(p.exercises[0].name, 'Curl');
  assert.equal(p.exercises[0].custom, true);
  assert.equal(p.workouts[0].startedAt, 1700000000000);
  assert.deepEqual(p.workouts[0].exercises[0].sets, [{ weight: 80.5, reps: 8 }]);
  assert.equal(p.workouts[0].name, 'Training');
});

test('planBackupImport: Zusammenführen vs. Ersetzen', () => {
  const builtin = new Set(['b-kniebeuge']);
  const current = {
    exercises: [{ id: 'c0', name: 'Alt', custom: true }],
    templates: [{ id: 't0', name: 'Alt' }],
    workouts: [{ id: 'w0', startedAt: 1 }, { id: 'w1', name: 'alt', startedAt: 2 }],
    settings: { restSeconds: 90, theme: 'dark' },
  };
  const incoming = parseBackup(serializeBackup(createBackup(data)));

  const merged = planBackupImport(current, incoming, 'merge', builtin);
  assert.deepEqual(merged.exercises.map((e) => e.id).sort(), ['c0', 'c1']); // eingebaute Übung nicht übernommen
  assert.deepEqual(merged.workouts.map((w) => w.id).sort(), ['w0', 'w1', 'w2']);
  assert.equal(merged.workouts.find((w) => w.id === 'w1').name, 'Push'); // Backup gewinnt bei gleicher ID
  assert.equal(merged.settings.restSeconds, 90);

  const replaced = planBackupImport(current, incoming, 'replace', builtin);
  assert.deepEqual(replaced.exercises.map((e) => e.id), ['c1']);
  assert.deepEqual(replaced.templates.map((t) => t.id), ['t1']);
  assert.deepEqual(replaced.workouts.map((w) => w.id), ['w1', 'w2']);
  assert.equal(replaced.settings.restSeconds, 150);
});

test('backupFileName', () => {
  assert.equal(backupFileName(new Date(2026, 9, 1).getTime()), 'gymtracker-backup-2026-10-01.json');
});

test('Backup enthält Körpermaße und Supersätze', () => {
  const data = {
    exercises: [], templates: [{ id: 't', name: 'Pull', order: 0, exercises: [{ exerciseId: 'a', sets: 3, group: 'g1' }, { exerciseId: 'b', sets: 3, group: 'g1' }] }],
    workouts: [{ id: 'w', name: 'Pull', templateId: 't', startedAt: 1, endedAt: null, notes: '', exercises: [{ exerciseId: 'a', notes: '', group: 'g1', sets: [{ weight: -20, reps: 8, bw: 82, rpe: 8.5 }] }] }],
    settings: {}, measurements: [{ id: 'm1', date: 5, bodyweight: 82.5, waist: 85 }, { id: 'kaputt', date: 6 }],
  };
  const p = parseBackup(serializeBackup(createBackup(data)));
  assert.deepEqual(p.measurements, [{ id: 'm1', date: 5, bodyweight: 82.5, waist: 85 }]);
  assert.equal(p.invalid, 1);
  assert.deepEqual(p.templates[0].exercises.map((e) => e.group), ['g1', 'g1']);
  assert.deepEqual(p.workouts[0].exercises[0], data.workouts[0].exercises[0]);
});

test('Backup: Ernährung (Lebensmittel, Rezepte, Tagebuch) – Hin und zurück + Zusammenführen', () => {
  const data = {
    foods: [{ id: 'f1', name: 'Skyr', kcal: 63, protein: 11, carbs: 4, fat: 0.2, unit: 'g', source: 'off', barcode: '4008400401621', portion: { name: '1 Becher', grams: 150 }, fav: true }],
    recipes: [{ id: 'r1', name: 'Porridge', portions: 2, cookedGrams: 800, items: [{ foodId: 'f1', grams: 150 }, { foodId: '', grams: 5 }] }],
    foodlog: [
      { id: 'l1', day: '2026-11-29', at: 1, meal: 'breakfast', name: 'Skyr', ref: { type: 'food', id: 'f1' }, amount: 150, unit: 'g', kcal: 95, protein: 16.5, carbs: 6, fat: 0.3 },
      { id: 'l2', day: 'kaputt', meal: 'x' },
    ],
  };
  const parsed = parseBackup(serializeBackup(createBackup(data)));
  assert.deepEqual(parsed.foods, [{ id: 'f1', name: 'Skyr', unit: 'g', source: 'off', kcal: 63, protein: 11, carbs: 4, fat: 0.2, barcode: '4008400401621', portion: { name: '1 Becher', grams: 150 }, fav: true }]);
  assert.deepEqual(parsed.recipes[0].items, [{ foodId: 'f1', grams: 150 }]);
  assert.equal(parsed.recipes[0].cookedGrams, 800);
  assert.equal(parsed.foodlog.length, 1);
  assert.equal(parsed.invalid, 1);
  const merged = planBackupImport({ exercises: [], templates: [], workouts: [], measurements: [], foods: [{ id: 'f0', name: 'Reis' }], recipes: [], foodlog: [], settings: {} }, parsed, 'merge');
  assert.deepEqual(merged.foods.map((f) => f.id), ['f0', 'f1']);
  assert.equal(planBackupImport({ foods: [{ id: 'f0' }], settings: {} }, parsed, 'replace').foods.length, 1);
});

test('Backup: Tagesnotizen, gespeicherte Mahlzeiten, Schnell-Einträge', () => {
  const data = {
    daynotes: [{ day: '2026-12-01', text: ' Kaffee um 16 Uhr ', updatedAt: 5 }, { day: 'x', text: 'kaputt' }],
    meals: [{ id: 'm1', name: 'Mein Frühstück', entries: [
      { name: 'Hafer', ref: { type: 'food', id: 'f1' }, amount: 80, unit: 'g', kcal: 298, protein: 10.8, carbs: 47, fat: 5.6 },
      { name: 'Shake', ref: { type: 'quick', id: 'quick' }, amount: 1, unit: 'portion', kcal: 200, protein: 40, carbs: 5, fat: 2 },
    ] }, { id: 'm2', name: 'Leer', entries: [] }],
    foodlog: [{ id: 'q1', day: '2026-12-01', at: 1, meal: 'lunch', name: 'Döner', ref: { type: 'quick', id: 'quick' }, amount: 1, unit: 'portion', kcal: 700, protein: 35, carbs: 70, fat: 30 }],
  };
  const p = parseBackup(serializeBackup(createBackup(data)));
  assert.deepEqual(p.daynotes, [{ day: '2026-12-01', text: 'Kaffee um 16 Uhr', updatedAt: 5 }]);
  assert.equal(p.meals.length, 1);
  assert.deepEqual(p.meals[0].entries[1].ref, { type: 'quick', id: 'quick' });
  assert.equal(p.meals[0].entries[0].day, undefined);
  assert.equal(p.foodlog[0].ref.type, 'quick');
  assert.equal(p.invalid, 2);
});

test('Backup: Wochenplan hin und zurück, beim Zusammenführen gewinnt der neuere', () => {
  const plan = { version: 1, importedAt: 10, days: { mo: [{ meal: 'lunch', time: '13:30', type: 'recipe', id: 'r1', name: 'Penne', amount: 1, unit: 'portion' }, { meal: 'brunch', type: 'food', id: 'x', amount: 1 }] } };
  const p = parseBackup(serializeBackup(createBackup({ wochenplan: plan, recipes: [{ id: 'r1', name: 'Penne', portions: 1, items: [{ foodId: 'f1', grams: 100 }] }] })));
  assert.equal(p.wochenplan.days.mo.length, 1); // ungültige Mahlzeit fällt weg
  assert.deepEqual(p.wochenplan.days.mo[0], plan.days.mo[0]);
  assert.deepEqual(p.wochenplan.days.so, []);
  const empty = { exercises: [], templates: [], workouts: [], measurements: [], settings: {} };
  const older = { ...p.wochenplan, importedAt: 5 };
  assert.equal(planBackupImport({ ...empty, wochenplan: older }, p, 'merge').wochenplan.importedAt, 10);
  assert.equal(planBackupImport({ ...empty, wochenplan: { ...older, importedAt: 99 } }, p, 'merge').wochenplan.importedAt, 99);
  assert.equal(planBackupImport(empty, p, 'replace').wochenplan.importedAt, 10);
  assert.equal(parseBackup(serializeBackup(createBackup({}))).wochenplan, null);
});

test('Backup: Zutaten-Momentaufnahme bleibt erhalten, alte Einträge ohne bleiben gültig', () => {
  const ing = [
    { foodId: 'hack', name: 'Rinderhack', grams: 200, kcal100: 224, protein100: 20.8, carbs100: 0, fat100: 15.6 },
    { foodId: null, name: 'Gelöschtes Gewürz', grams: 2.5, kcal100: 300, protein100: 10, carbs100: 50, fat100: 5 },
    { name: '', grams: 5 },
  ];
  const foodlog = [
    { id: 'n1', day: '2026-12-01', at: 1, meal: 'dinner', name: 'Gefüllte Paprika', ref: { type: 'recipe', id: 'r1' }, amount: 1, unit: 'portion', kcal: 456, protein: 41.9, carbs: 0.6, fat: 31.3, ingredients: ing },
    { id: 'o1', day: '2026-11-01', at: 1, meal: 'lunch', name: 'Alt', ref: { type: 'recipe', id: 'r1' }, amount: 1, unit: 'portion', kcal: 500, protein: 40, carbs: 30, fat: 20 },
  ];
  const p = parseBackup(serializeBackup(createBackup({ foodlog })));
  assert.equal(p.foodlog[0].ingredients.length, 2);
  assert.deepEqual(p.foodlog[0].ingredients[1], { foodId: null, name: 'Gelöschtes Gewürz', grams: 2.5, kcal100: 300, protein100: 10, carbs100: 50, fat100: 5 });
  assert.equal('ingredients' in p.foodlog[1], false);
  // ein Backup der Version 5 (ohne Zutaten) lässt sich weiter einlesen
  const v5 = { ...createBackup({ foodlog: [foodlog[1]] }), version: 5 };
  assert.equal(parseBackup(JSON.stringify(v5)).foodlog.length, 1);
});
