// Tests: Garmin-Tageswerte auf dem Pi (Umwandeln, Zusammenführen, HTTP).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeGarminDay, mergeGarmin, garminSince, normalizeFetchStatus, KEEP_DAYS } from '../server/lib/garmin.mjs';
import { createApp } from '../server/app.mjs';

// Ausschnitt, wie ihn das Abholskript schickt (Felder wie bei Garmin Connect)
const RAW = {
  date: '2026-11-30',
  stats: {
    totalSteps: 8421, dailyStepGoal: 7500, activeKilocalories: 612.0, restingHeartRate: 52,
    moderateIntensityMinutes: 20, vigorousIntensityMinutes: 35, averageStressLevel: 28,
    bodyBatteryHighestValue: 88, bodyBatteryLowestValue: 21, bodyBatteryAtWakeTime: 86,
  },
  sleep: {
    sleepTimeSeconds: 26100, deepSleepSeconds: 5400, lightSleepSeconds: 13800, remSleepSeconds: 6900, awakeSleepSeconds: 900,
    // 29.11. 23:14 und 30.11. 07:00 Ortszeit, von Garmin „als UTC“ geliefert
    sleepStartTimestampLocal: Date.UTC(2026, 10, 29, 23, 14), sleepEndTimestampLocal: Date.UTC(2026, 10, 30, 7, 0),
    avgSleepHRV: 47.6, averageRespirationValue: 14.43,
    sleepScores: { overall: { value: 82, qualifierKey: 'GOOD' } },
  },
  hrv: { lastNightAvg: 48, weeklyAvg: 51, status: 'BALANCED' },
};

test('normalizeGarminDay: alle Werte in Minuten, Uhrzeiten lokal, nichts Überflüssiges', () => {
  assert.deepEqual(normalizeGarminDay(RAW), {
    day: '2026-11-30',
    sleep: { minutes: 435, deep: 90, light: 230, rem: 115, awake: 15, score: 82, quality: 'GOOD', start: '23:14', end: '07:00', hrv: 48, respiration: 14.4 },
    hrv: { lastNight: 48, weekly: 51, status: 'BALANCED' },
    restingHr: 52, steps: 8421, stepGoal: 7500, activeKcal: 612,
    intensity: { moderate: 20, vigorous: 35 }, stress: 28,
    bodyBattery: { high: 88, low: 21, wake: 86 },
  });
});

test('normalizeGarminDay: fehlende Teile weglassen, leere oder kaputte Tage verwerfen', () => {
  assert.deepEqual(normalizeGarminDay({ date: '2026-11-30', stats: { totalSteps: 1200, averageStressLevel: -1 } }), { day: '2026-11-30', steps: 1200 });
  assert.equal(normalizeGarminDay({ date: '2026-11-30', stats: {}, sleep: { sleepTimeSeconds: 0 } }), null);
  assert.equal(normalizeGarminDay({ date: '30.11.2026', stats: { totalSteps: 5 } }), null);
  assert.equal(normalizeGarminDay(null), null);
  // Garmin liefert manchmal Text statt Zahl -> ignorieren statt übernehmen
  assert.deepEqual(normalizeGarminDay({ date: '2026-11-30', stats: { totalSteps: '900', restingHeartRate: 50 } }), { day: '2026-11-30', restingHr: 50 });
});

test('normalizeGarminDay: Nickerchen mit lokaler Uhrzeit, auch ohne Nachtschlaf', () => {
  const sleep = {
    napTimeSeconds: 2760,
    dailyNapDTOS: [{ napTimeSec: 2760, napStartTimestampGMT: '2026-12-10T13:42:38', napEndTimestampGMT: '2026-12-10T14:28:38', napStartTimeOffset: 60, napEndTimeOffset: 60 }],
  };
  assert.deepEqual(normalizeGarminDay({ date: '2026-12-10', sleep }),
    { day: '2026-12-10', naps: { minutes: 46, list: [{ minutes: 46, start: '14:42', end: '15:28' }] } });
  // nur die Summe, keine Liste -> trotzdem übernehmen
  assert.deepEqual(normalizeGarminDay({ date: '2026-12-10', sleep: { napTimeSeconds: 1800 } }).naps, { minutes: 30, list: [] });
  assert.equal(normalizeGarminDay({ date: '2026-12-10', stats: { totalSteps: 10 }, sleep: { napTimeSeconds: 0 } }).naps, undefined);
});

test('mergeGarmin: neu, unverändert, geändert; sortiert und begrenzt', () => {
  const a = normalizeGarminDay(RAW);
  const b = normalizeGarminDay({ ...RAW, date: '2026-11-29' });
  let r = mergeGarmin([], [a, b, null], { now: 1000 });
  assert.equal(r.added, 2);
  assert.deepEqual(r.all.map((d) => d.day), ['2026-11-29', '2026-11-30']);
  r = mergeGarmin(r.all, [a], { now: 2000 });
  assert.equal(r.added + r.changed, 0);
  assert.equal(r.all[1].updatedAt, 1000);
  const later = normalizeGarminDay({ ...RAW, stats: { ...RAW.stats, totalSteps: 12000 } });
  r = mergeGarmin(r.all, [later], { now: 3000 });
  assert.equal(r.changed, 1);
  assert.deepEqual(garminSince(r.all, 1000).map((d) => [d.day, d.steps]), [['2026-11-30', 12000]]);
  const many = Array.from({ length: KEEP_DAYS + 5 }, (_, i) => ({ day: `2025-${String(1 + Math.floor(i / 28) % 12).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}x${i}`, steps: i }));
  assert.equal(mergeGarmin([], many).all.length, KEEP_DAYS);
});

test('normalizeFetchStatus: nur bekannte Arten', () => {
  assert.deepEqual(normalizeFetchStatus({ kind: 'auth', message: 'Anmeldung abgelaufen' }, 5), { ok: false, kind: 'auth', message: 'Anmeldung abgelaufen', at: 5 });
  assert.equal(normalizeFetchStatus({ kind: 'quatsch' }, 5).kind, 'error');
  assert.equal(normalizeFetchStatus({ ok: true }, 5).ok, true);
});

test('HTTP: Abholskript schickt, App holt ab, Status sichtbar', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gympi-garmin-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const token = 'y'.repeat(40);
  let clock = 1_000_000;
  const { server } = await createApp({ dataDir: dir, token, now: () => clock });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  assert.equal((await fetch(base + '/garmin', { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await fetch(base + '/garmin', { method: 'POST', headers: auth, body: 'kaputt' })).status, 400);
  let r = await fetch(base + '/garmin', { method: 'POST', headers: auth, body: JSON.stringify({ days: [RAW, { date: 'x' }], status: { kind: 'ok' } }) });
  assert.deepEqual(await r.json(), { ok: true, received: 1, added: 1, changed: 0 });

  clock += 1000;
  r = await fetch(base + '/garmin', { method: 'POST', headers: auth, body: JSON.stringify({ days: [], status: { kind: 'auth', message: 'Bitte neu anmelden' } }) });
  assert.equal((await r.json()).received, 0);

  const got = await (await fetch(base + '/garmin?since=0', { headers: auth })).json();
  assert.equal(got.days.length, 1);
  assert.equal(got.days[0].sleep.score, 82);
  assert.equal(got.status.kind, 'auth');
  assert.equal((await (await fetch(`${base}/garmin?since=${got.now}`, { headers: auth })).json()).days.length, 0);

  const status = await (await fetch(base + '/status', { headers: auth })).json();
  assert.equal(status.garminDays, 1);
  assert.equal(status.garmin.ok, false);
});

test('HTTP: /garmin/refresh – Anforderung schreiben, aber nicht öfter als minAge', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gympi-refresh-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const token = 'r'.repeat(40);
  let clock = 10_000_000;
  const { server } = await createApp({ dataDir: dir, token, now: () => clock });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (body) => (await fetch(base + '/garmin/refresh', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json();
  const { readFile } = await import('node:fs/promises');

  let r = await post({});
  assert.deepEqual(r, { ok: true, requested: true, statusAt: 0 });
  assert.equal(JSON.parse(await readFile(join(dir, 'garmin-refresh.request'), 'utf8')).at, clock);
  clock += 30_000;
  assert.equal((await post({})).requested, false);            // unter 60 s: nicht nochmal
  clock += 40_000;
  assert.equal((await post({})).requested, true);             // nach 70 s wieder
  // Abholskript meldet sich -> statusAt zählt mit
  await fetch(base + '/garmin', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ days: [], status: { kind: 'ok' } }) });
  clock += 61_000;
  r = await post({ minAge: 15 * 60_000 });
  assert.equal(r.requested, false);                           // Abholen war gerade erst
  assert.equal(r.statusAt, clock - 61_000);
});

test('HTTP: /garmin/refresh – kaputte Anforderungs-Datei führt nicht zu Fehler 500', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gympi-refresh2-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { writeFile } = await import('node:fs/promises');
  await writeFile(join(dir, 'garmin-refresh.request'), '{at:0}'); // kein gültiges JSON
  const token = 'k'.repeat(40);
  const { server } = await createApp({ dataDir: dir, token });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const res = await fetch(`http://127.0.0.1:${server.address().port}/garmin/refresh`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: '{}' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).requested, true);
});

test('HTTP: /garmin/refresh – fragt einige Minuten später von selbst noch einmal nach', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gympi-refresh3-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { readFile } = await import('node:fs/promises');
  const token = 'f'.repeat(40);
  let clock = 5_000_000;
  const { server } = await createApp({ dataDir: dir, token, now: () => clock, garminFollowUp: 40 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  await fetch(`http://127.0.0.1:${server.address().port}/garmin/refresh`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: '{}' });
  const file = join(dir, 'garmin-refresh.request');
  assert.equal(JSON.parse(await readFile(file, 'utf8')).followUp, undefined);
  clock += 240_000;
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { at: clock, followUp: true });
});
