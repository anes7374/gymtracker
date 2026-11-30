// Tests: Pi-Dienst (Gewicht vom Kurzbefehl, Abholen durch die App, Backups,
// Schlüssel und CORS).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseWeightInput, mergeWeights, weightsSince, parseDate, parseKg } from '../server/lib/weights.mjs';
import { createApp } from '../server/app.mjs';

const NOW = new Date(2026, 11, 1, 8, 0).getTime();

test('parseWeightInput: Text-Zeilen vom Kurzbefehl (deutsch, ISO, mit Einheit)', () => {
  const text = [
    '2026-11-30T07:12:00+01:00;82,4 kg',
    '29.11.2026, 07:05;82.1;18,5 %',
    '28.11.2026 07:01 | 81,9',
    'kaputt;abc',
    '01.01.1990;80',          // zu alt
    '2026-11-30T07:30:00+01:00;8',  // unplausibel
  ].join('\n');
  const r = parseWeightInput(text, { now: NOW });
  assert.equal(r.entries.length, 3);
  assert.equal(r.skipped, 3);
  assert.deepEqual(r.entries.map((e) => e.bodyweight), [82.4, 82.1, 81.9]);
  assert.equal(r.entries[1].bodyfat, 18.5);
  assert.equal(r.entries[0].date, Date.parse('2026-11-30T07:12:00+01:00'));
  assert.equal(r.entries[0].id, 'hk-' + Date.parse('2026-11-30T07:12:00+01:00'));
  assert.equal(parseDate('30.11.2026'), new Date(2026, 10, 30).getTime());
  assert.equal(parseKg('82,45 kg'), 82.45);
});

test('parseWeightInput: JSON (Liste oder { entries })', () => {
  const a = parseWeightInput({ entries: [{ date: '2026-11-30T07:12:00Z', kg: 82.4, fat: 0.185 }] }, { now: NOW });
  assert.equal(a.entries[0].bodyfat, 18.5); // Anteil -> Prozent
  const b = parseWeightInput([{ startDate: '2026-11-30T07:12:00Z', value: '82,4 kg' }], { now: NOW });
  assert.equal(b.entries[0].bodyweight, 82.4);
});

test('mergeWeights: gleiche Minute = derselbe Wert, nichts doppelt', () => {
  const first = parseWeightInput('2026-11-30T07:12:00Z;82,4\n2026-11-29T07:05:00Z;82,1', { now: NOW }).entries;
  const m1 = mergeWeights([], first, { now: 100 });
  assert.equal(m1.added, 2);
  // Kurzbefehl schickt die letzten 7 Tage nochmal – plus einen neuen Wert und eine Korrektur
  const again = parseWeightInput('2026-11-30T07:12:30Z;82,4\n2026-11-29T07:05:00Z;82,0\n2026-12-01T07:00:00Z;82,6', { now: NOW }).entries;
  const m2 = mergeWeights(m1.all, again, { now: 200 });
  assert.equal(m2.added, 1);
  assert.equal(m2.changed, 1);
  assert.equal(m2.all.length, 3);
  // App holt nur, was seit dem letzten Abholen neu/geändert ist
  assert.deepEqual(weightsSince(m2.all, 100).map((e) => e.bodyweight), [82, 82.6]);
  assert.equal('receivedAt' in weightsSince(m2.all, 0)[0], false);
});

test('HTTP: Schlüssel, Gewicht senden/abholen, Backup, CORS', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gympi-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const token = 'x'.repeat(40);
  let clock = NOW;
  const { server } = await createApp({ dataDir: dir, token, allowedOrigins: ['https://anes7374.github.io'], now: () => clock });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = { Authorization: `Bearer ${token}` };

  assert.equal((await fetch(base + '/health')).status, 200);
  assert.equal((await fetch(base + '/weights')).status, 401);
  assert.equal((await fetch(base + '/weights', { headers: { Authorization: 'Bearer falsch' } })).status, 401);

  // Kurzbefehl schickt Text
  let r = await fetch(base + '/weight', { method: 'POST', headers: { ...auth, 'Content-Type': 'text/plain' }, body: '2026-11-30T07:12:00Z;82,4\n29.11.2026, 07:05;82,1' });
  assert.deepEqual(await r.json(), { ok: true, received: 2, added: 2, changed: 0, skipped: 0, ignored: 0 });
  clock += 1000;
  r = await fetch(base + '/weight', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ entries: [{ date: '2026-12-01T07:00:00Z', kg: 82.6 }] }) });
  assert.equal((await r.json()).added, 1);

  // App holt ab (alles bzw. nur Neues)
  const all = await (await fetch(base + '/weights?since=0', { headers: auth })).json();
  assert.equal(all.entries.length, 3);
  const newer = await (await fetch(`${base}/weights?since=${NOW}`, { headers: auth })).json();
  assert.deepEqual(newer.entries.map((e) => e.bodyweight), [82.6]);

  // Backup
  assert.equal((await fetch(base + '/backup/latest', { headers: auth })).status, 404);
  assert.equal((await fetch(base + '/backup', { method: 'POST', headers: auth, body: '{"x":1}' })).status, 400);
  const backup = JSON.stringify({ format: 'gymtracker-backup', version: 6, data: { workouts: [] } });
  assert.equal((await fetch(base + '/backup', { method: 'POST', headers: auth, body: backup })).status, 200);
  assert.equal(await (await fetch(base + '/backup/latest', { headers: auth })).text(), backup);

  // CORS: nur die App-Adresse
  const ok = await fetch(base + '/weights', { method: 'OPTIONS', headers: { Origin: 'https://anes7374.github.io' } });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://anes7374.github.io');
  const bad = await fetch(base + '/weights', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get('access-control-allow-origin'), null);

  // Löschen: verschwindet, App bekommt die ID gemeldet, erneutes Senden bringt sie nicht zurück
  const before = clock;
  clock += 1000;
  const id = all.entries[0].id;
  assert.equal((await fetch(base + '/weights/delete', { method: 'POST', headers: auth, body: '{}' })).status, 400);
  r = await fetch(base + '/weights/delete', { method: 'POST', headers: auth, body: JSON.stringify({ ids: [id, 'gibts-nicht'] }) });
  assert.equal((await r.json()).removed, 1);
  const afterDel = await (await fetch(`${base}/weights?since=${before}`, { headers: auth })).json();
  assert.deepEqual(afterDel.entries, []);
  assert.ok(afterDel.deleted.includes(id));
  assert.deepEqual((await (await fetch(`${base}/weights?since=${afterDel.now}`, { headers: auth })).json()).deleted, []);
  clock += 1000;
  r = await fetch(base + '/weight', { method: 'POST', headers: { ...auth, 'Content-Type': 'text/plain' }, body: '29.11.2026, 07:05;82,1' });
  assert.equal((await r.json()).ignored, 1);
  // gleiche Minute wie vorher, aber nicht mehr dabei
  assert.equal((await (await fetch(base + '/weights?since=0', { headers: auth })).json()).entries.length, 2);
  // wieder 3 für die Prüfung unten
  await fetch(base + '/weight', { method: 'POST', headers: { ...auth, 'Content-Type': 'text/plain' }, body: '2026-12-02T07:00:00Z;82,7' });

  const status = await (await fetch(base + '/status', { headers: auth })).json();
  assert.equal(status.weights, 3);
  assert.equal(status.backups.length, 1);
});

test('createApp lehnt zu kurzen Schlüssel ab', async () => {
  await assert.rejects(createApp({ dataDir: join(tmpdir(), 'nope'), token: 'kurz' }), /TOKEN/);
});
