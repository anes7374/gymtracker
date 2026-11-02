// Tests: Wiederholungs-Rekorde, Trend/Prognose, Muskelgruppen je Woche,
// Ermüdungssignal, Monatsbericht, Zeitraum-Vergleich.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  repRecords, linearTrend, nextMilestone, forecast, muscleSetsByWeek, fatigueSignal, monthReport, exercisePeriodStats,
} from '../app/js/lib/analysis.js';
import { SECONDARY_MUSCLES } from '../app/js/lib/exercises-data.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const DAY = 86400000;
const now = new Date(2026, 10, 2, 12).getTime();
let n = 0;
const wo = (daysAgo, exercises, name = 'T') => ({ id: 'w' + ++n, name, templateId: null, startedAt: now - daysAgo * DAY, endedAt: now - daysAgo * DAY + 3600000, notes: '', exercises });
const ex = (exerciseId, sets) => ({ exerciseId, notes: '', sets: sets.map(([weight, reps, type]) => (type ? { weight, reps, type } : { weight, reps })) });

test('repRecords: bestes Gewicht für mindestens r Wiederholungen + Schätzung', () => {
  const ws = [wo(10, [ex('a', [[80, 8], [90, 3], [60, 15, 'warmup']])]), wo(3, [ex('a', [[85, 5]])])];
  const r = repRecords(ws, 'a', 10);
  assert.deepEqual(r.slice(0, 9).map((x) => x.weight), [90, 90, 90, 85, 85, 80, 80, 80, null]);
  assert.equal(r[4].workoutId, ws[1].id);
  const best = 80 * (1 + 8 / 30);                    // bestes 1RM = 101,3 (80 × 8, nicht 90 × 3)
  close(r[0].estimate, best);
  close(r[9].estimate, best / (1 + 10 / 30));
  assert.ok(repRecords([wo(1, [ex('bw', [[null, 12]])])], 'bw').every((x) => x.weight == null && x.estimate == null));
});

test('linearTrend und forecast', () => {
  const pts = [0, 7, 14, 21, 28].map((d, i) => ({ x: now - (28 - d) * DAY, y: 100 + i * 2 })); // +2 kg/Woche
  const t = linearTrend(pts);
  close(t.slope * 7 * DAY, 2);
  close(t.r2, 1);
  const f = forecast(pts, 110, { now });
  close(f.perWeek, 2);
  close((f.date - now) / DAY, 7, 1e-3); // 108 heute -> 110 in einer Woche
  assert.equal(forecast(pts.slice(0, 3), 110, { now }), null);             // zu wenige Punkte
  assert.equal(forecast(pts.map((p, i) => ({ ...p, y: 100 - i })), 110, { now }), null); // kein Aufwärtstrend
  assert.equal(nextMilestone(108), 110);
  assert.equal(nextMilestone(110), 115);
  assert.equal(nextMilestone(41), 42.5);
});

test('muscleSetsByWeek: mit und ohne Hilfsmuskeln', () => {
  const cat = { 'b-bankdruecken-lh': 'Brust', 'b-curls-kh': 'Bizeps' };
  const ws = [wo(8, [ex('b-bankdruecken-lh', [[80, 8], [80, 8]]), ex('b-curls-kh', [[10, 10]])]), wo(1, [ex('b-bankdruecken-lh', [[80, 8]])])];
  const opts = { from: now - 14 * DAY, to: now };
  const plain = muscleSetsByWeek(ws, (id) => cat[id], opts);
  assert.equal(plain.weeks.length, 3);
  assert.deepEqual(plain.rows.map((r) => [r.category, r.total]), [['Brust', 3], ['Bizeps', 1]]);
  const withSec = muscleSetsByWeek(ws, (id) => cat[id], { ...opts, secondary: true, secondaryOf: (id) => SECONDARY_MUSCLES.get(id) });
  const tri = withSec.rows.find((r) => r.category === 'Trizeps');
  assert.equal(tri.total, 1.5); // 3 Sätze Bankdrücken × 0,5
});

test('fatigueSignal: mehrere Übungen fallen gleichzeitig', () => {
  const ids = ['a', 'b', 'c', 'd'];
  const ws = [];
  for (const d of [40, 33, 26, 19]) ws.push(wo(d, ids.map((id) => ex(id, [[100, 5]]))));
  // letzte zwei Wochen: a, b, c deutlich schwächer, d gleich
  ws.push(wo(5, [ex('a', [[90, 5]]), ex('b', [[92, 5]]), ex('c', [[94, 5]]), ex('d', [[100, 5]])]));
  const f = fatigueSignal(ws, { now });
  assert.equal(f.active, true);
  assert.equal(f.evaluated, 4);
  assert.deepEqual(f.dropped.map((x) => x.exerciseId), ['a', 'b', 'c']);
  const fine = fatigueSignal([...ws.slice(0, 4), wo(5, ids.map((id) => ex(id, [[102.5, 5]])))], { now });
  assert.equal(fine.active, false);
});

test('monthReport: Monat vs. Vormonat', () => {
  const at = (m, d, exs) => ({ id: 'm' + ++n, name: 'P', templateId: null, startedAt: new Date(2026, m, d, 18).getTime(), endedAt: new Date(2026, m, d, 19).getTime(), notes: '', exercises: exs });
  const ws = [
    at(8, 10, [ex('a', [[80, 8]])]),
    at(9, 2, [ex('a', [[82.5, 8]]), ex('b', [[20, 10]])]),
    at(9, 20, [ex('a', [[85, 8]])]),
  ];
  const r = monthReport(ws, 2026, 9, { categoryOf: (id) => (id === 'a' ? 'Brust' : 'Bizeps') });
  assert.equal(r.current.count, 2);
  assert.equal(r.previous.count, 1);
  assert.deepEqual(r.days, ['2026-10-02', '2026-10-20']);
  const a = r.exercises.find((e) => e.exerciseId === 'a');
  assert.equal(a.sessions, 2);
  close(a.change, 85 / 80 - 1);
  assert.equal(r.exercises.find((e) => e.exerciseId === 'b').change, null);
  assert.equal(r.improved, 1);
  assert.equal(r.muscles[0].category, 'Brust');
});

test('exercisePeriodStats: Kennzahlen einer Übung im Zeitraum', () => {
  const ws = [wo(20, [ex('a', [[80, 8], [80, 6]])]), wo(5, [ex('a', [[85, 5]])])];
  const s = exercisePeriodStats(ws, 'a', now - 30 * DAY, now - 10 * DAY);
  assert.deepEqual({ sessions: s.sessions, sets: s.sets, volume: s.volume, maxWeight: s.maxWeight, avgReps: s.avgReps }, { sessions: 1, sets: 2, volume: 1120, maxWeight: 80, avgReps: 7 });
  close(s.best1RM, 80 * (1 + 8 / 30));
  assert.equal(exercisePeriodStats(ws, 'a', now - 100 * DAY, now - 50 * DAY).best1RM, null);
});
