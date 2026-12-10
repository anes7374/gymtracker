// Tests: Erholung aus Garmin-Tageswerten (Karte, Bericht, Coach, Backup).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recoveryFor, latestDay, fmtSleep, napText, recoveryLine, coachSleep } from '../app/js/lib/recovery.js';
import { coachPayload } from '../app/js/lib/coach-data.js';
import { dailyReportText } from '../app/js/lib/daily-report.js';
import { createBackup, serializeBackup, parseBackup, planBackupImport } from '../app/js/lib/backup.js';
import { DEFAULT_BULK_RULE } from '../app/js/lib/bulk.js';

const g = (day, o = {}) => ({
  day,
  sleep: { minutes: 420, deep: 80, light: 230, rem: 95, awake: 15, score: 75, quality: 'FAIR', start: '23:30', end: '06:45' },
  hrv: { lastNight: 50, weekly: 50, status: 'BALANCED' },
  restingHr: 52, steps: 9000, stepGoal: 8000,
  bodyBattery: { high: 80, low: 20, wake: 78 },
  updatedAt: 1,
  ...o,
});
// 23.–29.11. normal, 30.11. kurze Nacht mit höherem Ruhepuls
const WEEK = ['23', '24', '25', '26', '27', '28', '29'].map((d) => g(`2026-11-${d}`));
const BAD = g('2026-11-30', {
  sleep: { minutes: 330, deep: 50, rem: 60, awake: 30, score: 52, quality: 'POOR', start: '01:10', end: '06:40' },
  hrv: { lastNight: 41, weekly: 49, status: 'UNBALANCED' }, restingHr: 58, steps: 3120, bodyBattery: { high: 45, low: 30, wake: 44 },
});

test('fmtSleep', () => {
  assert.equal(fmtSleep(435), '7:15 h');
  assert.equal(fmtSleep(59), '0:59 h');
  assert.equal(fmtSleep(0), '–');
  assert.equal(fmtSleep(null), '–');
});

test('recoveryFor: Vergleich mit den 7 Tagen davor', () => {
  const r = recoveryFor([...WEEK, BAD], '2026-11-30');
  assert.equal(r.avg.n, 7);
  assert.equal(r.avg.restingHr, 52);
  assert.deepEqual(r.diff, { restingHr: 6, hrvPercent: -18, sleepMinutes: -90 });
  assert.equal(recoveryFor(WEEK, '2026-11-30'), null);
  // Lücken: nur vorhandene Tage zählen
  const r2 = recoveryFor([WEEK[0], BAD], '2026-11-30');
  assert.equal(r2.avg.n, 1);
  assert.equal(recoveryFor([BAD], '2026-11-30').avg.n, 0);
  assert.equal(recoveryFor([BAD], '2026-11-30').diff.restingHr, null);
});

test('latestDay: jüngster Tag mit Schlaf oder Ruhepuls', () => {
  assert.equal(latestDay([...WEEK, { day: '2026-11-30', steps: 400 }]), '2026-11-29');
  assert.equal(latestDay([]), null);
});

test('recoveryLine und coachSleep', () => {
  const r = recoveryFor([...WEEK, BAD], '2026-11-30');
  assert.equal(recoveryLine(r), 'Schlaf 5:30 h (Score 52) · HRV 41 ms unausgeglichen · Ruhepuls 58 · Body Battery 44 · 3.120 Schritte');
  const c = coachSleep(r);
  assert.equal(c.dauer_h, 5.5);
  assert.equal(c.qualitaet, 'schlecht');
  assert.equal(c.hrv_status, 'unausgeglichen');
  assert.equal(c.eingeschlafen, '01:10');
  assert.deepEqual(c.schnitt_7_tage_davor, { tage: 7, dauer_h: 7, score: 75, ruhepuls: 52, hrv_ms: 50, schritte: 9000 });
  assert.deepEqual(c.abweichung, { ruhepuls_schlaege: 6, hrv_prozent: -18, schlaf_min: -90 });
  assert.equal(coachSleep(null), null);
  assert.equal(recoveryLine(null), null);
});

test('coachPayload: schlaf und letzte_7_tage mit Garmin, ohne Garmin null', () => {
  const base = { day: '2026-11-30', now: new Date(2026, 10, 30, 21).getTime(), goals: { kcal: 3000, protein: 190, fat: 80, corridor: 150 }, rule: DEFAULT_BULK_RULE };
  const p = coachPayload({ ...base, garmin: [...WEEK, BAD] });
  assert.equal(p.schlaf.score, 52);
  assert.equal(p.schlaf.ruhepuls, 58);
  const last = p.letzte_7_tage[p.letzte_7_tage.length - 1];
  assert.deepEqual([last.schlaf_h, last.schlaf_score, last.ruhepuls, last.hrv_ms, last.schritte], [5.5, 52, 58, 41, 3120]);
  const none = coachPayload(base);
  assert.equal(none.schlaf, null);
  assert.equal(none.letzte_7_tage[0].schlaf_h, null);
});

test('Tagesbericht: Zeile „Erholung“ nur mit Daten', () => {
  const day = new Date(2026, 10, 30, 12).getTime();
  const withRec = dailyReportText({ day, recovery: recoveryFor([...WEEK, BAD], '2026-11-30') });
  assert.match(withRec, /\n\nErholung: Schlaf 5:30 h \(Score 52\)/);
  assert.doesNotMatch(dailyReportText({ day }), /Erholung/);
});

test('Backup: Garmin-Tage hin und zurück, bereinigt, beim Zusammenführen gewinnt der neuere', () => {
  const dirty = { ...g('2026-11-29'), extra: 'weg', sleep: { minutes: 400, quality: '<script>', start: '7 Uhr' }, steps: -5 };
  const parsed = parseBackup(serializeBackup(createBackup({ garmin: [g('2026-11-28'), dirty, { day: 'kaputt' }] })));
  assert.equal(parsed.garmin.length, 2);
  assert.equal(parsed.invalid, 1);
  const d = parsed.garmin[1];
  assert.equal(d.extra, undefined);
  assert.equal(d.steps, undefined);
  assert.deepEqual(d.sleep, { minutes: 400 });
  assert.deepEqual(parsed.garmin[0], g('2026-11-28'));

  const cur = { exercises: [], templates: [], workouts: [], settings: {}, garmin: [g('2026-11-28', { steps: 100, updatedAt: 5 })] };
  const inc = { exercises: [], templates: [], workouts: [], settings: {}, garmin: [g('2026-11-28', { steps: 50, updatedAt: 3 }), g('2026-11-27')] };
  const merged = planBackupImport(cur, inc, 'merge');
  assert.deepEqual(merged.garmin.map((x) => [x.day, x.steps]), [['2026-11-28', 100], ['2026-11-27', 9000]]);
  assert.equal(planBackupImport(cur, inc, 'replace').garmin.length, 2);
  // Ältere Backups ohne Garmin bleiben gültig
  assert.deepEqual(parseBackup(JSON.stringify({ format: 'gymtracker-backup', version: 6, data: {} })).garmin, []);
});

test('Nickerchen: Text, Coach, Backup', () => {
  const naps = { minutes: 46, list: [{ minutes: 46, start: '14:42', end: '15:28' }] };
  assert.equal(napText(naps), 'Nickerchen 46 Min (14:42–15:28)');
  assert.equal(napText({ minutes: 132, list: [] }), 'Nickerchen 2:12 h');
  assert.equal(napText(null), null);
  const c = coachSleep(recoveryFor([g('2026-12-10', { naps })], '2026-12-10'));
  assert.equal(c.nickerchen_min, 46);
  assert.deepEqual(c.nickerchen_zeiten, ['14:42–15:28']);
  const dirty = g('2026-12-10', { naps: { minutes: 46, list: [{ minutes: 46, start: '<b>', end: '15:28' }, { minutes: -1 }] } });
  const back = parseBackup(serializeBackup(createBackup({ garmin: [dirty] }))).garmin[0];
  assert.deepEqual(back.naps, { minutes: 46, list: [{ minutes: 46, end: '15:28' }] });
});

test('Backup: Herkunft „health“ bei Gewichten bleibt erhalten', () => {
  const parsed = parseBackup(serializeBackup(createBackup({ measurements: [{ id: 'hk-1', date: 5, bodyweight: 90.5, source: 'health' }, { id: 'x', date: 6, bodyweight: 90, source: 'quatsch' }] })));
  assert.equal(parsed.measurements[0].source, 'health');
  assert.equal(parsed.measurements[1].source, undefined);
});
