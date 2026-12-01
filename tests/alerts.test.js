// Tests: Überwachung – Warnungen des Pi und öffentlicher Gesundheits-Check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { garminAlert, unitAlert, healthChecks, GARMIN_GRACE, GARMIN_MAX_AGE, COACH_MAX_AGE, REMIND_EVERY } from '../server/lib/alerts.mjs';
import { createApp } from '../server/app.mjs';

const H = 3600_000;
const fail = (kind, at) => ({ ok: false, kind, at });

test('garminAlert: kurze Störungen still, lange melden, Erholung melden', () => {
  let r = garminAlert(null, fail('network', 0), 0);
  assert.equal(r.alert, null);                                   // gerade erst
  r = garminAlert(r.state, fail('network', H), H);
  assert.equal(r.alert, null);                                   // 1 h: noch Schonfrist
  r = garminAlert(r.state, fail('network', GARMIN_GRACE), GARMIN_GRACE);
  assert.match(r.alert.body, /erreicht Garmin nicht.*seit 3 h/);
  r = garminAlert(r.state, fail('network', GARMIN_GRACE + H), GARMIN_GRACE + H);
  assert.equal(r.alert, null);                                   // nicht jede Stunde nerven
  r = garminAlert(r.state, fail('rate', GARMIN_GRACE + REMIND_EVERY), GARMIN_GRACE + REMIND_EVERY);
  assert.ok(r.alert);                                            // nach 24 h erinnern
  r = garminAlert(r.state, { ok: true, kind: 'ok', at: 1 }, 1);
  assert.match(r.alert.title, /wieder/);
  assert.deepEqual(r.state, {});
  assert.equal(garminAlert(r.state, { ok: true }, 2).alert, null); // läuft ohnehin -> nichts
});

test('garminAlert: abgelaufene Anmeldung sofort melden', () => {
  const r = garminAlert({}, fail('auth', 5), 5);
  assert.match(r.alert.body, /garmin_login/);
  assert.equal(r.state.notifiedAt, 5);
  assert.equal(garminAlert({}, fail('quatsch', 0), 0).state.kind, 'error');
});

test('unitAlert: nur bekannte Dienste, höchstens alle 6 h', () => {
  assert.equal(unitAlert({}, 'irgendwas.service', 0).unknown, true);
  let r = unitAlert({}, 'gymcoach.service', 0);
  assert.match(r.alert.body, /Abendbericht/);
  assert.equal(unitAlert(r.state, 'gymcoach.service', 5 * H).alert, null);
  assert.ok(unitAlert(r.state, 'gymcoach.service', 6 * H).alert);
});

test('healthChecks: Garmin aktuell, Coach-Timer lief, keine Daten verraten', () => {
  const now = 100 * H;
  const good = healthChecks({ garminStatus: { ok: true, at: now - H }, coachReady: true, coachAuto: { at: now - 2 * H, result: 'ok' }, now });
  assert.deepEqual(good, { ok: true, checks: { garmin: { ok: true, ageMin: 60 }, coach: { ok: true, ageMin: 120 } } });
  // nachts 7 h still ist normal, 8 h nicht
  assert.equal(healthChecks({ garminStatus: { ok: true, at: now - 7 * H }, coachReady: false, now }).ok, true);
  assert.equal(healthChecks({ garminStatus: { ok: true, at: now - GARMIN_MAX_AGE }, coachReady: false, now }).ok, false);
  const auth = healthChecks({ garminStatus: { ok: false, kind: 'auth', at: now }, coachReady: false, now });
  assert.deepEqual(auth.checks.garmin, { ok: false, ageMin: 0, problem: 'auth' });
  assert.equal(healthChecks({ garminStatus: null, coachReady: false, now }).ok, false);
  // Coach: Fehler oder Timer zu lange nicht gelaufen
  const g = { ok: true, at: now };
  assert.equal(healthChecks({ garminStatus: g, coachReady: true, coachAuto: { at: now, result: 'error' }, now }).checks.coach.problem, 'error');
  assert.equal(healthChecks({ garminStatus: g, coachReady: true, coachAuto: { at: now - COACH_MAX_AGE, result: 'ok' }, now }).ok, false);
  assert.equal(healthChecks({ garminStatus: g, coachReady: true, coachAuto: null, now }).ok, true); // frisch aufgespielt
});

test('HTTP: /health öffentlich und robust, /alert, Garmin-Warnung, Coach-Timer gemerkt', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gympi-alerts-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const token = 'a'.repeat(40);
  let clock = 50 * H;
  const { server } = await createApp({ dataDir: dir, token, now: () => clock });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // ohne Schlüssel erreichbar, ohne Garmin-Daten: nicht ok
  let h = await (await fetch(base + '/health')).json();
  assert.equal(h.ok, false);
  assert.equal(h.checks.coach.configured, false);
  assert.deepEqual(Object.keys(h).sort(), ['checks', 'ok', 'time', 'version']);

  await fetch(base + '/garmin', { method: 'POST', headers: auth, body: JSON.stringify({ days: [], status: { kind: 'ok' } }) });
  h = await (await fetch(base + '/health')).json();
  assert.equal(h.ok, true);

  // kaputte Statusdatei: /health bleibt erreichbar
  await writeFile(join(dir, 'garmin-status.json'), '{kaputt');
  const res = await fetch(base + '/health');
  assert.equal(res.status, 200);
  assert.equal((await res.json()).checks.garmin.ok, false);

  // abgelaufene Anmeldung -> Warnzustand gemerkt
  await fetch(base + '/garmin', { method: 'POST', headers: auth, body: JSON.stringify({ days: [], status: { kind: 'auth', message: 'x' } }) });
  const alerts = JSON.parse(await readFile(join(dir, 'alerts.json'), 'utf8'));
  assert.equal(alerts.garmin.notifiedAt, clock);

  // systemd-Meldung
  assert.equal((await fetch(base + '/alert', { method: 'POST', body: '{"unit":"gymcoach.service"}' })).status, 401);
  assert.equal((await fetch(base + '/alert', { method: 'POST', headers: auth, body: '{"unit":"rm -rf"}' })).status, 400);
  let a = await (await fetch(base + '/alert', { method: 'POST', headers: auth, body: '{"unit":"gymcoach.service"}' })).json();
  assert.equal(a.notified, true);
  a = await (await fetch(base + '/alert', { method: 'POST', headers: auth, body: '{"unit":"gymcoach.service"}' })).json();
  assert.equal(a.notified, false);

  // Abend-Timer ohne eingerichteten Coach: als Fehler gemerkt (503)
  await fetch(base + '/coach/run', { method: 'POST', headers: auth, body: '{"auto":true}' });
  const state = JSON.parse(await readFile(join(dir, 'coach-state.json'), 'utf8'));
  assert.deepEqual(state.lastAuto, { at: clock, result: 'error' });
});
