// Tests: Datenpaket für den KI-Coach.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coachPayload } from '../app/js/lib/coach-data.js';
import { computeAllPRs } from '../app/js/lib/calc.js';
import { DEFAULT_BULK_RULE } from '../app/js/lib/bulk.js';

const at = (d, h = 20) => new Date(2026, 11, d, h).getTime(); // Dezember 2026
const wo = (id, d, sets, name = 'Push') => ({ id, name, templateId: null, startedAt: at(d), endedAt: at(d) + 3900000, notes: '', exercises: [{ exerciseId: 'bank', notes: '', sets }] });

test('coachPayload: Essen, Training mit Progression und Rekord, Bulk, Notiz', () => {
  const workouts = [
    wo('w1', 14, [{ weight: 80, reps: 10 }, { weight: 80, reps: 9 }]),
    wo('w2', 21, [{ weight: 80, reps: 12 }, { weight: 80, reps: 12 }, { weight: 40, reps: 10, type: 'warmup' }]),
  ];
  const log = [
    { id: 'a', day: '2026-12-21', at: at(21, 8), meal: 'breakfast', name: 'Hafer', ref: { type: 'food', id: 'h' }, amount: 100, unit: 'g', kcal: 372, protein: 13.5, carbs: 58.7, fat: 7 },
    { id: 'b', day: '2026-12-21', at: at(21, 21), meal: 'dinner', name: 'Reis-Pfanne', ref: { type: 'recipe', id: 'r' }, amount: 2, unit: 'portion', kcal: 2600, protein: 170, carbs: 300, fat: 70 },
  ];
  const ms = [];
  for (let d = 1; d <= 21; d++) ms.push({ id: 'm' + d, date: at(d, 7), bodyweight: 90 + d * 0.05 });
  const p = coachPayload({
    day: '2026-12-21', now: at(21, 22), workouts, prInfo: computeAllPRs(workouts), foodLog: log,
    goals: { kcal: 3000, protein: 190, fat: 80, corridor: 150 }, measurements: ms,
    rule: { ...DEFAULT_BULK_RULE, start: '2026-12-01' }, notes: new Map([['2026-12-21', { text: 'Kaffee um 16 Uhr' }]]),
    ranges: { bank: [8, 12] }, stepOf: () => 2.5, nameOf: () => 'Bankdrücken',
  });
  assert.equal(p.modus, 'TAG'); // Montag
  assert.equal(p.heute.essen.kcal, 2972);
  assert.equal(p.heute.essen.im_korridor, true);
  assert.equal(p.heute.essen.letzter_eintrag_uhrzeit, '21:00');
  assert.deepEqual(p.heute.essen.mahlzeiten.map((x) => x.name), ['Frühstück', 'Abendessen']);
  const ex = p.heute.training[0].uebungen[0];
  assert.deepEqual(ex.saetze, ['80 kg × 12', '80 kg × 12']); // Aufwärmsatz nicht dabei
  assert.deepEqual(ex.letztes_mal, ['80 kg × 10', '80 kg × 9']);
  assert.equal(ex.alle_saetze_oben_geschafft, true);
  assert.equal(ex.naechstes_mal, '82,5 kg × 8');
  assert.ok(ex.rekorde.length > 0);
  assert.equal(p.heute.notiz, 'Kaffee um 16 Uhr');
  assert.equal(p.letzte_7_tage.length, 7);
  assert.equal(p.letzte_7_tage[6].training, 'Push');
  assert.equal(p.bulk.eingewoehnung, false); // erste Empfehlung ab 21.12.
  assert.equal(p.bulk.regel_empfehlung.status, 'ok'); // +0,35 kg/Woche
  assert.equal(p.bulk.stopp.schnitt_ueber_grenze, false);
  assert.equal(p.woche.tage_im_korridor, 1);
  // Sonntag = Wochenrückblick, und an einem Tag in der Eingewöhnung
  const sun = coachPayload({ day: '2026-12-13', now: at(13, 22), workouts, prInfo: new Map(), foodLog: [], goals: { kcal: 3000, protein: 190, fat: 80 }, measurements: ms, rule: { ...DEFAULT_BULK_RULE, start: '2026-12-01' } });
  assert.equal(sun.modus, 'WOCHE');
  assert.equal(sun.bulk.eingewoehnung, true);
  assert.equal(sun.heute.essen, null);
  assert.equal(sun.heute.ruhetag, true);
});
