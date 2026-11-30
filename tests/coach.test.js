// Tests: KI-Coach auf dem Pi (ohne Netz – Claude und Telegram sind Attrappen).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { payloadProblem, storePayload, freshenPayload, buildUserMessage, askCoach, storeReply, splitTelegram, sendTelegram, localDay, KEEP_PAYLOAD_DAYS, parseCoachOutput, applyNotes, COACH_SCHEMA, NOTES_MAX } from '../server/lib/coach.mjs';
import { createApp } from '../server/app.mjs';

const P = (datum = '2026-12-01', extra = {}) => ({
  modus: 'TAG', datum, wochentag: 'Dienstag',
  schlaf: { score: 80, schritte: 4000, aktive_kcal: 200, stress_schnitt: 25 },
  letzte_7_tage: [{ datum, schritte: 4000 }],
  ...extra,
});

function fakeClient(text = 'Gut gemacht. Morgen: 190 g Protein.', { stop = 'end_turn' } = {}) {
  const calls = [];
  return {
    calls,
    beta: { messages: { create: async (req) => { calls.push(req); return { model: req.model, stop_reason: stop, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }], usage: { input_tokens: 900, output_tokens: 120 } }; } } },
  };
}

function fakeTelegram() {
  const sent = [];
  const fn = async (url, opts) => { sent.push({ url, body: JSON.parse(opts.body) }); return { ok: true, status: 200 }; };
  return { sent, fn };
}

test('payloadProblem', () => {
  assert.equal(payloadProblem(P()), null);
  assert.equal(payloadProblem(null), 'Kein Datenpaket');
  assert.equal(payloadProblem({ ...P(), datum: '1.12.' }), 'Datum fehlt');
  assert.equal(payloadProblem({ ...P(), modus: 'X' }), 'Modus fehlt');
  assert.equal(payloadProblem({ ...P(), gross: 'x'.repeat(400 * 1024) }), 'Datenpaket zu groß');
});

test('storePayload: je Tag das neueste, alte Tage fallen weg', () => {
  let m = {};
  for (let i = 1; i <= KEEP_PAYLOAD_DAYS + 3; i++) m = storePayload(m, P(`2026-11-${String(i).padStart(2, '0')}`), i);
  assert.equal(Object.keys(m).length, KEEP_PAYLOAD_DAYS);
  assert.ok(!m['2026-11-01']);
  m = storePayload(m, P('2026-11-24', { neu: true }), 99);
  assert.equal(m['2026-11-24'].at, 99);
  assert.equal(m['2026-11-24'].payload.neu, true);
});

test('freshenPayload: Garmin- und Gewichtswerte vom Pi, Original bleibt unverändert', () => {
  const p = P();
  p.bulk = { gewicht_heute_kg: null };
  p.letzte_7_tage = [{ datum: '2026-11-30', gewicht_kg: 90.9, schritte: 9000 }, { datum: '2026-12-01', gewicht_kg: null, schritte: 4000 }];
  const garmin = [
    { day: '2026-12-01', steps: 7600, stepGoal: 7400, activeKcal: 400, stress: 30, restingHr: 48,
      sleep: { minutes: 315, score: 71, quality: 'FAIR', start: '00:51', end: '06:13', deep: 63, rem: 28, awake: 7 },
      hrv: { lastNight: 81, status: 'BALANCED' }, bodyBattery: { wake: 94, high: 98 } },
    { day: '2026-11-30', sleep: { minutes: 576, score: 93 }, restingHr: 45, steps: 7738 },
  ];
  // Gewichte vom Kurzbefehl (lokale Zeit): am 1.12. zwei Messungen – die frühere zählt
  const weights = [
    { date: new Date(2026, 11, 1, 7, 5).getTime(), bodyweight: 90.53 },
    { date: new Date(2026, 11, 1, 19, 0).getTime(), bodyweight: 91.4 },
    { date: new Date(2026, 10, 30, 7, 0).getTime(), bodyweight: 88 },
  ];
  const f = freshenPayload(p, garmin, weights);
  assert.equal(f.schlaf.schritte, 7600);
  assert.equal(f.schlaf.score, 71);
  assert.equal(f.schlaf.dauer_h, 5.3);
  assert.equal(f.schlaf.qualitaet, 'mittel');
  assert.equal(f.schlaf.hrv_status, 'ausgeglichen');
  assert.equal(f.schlaf.ruhepuls, 48);
  assert.equal(f.schlaf.body_battery_morgens, 94);
  assert.deepEqual(f.letzte_7_tage.map((d) => [d.datum, d.schritte, d.schlaf_score ?? null, d.gewicht_kg]),
    [['2026-11-30', 7738, 93, 90.9], ['2026-12-01', 7600, 71, 90.5]]); // vorhandenes Gewicht der App bleibt
  assert.equal(f.bulk.gewicht_heute_kg, 90.5);
  assert.equal(p.schlaf.schritte, 4000);           // Original unverändert
  assert.equal(p.bulk.gewicht_heute_kg, null);
  // App hatte noch gar keinen Schlaf -> wird aus den Pi-Daten gebaut
  assert.equal(freshenPayload({ ...P(), schlaf: null }, garmin).schlaf.score, 71);
  // Nichts auf dem Pi -> Daten der App bleiben
  assert.deepEqual(freshenPayload(P(), [], []), P());
});

test('buildUserMessage: Daten + höchstens 3 frühere Antworten, keine vom selben Tag', () => {
  const prev = ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01'].map((day) => ({ day, text: 'Antwort ' + day }));
  const msg = buildUserMessage(P(), prev);
  assert.match(msg, /Dienstag 2026-12-01/);
  assert.match(msg, /Tagesbericht/);
  assert.doesNotMatch(msg, /Antwort 2026-11-27/);
  assert.match(msg, /Antwort 2026-11-30/);
  assert.doesNotMatch(msg, /Antwort 2026-12-01/);
  assert.match(msg, /"datum":"2026-12-01"/);
  assert.match(buildUserMessage(P('2026-12-06', { modus: 'WOCHE' })), /Wochenrückblick/);
});

test('askCoach: Anfrage an Claude, Text heraus, Ablehnung als Fehler', async () => {
  const c = fakeClient();
  const r = await askCoach({ client: c, system: 'Du bist Coach.', payload: P() });
  assert.equal(r.text, 'Gut gemacht. Morgen: 190 g Protein.');
  const req = c.calls[0];
  assert.equal(req.model, 'claude-sonnet-5-5');
  assert.equal(req.system, 'Du bist Coach.');
  assert.deepEqual(req.output_config, { effort: 'low', format: { type: 'json_schema', schema: COACH_SCHEMA } });
  assert.equal(req.fallbacks, 'default');
  assert.deepEqual(req.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(req.thinking, undefined);
  await assert.rejects(askCoach({ client: fakeClient('x', { stop: 'refusal' }), system: 's', payload: P() }), { code: 'refusal' });
  await assert.rejects(askCoach({ client: fakeClient('   '), system: 's', payload: P() }), { code: 'empty' });
});

test('storeReply und splitTelegram', () => {
  let list = storeReply([], { day: '2026-12-01', text: 'a' });
  list = storeReply(list, { day: '2026-11-30', text: 'b' });
  list = storeReply(list, { day: '2026-12-01', text: 'c' });
  assert.deepEqual(list.map((r) => r.day + r.text), ['2026-11-30b', '2026-12-01c']);
  const long = Array.from({ length: 30 }, (_, i) => `Absatz ${i} ` + 'x'.repeat(200)).join('\n\n');
  const parts = splitTelegram(long, 1000);
  assert.ok(parts.every((p) => p.length <= 1000));
  assert.equal(parts.join('\n\n'), long);
  assert.deepEqual(splitTelegram('kurz'), ['kurz']);
});

test('sendTelegram: reiner Text an den Chat, Fehler werden gemeldet', async () => {
  const t = fakeTelegram();
  await sendTelegram({ fetchFn: t.fn, token: 'T', chatId: 42, text: 'Hallo' });
  assert.equal(t.sent[0].url, 'https://api.telegram.org/botT/sendMessage');
  assert.deepEqual(t.sent[0].body, { chat_id: 42, text: 'Hallo', disable_web_page_preview: true });
  await assert.rejects(sendTelegram({ fetchFn: async () => ({ ok: false, status: 401 }), token: 'T', chatId: 1, text: 'x' }), { code: 'telegram' });
});

async function startApp(t, coach, fetchFn = fetch) {
  const dir = await mkdtemp(join(tmpdir(), 'gympi-coach-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const token = 'z'.repeat(40);
  const clock = { now: new Date(2026, 11, 1, 21, 45).getTime() };
  const { server } = await createApp({ dataDir: dir, token, now: () => clock.now, coach, fetchFn });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const post = async (path, body) => { const r = await fetch(base + path, { method: 'POST', headers: auth, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const get = async (path) => (await fetch(base + path, { headers: auth })).json();
  return { post, get, clock };
}

test('HTTP: ohne Einrichtung 503, Daten annehmen geht trotzdem', async (t) => {
  const { post, get } = await startApp(t, null);
  assert.equal((await post('/coach/payload', { payload: P() })).status, 200);
  assert.equal((await post('/coach/payload', { payload: { datum: 'x' } })).status, 400);
  assert.equal((await post('/coach/run', {})).status, 503);
  const latest = await get('/coach/latest');
  assert.equal(latest.configured, false);
  assert.deepEqual(latest.replies, []);
});

test('HTTP: Abendlauf – Erinnerung ohne Daten, dann Bericht, kein doppelter Lauf, Telegram', async (t) => {
  const client = fakeClient();
  const tg = fakeTelegram();
  const { post, get, clock } = await startApp(t, { system: 'Coach', getClient: async () => client, telegram: { token: 'T', chatId: 7 } }, tg.fn);

  // 21:45 – noch keine Daten: einmal erinnern
  let r = await post('/coach/run', { auto: true });
  assert.equal(r.body.reason, 'no-data');
  await post('/coach/run', { auto: true });
  assert.equal(tg.sent.length, 1);
  assert.match(tg.sent[0].body.text, /noch keine Daten/);

  // App schickt Daten, 23:30 – Bericht
  clock.now += 3600000;
  await post('/coach/payload', { payload: P() });
  clock.now += 1800000;
  r = await post('/coach/run', { auto: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.reply.day, '2026-12-01');
  assert.equal(r.body.reply.telegram, true);
  assert.deepEqual(r.body.reply.tokens, { input: 900, output: 120 });
  assert.match(tg.sent[1].body.text, /^🏋️ Tagesbericht Dienstag 2026-12-01\n\nGut gemacht/);
  assert.match(tg.sent[1].body.text, /Datenstand der App: 22:45/);

  // Nochmal ohne force: vorhandene Antwort, kein zweiter Aufruf
  r = await post('/coach/run', { auto: true });
  assert.equal(r.body.cached, true);
  assert.equal(client.calls.length, 1);
  // Knopf in der App: force, ohne Telegram
  r = await post('/coach/run', { day: '2026-12-01', force: true, notify: false });
  assert.equal(client.calls.length, 2);
  assert.equal(tg.sent.length, 2);

  const latest = await get('/coach/latest');
  assert.equal(latest.configured, true);
  assert.equal(latest.telegram, true);
  assert.equal(latest.replies.length, 1);
  assert.equal(latest.lastRun.ok, true);
  assert.equal(localDay(clock.now), '2026-12-01');
});

test('HTTP: Fehler von Claude -> 502, Meldung per Telegram beim Abendlauf', async (t) => {
  const tg = fakeTelegram();
  const broken = { beta: { messages: { create: async () => { throw new Error('overloaded'); } } } };
  const { post, get } = await startApp(t, { system: 'Coach', getClient: async () => broken, telegram: { token: 'T', chatId: 7 } }, tg.fn);
  await post('/coach/payload', { payload: P() });
  const r = await post('/coach/run', { auto: true });
  assert.equal(r.status, 502);
  assert.match(r.body.error, /overloaded/);
  assert.match(tg.sent[0].body.text, /fehlgeschlagen/);
  assert.equal((await get('/coach/latest')).lastRun.ok, false);
});

test('HTTP: Push – Gerät anmelden, Bericht als Mitteilung, abgelaufenes Abo verschwindet', async (t) => {
  const pushed = [];
  let status = 201;
  const fetchFn = async (url, opts) => { pushed.push({ url, opts }); return { ok: status < 300, status }; };
  const { post, get } = await startApp(t, { system: 'Coach', getClient: async () => fakeClient('Stark heute! '.repeat(30)) }, fetchFn);
  const key = await get('/push/key');
  assert.equal(Buffer.from(key.publicKey, 'base64url').length, 65);
  const subscription = { endpoint: 'https://web.push.apple.com/QX123', keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' } };
  assert.equal((await post('/push/subscribe', { subscription: { ...subscription, endpoint: 'https://evil.example/x' } })).status, 400);
  assert.equal((await post('/push/subscribe', { subscription })).body.devices, 1);
  assert.equal((await post('/push/subscribe', { subscription })).body.devices, 1); // doppelt = einmal

  assert.equal((await post('/push/test', {})).body.delivered, 1);
  await post('/coach/payload', { payload: P() });
  const r = await post('/coach/run', { auto: true });
  assert.equal(r.body.reply.push, 1);
  assert.equal(r.body.reply.telegram, undefined); // Telegram nicht eingerichtet
  assert.equal(pushed.length, 2);
  assert.equal(pushed[1].url, subscription.endpoint);
  assert.match(pushed[1].opts.headers.Authorization, /^vapid t=.+, k=/);
  assert.equal((await get('/coach/latest')).pushDevices, 1);

  status = 410; // Gerät hat Benachrichtigungen abgeschaltet
  await post('/push/test', {});
  assert.equal((await get('/coach/latest')).pushDevices, 0);
});


test('parseCoachOutput: JSON mit Bericht und Notizen, sonst ganzer Text als Bericht', () => {
  assert.deepEqual(parseCoachOutput(JSON.stringify({ bericht: ' Gut. ', merken: ['Knie empfindlich', ' ', 3], erledigt: ['n1'] })),
    { bericht: 'Gut.', merken: ['Knie empfindlich'], erledigt: ['n1'] });
  assert.deepEqual(parseCoachOutput('Einfach Text'), { bericht: 'Einfach Text', merken: [], erledigt: [] });
  assert.deepEqual(parseCoachOutput('{"anders":1}'), { bericht: '{"anders":1}', merken: [], erledigt: [] });
});

test('applyNotes: Neues dazu, Erledigtes raus, keine Doppelten, höchstens 2 pro Bericht und 15 insgesamt', () => {
  let r = applyNotes([], { merken: ['Knie seit 3.12. empfindlich', 'knie seit 3.12. EMPFINDLICH', 'Dritte'], erledigt: [] }, { day: '2026-12-03', now: 1 });
  assert.deepEqual(r.notes.map((n) => [n.id, n.text]), [['n1', 'Knie seit 3.12. empfindlich']]);
  r = applyNotes(r.notes, { merken: ['Schläft am Wochenende spät'], erledigt: ['n1', 'gibts-nicht'] }, { day: '2026-12-05', now: 2 });
  assert.deepEqual(r.notes.map((n) => [n.id, n.day, n.text]), [['n2', '2026-12-05', 'Schläft am Wochenende spät']]);
  assert.equal(r.removed, 1);
  // IDs laufen weiter, auch wenn alte gelöscht wurden
  r = applyNotes(r.notes, { merken: ['Neu'] }, { day: '2026-12-06' });
  assert.equal(r.notes[1].id, 'n3');
  let many = [];
  for (let i = 0; i < 20; i++) many = applyNotes(many, { merken: ['Notiz ' + i] }, { day: '2026-12-01' }).notes;
  assert.equal(many.length, NOTES_MAX);
  assert.equal(many[0].text, 'Notiz 5');
  assert.equal(applyNotes([], { merken: ['x'.repeat(500)] }, { day: 'd' }).notes[0].text.length, 200);
});

test('buildUserMessage: Merkliste mit IDs, leer wird gesagt', () => {
  assert.match(buildUserMessage(P(), [], [{ id: 'n4', day: '2026-11-28', text: 'Knie empfindlich' }]), /- \[n4\] 2026-11-28: Knie empfindlich/);
  assert.match(buildUserMessage(P()), /Merkliste ist noch leer/);
});

test('HTTP: Merkliste – Coach schreibt Notizen, nächster Bericht bekommt sie, Löschen geht', async (t) => {
  const answers = [
    { bericht: 'Tag 1', merken: ['Knie seit 1.12. empfindlich'], erledigt: [] },
    { bericht: 'Tag 2', merken: [], erledigt: ['n1'] },
  ];
  const calls = [];
  const client = { beta: { messages: { create: async (req) => { calls.push(req); return { model: req.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answers[calls.length - 1]) }] }; } } } };
  const { post, get, clock } = await startApp(t, { system: 'Coach', getClient: async () => client });
  await post('/coach/payload', { payload: P('2026-12-01') });
  let r = await post('/coach/run', { day: '2026-12-01' });
  assert.equal(r.body.reply.text, 'Tag 1');
  assert.deepEqual(r.body.reply.notesAdded, ['Knie seit 1.12. empfindlich']);
  assert.deepEqual((await get('/coach/latest')).notes.map((n) => n.text), ['Knie seit 1.12. empfindlich']);

  clock.now += 86400000;
  await post('/coach/payload', { payload: P('2026-12-02') });
  r = await post('/coach/run', { day: '2026-12-02' });
  assert.match(calls[1].messages[0].content, /\[n1\] 2026-12-01: Knie seit 1\.12\. empfindlich/);
  assert.match(calls[1].messages[0].content, /--- 2026-12-01 ---\nTag 1/);
  assert.equal(r.body.reply.notesRemoved, 1);
  assert.deepEqual((await get('/coach/notes')).notes, []);

  // Löschen von Hand
  assert.equal((await post('/coach/notes/delete', { id: 'gibts-nicht' })).body.removed, 0);
});

test('askCoach: Ausweichmodelle nur bei Modellen, die sie kennen (nicht bei Haiku)', async () => {
  const c = fakeClient(JSON.stringify({ bericht: 'ok', merken: [], erledigt: [] }));
  await askCoach({ client: c, system: 's', payload: P(), model: 'claude-haiku-5-5', effort: 'low' });
  await askCoach({ client: c, system: 's', payload: P(), model: 'claude-sonnet-5-5' });
  assert.equal(c.calls[0].fallbacks, undefined);
  assert.equal(c.calls[0].betas, undefined);
  assert.equal(c.calls[0].output_config.effort, 'low');
  assert.equal(c.calls[1].fallbacks, 'default');
});
