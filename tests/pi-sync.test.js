// Tests: App-Seite der Pi-Verbindung.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePiUrl, weightsToMeasurements, backupDue, DEFAULT_PI_URL } from '../app/js/lib/pi-sync.js';

test('normalizePiUrl: nur https, ohne Schrägstrich am Ende', () => {
  assert.equal(normalizePiUrl('gympi.tail52a78c.ts.net/'), DEFAULT_PI_URL);
  assert.equal(normalizePiUrl(' https://gympi.tail52a78c.ts.net// '), DEFAULT_PI_URL);
  assert.equal(normalizePiUrl('http://gympi.tail52a78c.ts.net'), null); // unverschlüsselt -> nein
  assert.equal(normalizePiUrl('http://localhost:8787'), 'http://localhost:8787');
  assert.equal(normalizePiUrl(''), null);
  assert.equal(normalizePiUrl('ht tp://kaputt'), null);
});

test('weightsToMeasurements: neue übernehmen, Doppelte und Handeinträge überspringen, Korrekturen aktualisieren', () => {
  const t = Date.parse('2026-11-30T07:12:00Z');
  const existing = [
    { id: 'hk-1', date: t - 86400000, bodyweight: 82.1, source: 'health' },
    { id: 'manual', date: t + 20000, bodyweight: 82.4 },           // selbst eingetragen, gleiche Minute
  ];
  const entries = [
    { id: 'hk-1', date: t - 86400000, bodyweight: 82.1 },            // schon da
    { id: 'hk-' + t, date: t, bodyweight: 82.4 },                    // wie der Handeintrag
    { id: 'hk-2', date: t + 86400000, bodyweight: 82.6, bodyfat: 18.2 }, // neu
    { id: 'bad', date: NaN, bodyweight: 80 },
  ];
  const r = weightsToMeasurements(entries, existing);
  assert.deepEqual(r.put, [{ id: 'hk-2', date: t + 86400000, bodyweight: 82.6, source: 'health', bodyfat: 18.2 }]);
  assert.equal(r.unchanged, 2);
  const fix = weightsToMeasurements([{ id: 'hk-1', date: t - 86400000, bodyweight: 82.0 }], existing);
  assert.equal(fix.put[0].bodyweight, 82.0);
  assert.equal(fix.put[0].id, 'hk-1');
});

test('backupDue: nur bei Änderungen und frühestens nach dem Intervall', () => {
  const H = 3600000;
  assert.equal(backupDue({ lastBackupAt: 0, lastChangeAt: 5, now: 10 * H }), true);
  assert.equal(backupDue({ lastBackupAt: 0, lastChangeAt: 0, now: 10 * H }), true); // erstes Backup immer
  assert.equal(backupDue({ lastBackupAt: 10 * H, lastChangeAt: 11 * H, now: 13 * H }), false); // zu früh
  assert.equal(backupDue({ lastBackupAt: 10 * H, lastChangeAt: 11 * H, now: 23 * H }), true);
  assert.equal(backupDue({ lastBackupAt: 10 * H, lastChangeAt: 9 * H, now: 40 * H }), false);  // nichts geändert
});
