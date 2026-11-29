// Tests: Gewicht pro Tag, gleitender Schnitt, Wochenvergleich, Bulk-Empfehlung.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dailyWeights, rollingAverage, bulkAdvice, weeklyAverages, DEFAULT_BULK_RULE } from '../app/js/lib/bulk.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
// Mittwoch, 25.11.2026 – laufende Woche beginnt Mo 23.11.
const now = new Date(2026, 10, 25, 12).getTime();
const at = (y, m, d, hh = 7) => new Date(y, m, d, hh).getTime();
let n = 0;
const m = (date, bodyweight) => ({ id: 'm' + ++n, date, bodyweight });

/** Eine Woche ab Montag `day` (November 2026) mit den Werten je Tag (null = keine Messung). */
const week = (monday, values) => values.flatMap((v, i) => (v == null ? [] : [m(at(2026, 10, monday + i), v)]));

test('dailyWeights: früheste Messung des Tages zählt', () => {
  const d = dailyWeights([m(at(2026, 10, 2, 20), 81), m(at(2026, 10, 2, 7), 80), m(at(2026, 10, 3, 7), 80.4), { id: 'x', date: at(2026, 10, 4), waist: 80 }]);
  assert.deepEqual(d.map((p) => p.y), [80, 80.4]);
});

test('rollingAverage: erst ab 4 Werten im 7-Tage-Fenster', () => {
  const daily = dailyWeights(week(2, [80, 80.2, 80.4, 80.6, 80.8, 81, 81.2]));
  const r = rollingAverage(daily);
  assert.equal(r.length, 4);                 // ab dem 4. Tag
  close(r[0].y, (80 + 80.2 + 80.4 + 80.6) / 4);
  close(r[3].y, (80 + 80.2 + 80.4 + 80.6 + 80.8 + 81 + 81.2) / 7);
  // Fenster rollt: alte Werte fallen nach 7 Tagen heraus
  const r2 = rollingAverage(dailyWeights([...week(2, [80, 80, 80, 80, 80, 80, 80]), ...week(9, [82, null, null, null, null, null, null])]));
  close(r2[r2.length - 1].y, (80 * 6 + 82) / 7);
});

test('bulkAdvice: Empfehlung aus den zwei letzten abgeschlossenen Wochen', () => {
  const prev = week(9, [80, 80.1, 80, 80.2, null, 80.1, 80]);   // Ø 80,067
  const slow = week(16, [80.1, 80.2, 80.1, 80.2, 80.2, null, null]); // +0,09 kg
  const good = week(16, [80.3, 80.4, 80.3, 80.4, 80.5, null, null]); // +0,31 kg
  const fast = week(16, [80.7, 80.8, 80.6, 80.9, 80.7, null, null]); // +0,67 kg
  const a = bulkAdvice([...prev, ...slow], DEFAULT_BULK_RULE, now);
  assert.equal(a.status, 'up');
  assert.equal(a.kcal, 200);
  close(a.change, (80.1 + 80.2 + 80.1 + 80.2 + 80.2) / 5 - (80 + 80.1 + 80 + 80.2 + 80.1 + 80) / 6);
  assert.equal(bulkAdvice([...prev, ...good], undefined, now).status, 'ok');
  const f = bulkAdvice([...prev, ...fast], undefined, now);
  assert.equal(f.status, 'down');
  assert.equal(f.kcal, -150);
  // eigene Grenzen
  assert.equal(bulkAdvice([...prev, ...slow], { min: 0.05 }, now).status, 'ok');
});

test('bulkAdvice: zu wenige Messungen', () => {
  const prev = week(9, [80, 80, 80, null, null, null, null]); // nur 3 Tage
  const last = week(16, [80.5, 80.5, 80.5, 80.5, null, null, null]);
  const a = bulkAdvice([...prev, ...last], undefined, now);
  assert.equal(a.status, 'insufficient');
  assert.equal(a.prev.n, 3);
  assert.equal(a.week.n, 4);
  assert.equal(a.kcal, 0);
  // laufende Woche zählt nicht für die Empfehlung, wird aber geliefert
  const c = bulkAdvice([...prev, ...last, m(at(2026, 10, 23), 81), m(at(2026, 10, 24), 81)], undefined, now);
  assert.equal(c.current.n, 2);
  close(c.current.avg, 81);
});

test('weeklyAverages: abgeschlossene Wochen + laufende Woche', () => {
  const w = weeklyAverages([...week(9, [80, 80, 80, 80, null, null, null]), m(at(2026, 10, 23), 81)], { count: 3, now });
  assert.equal(w.length, 4);
  assert.deepEqual(w.map((x) => x.n), [0, 4, 0, 1]);
  assert.equal(w[3].running, true);
});

test('Bulk-Start: 2 Wochen Eingewöhnung, danach normale Empfehlung', async () => {
  const { firstAdviceDate } = await import('../app/js/lib/bulk.js');
  // Start Di 1.12.2026 -> Startwoche ab Mo 30.11., erste Empfehlung Mo 21.12.
  assert.equal(firstAdviceDate('2026-12-01'), new Date(2026, 11, 21).getTime());
  const rule = { ...DEFAULT_BULK_RULE, start: '2026-12-01' };
  const days = [];
  for (let d = 0; d < 28; d++) days.push(m(new Date(2026, 10, 30 + d, 7).getTime(), 90 + d * 0.15)); // +1 kg/Woche (Wasser)
  const during = bulkAdvice(days, rule, new Date(2026, 11, 16, 12).getTime());
  assert.equal(during.status, 'settling');
  assert.equal(during.kcal, 0);
  const after = bulkAdvice(days, rule, new Date(2026, 11, 22, 12).getTime());
  assert.equal(after.status, 'down');
  // vor dem Start (z. B. Diät-Phase) greift die Eingewöhnung nicht
  assert.notEqual(bulkAdvice(days, rule, new Date(2026, 10, 25, 12).getTime()).status, 'settling');
});

test('bulkWarnings: über 95 kg im Schnitt, zweimal zu schnell zugenommen', async () => {
  const { bulkWarnings } = await import('../app/js/lib/bulk.js');
  const days = [];
  for (let d = 0; d < 28; d++) days.push(m(new Date(2026, 10, 2 + d, 7).getTime(), 93 + d * 0.1)); // +0,7 kg/Woche
  const w = bulkWarnings(days, DEFAULT_BULK_RULE, new Date(2026, 10, 29, 20).getTime());
  assert.equal(w.fastGain, true);
  assert.equal(w.overWeight, true); // Schnitt der letzten 7 Tage ≈ 95,4
  const slow = days.map((x, i) => ({ ...x, bodyweight: 90 + i * 0.04 }));
  const s = bulkWarnings(slow, DEFAULT_BULK_RULE, new Date(2026, 10, 29, 20).getTime());
  assert.equal(s.fastGain, false);
  assert.equal(s.overWeight, false);
});
