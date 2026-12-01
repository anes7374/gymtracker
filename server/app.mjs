// GymTracker-Dienst für den Raspberry Pi: nimmt Gewichte vom iOS-Kurzbefehl an,
// liefert sie an die App und hebt Backups auf. Ohne Abhängigkeiten (nur Node).
//
// /health ist öffentlich (nur ok/nicht ok, für den Wächter auf GitHub).
// Alle anderen Endpunkte brauchen „Authorization: Bearer <TOKEN>“.
// CORS nur für die App-Adresse(n) aus ALLOWED_ORIGINS.

import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { createStore } from './lib/store.mjs';
import { parseWeightInput, mergeWeights, weightsSince, deleteWeights, deletedSince } from './lib/weights.mjs';
import { normalizeGarminDay, mergeGarmin, garminSince, normalizeFetchStatus } from './lib/garmin.mjs';
import { COACH_DEFAULTS, localDay, payloadProblem, storePayload, freshenPayload, askCoach, storeReply, sendTelegram, applyNotes } from './lib/coach.mjs';
import { generateVapidKeys, cleanSubscription, sendPush } from './lib/webpush.mjs';
import { garminAlert, unitAlert, healthChecks } from './lib/alerts.mjs';

export const VERSION = '1.7.1';
const MAX_BODY = 25 * 1024 * 1024; // Backups können ein paar MB groß werden

function tokenOk(header, token) {
  const m = /^Bearer\s+(.+)$/.exec(header || '');
  if (!m || !token) return false;
  const a = Buffer.from(m[1].trim());
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Zu groß'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Erzeugt den HTTP-Server (noch nicht gestartet).
 * options: { dataDir, token, allowedOrigins: [..], now: () => ms, coach, fetchFn, pushSubject }
 * coach (optional): { getClient: async () => Anthropic-Client, system: Prompt-Text,
 *   model?, effort?, telegram?: { token, chatId } }
 * fetchFn: für Push/Telegram (im Test eine Attrappe) · pushSubject: Kontakt-URL für VAPID
 * garminFollowUp: nach „Garmin holen“ so viele ms später noch einmal nachfragen (0 = nie)
 */
export async function createApp({ dataDir, token, allowedOrigins = [], now = () => Date.now(), coach = null, fetchFn = fetch, pushSubject = 'https://anes7374.github.io/gymtracker/', garminFollowUp = 4 * 60000 }) {
  if (!token || token.length < 24) throw new Error('TOKEN fehlt oder ist zu kurz (mind. 24 Zeichen)');
  const store = createStore(dataDir);
  await store.init();

  const send = (res, status, body, headers = {}) => {
    const isText = typeof body === 'string';
    res.writeHead(status, { 'Content-Type': isText ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(isText ? body : JSON.stringify(body));
  };

  const coachReady = !!(coach?.getClient && coach?.system);
  const telegramReady = !!(coach?.telegram?.token && coach?.telegram?.chatId);
  let coachRunning = false;
  const fmtClock = (ts) => { const d = new Date(ts); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

  // --- Web-Push: Schlüssel einmal erzeugen und aufheben
  let vapid = await store.readJSON('vapid.json', null);
  if (!vapid?.publicKey || !vapid?.privateKey) {
    vapid = generateVapidKeys();
    await store.writeJSON('vapid.json', vapid);
  }

  /** Push an alle angemeldeten Geräte. Abgelaufene Abos werden entfernt. Rückgabe: Anzahl zugestellt. */
  async function pushAll(message) {
    const subs = await store.readJSON('push-subs.json', []);
    if (!subs.length) return 0;
    let delivered = 0;
    const keep = [];
    for (const sub of subs) {
      try {
        const r = await sendPush(sub, message, { vapid, subject: pushSubject, fetchFn, now: now() });
        if (r.ok) delivered++;
        if (!r.gone) keep.push(sub);
        if (!r.ok && !r.gone) console.error('Push:', r.status);
      } catch (err) { keep.push(sub); console.error('Push:', err.message); }
    }
    if (keep.length !== subs.length) await store.writeJSON('push-subs.json', keep);
    return delivered;
  }

  /** Benachrichtigen: Push (kurz) und – falls eingerichtet – Telegram (ganzer Text). */
  async function notify({ title, body, telegramText = null, tag = 'coach', url = './#/food' }) {
    const out = { push: 0, telegram: null };
    try { out.push = await pushAll({ title, body, tag, url }); } catch (err) { console.error('Push:', err.message); }
    if (telegramReady && telegramText) {
      try { await sendTelegram({ fetchFn, token: coach.telegram.token, chatId: coach.telegram.chatId, text: telegramText }); out.telegram = true; }
      catch (err) { out.telegram = false; console.error('Telegram:', err.message); }
    }
    return out;
  }

  /** Erste Sätze der Antwort für die Mitteilung (Sperrbildschirm). */
  const teaser = (text, max = 160) => {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length > max ? flat.slice(0, max - 1).replace(/\s+\S*$/, '') + ' …' : flat;
  };

  /** Coach fragen. Rückgabe: { status, body } */
  async function runCoach({ day, force = false, auto = false, notifyUser = true }) {
    if (!coachReady) return { status: 503, body: { error: 'Coach nicht eingerichtet (API-Schlüssel oder Prompt fehlt)' } };
    const replies = await store.readJSON('coach-replies.json', []);
    const existing = replies.find((r) => r.day === day);
    if (existing && !force) return { status: 200, body: { ok: true, cached: true, reply: existing } };
    const payloads = await store.readJSON('coach-payloads.json', {});
    const entry = payloads[day];
    const state = await store.readJSON('coach-state.json', {});
    if (!entry) {
      if (auto && state.remindedDay !== day) {
        const text = 'Heute sind noch keine Daten von der App da. Öffne kurz GymTracker – dann kommt dein Bericht um 23:30 oder sofort über „Coach fragen“.';
        await notify({ title: 'Coach wartet auf deine Daten', body: text, telegramText: text, tag: 'coach-reminder' });
        await store.writeJSON('coach-state.json', { ...state, remindedDay: day });
      }
      return { status: 200, body: { ok: false, reason: 'no-data', message: 'Die App hat für diesen Tag noch keine Daten geschickt.' } };
    }
    if (coachRunning) return { status: 409, body: { error: 'Coach antwortet gerade schon' } };
    coachRunning = true;
    try {
      const payload = freshenPayload(entry.payload, await store.readJSON('garmin.json', []), await store.readJSON('weights.json', []));
      const notes = await store.readJSON('coach-notes.json', []);
      const r = await askCoach({ client: await coach.getClient(), system: coach.system, payload, previous: replies, notes, model: coach.model || COACH_DEFAULTS.model, effort: coach.effort || COACH_DEFAULTS.effort });
      const memo = applyNotes(notes, r, { day, now: now() });
      await store.writeJSON('coach-notes.json', memo.notes);
      const reply = { day, at: now(), payloadAt: entry.at, modus: payload.modus, text: r.text, model: r.model,
        notesAdded: memo.added.map((n) => n.text), notesRemoved: memo.removed,
        tokens: r.usage ? { input: r.usage.input_tokens, output: r.usage.output_tokens } : null };
      await store.writeJSON('coach-replies.json', storeReply(replies, reply));
      if (notifyUser) {
        const week = payload.modus === 'WOCHE';
        const head = `${week ? '📊 Wochenrückblick' : '🏋️ Tagesbericht'} ${payload.wochentag || ''} ${day}`;
        const sent = await notify({
          title: week ? 'Dein Wochenrückblick ist da' : 'Dein Coach-Bericht ist da',
          body: teaser(r.text),
          telegramText: `${head}\n\n${r.text}\n\n— Datenstand der App: ${fmtClock(entry.at)}`,
          tag: 'coach-' + day,
        });
        reply.push = sent.push;
        if (sent.telegram != null) reply.telegram = sent.telegram;
        await store.writeJSON('coach-replies.json', storeReply(replies, reply));
      }
      await store.writeJSON('coach-state.json', { ...state, lastRun: { at: now(), day, ok: true } });
      return { status: 200, body: { ok: true, reply } };
    } catch (err) {
      const message = err.code === 'refusal' ? err.message : `Claude-Anfrage fehlgeschlagen: ${String(err.message || err).slice(0, 200)}`;
      console.error('Coach:', err);
      await store.writeJSON('coach-state.json', { ...state, lastRun: { at: now(), day, ok: false, error: message } });
      if (auto) await notify({ title: 'Coach-Bericht fehlgeschlagen', body: message, telegramText: `⚠️ Coach-Bericht für ${day} fehlgeschlagen: ${message}`, tag: 'coach-error' });
      return { status: 502, body: { error: message } };
    } finally {
      coachRunning = false;
    }
  }

  /** Zustand der Überwachung lesen (kaputte Datei = neu anfangen). */
  const readAlerts = () => store.readJSON('alerts.json', {}).catch(() => ({}));

  /** Öffentlicher Gesundheits-Check – darf nie selbst scheitern. */
  async function health() {
    const safe = (name, fb) => store.readJSON(name, fb).catch(() => fb);
    const c = healthChecks({
      garminStatus: await safe('garmin-status.json', null),
      coachReady,
      coachAuto: (await safe('coach-state.json', {})).lastAuto || null,
      now: now(),
    });
    return { ok: c.ok, version: VERSION, time: now(), checks: c.checks };
  }

  // Garmin rechnet Tageswerte nach dem Sync der Uhr erst ein paar Minuten nach –
  // deshalb nach „Garmin holen“ später automatisch noch einmal abholen.
  let followUpTimer = null;
  function scheduleGarminFollowUp() {
    if (!garminFollowUp) return;
    clearTimeout(followUpTimer);
    followUpTimer = setTimeout(() => {
      store.writeJSON('garmin-refresh.request', { at: now(), followUp: true }).catch((err) => console.error('Garmin-Nachfrage:', err.message));
    }, garminFollowUp);
    followUpTimer.unref?.();
  }

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    const cors = origin && allowedOrigins.includes(origin)
      ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '600' }
      : {};
    const reply = (status, body) => send(res, status, body, cors);
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'OPTIONS') { res.writeHead(cors['Access-Control-Allow-Origin'] ? 204 : 403, cors); res.end(); return; }
      if (url.pathname === '/health') { reply(200, await health()); return; }
      if (!tokenOk(req.headers.authorization, token)) { reply(401, { error: 'Nicht berechtigt' }); return; }

      // Gewicht vom Kurzbefehl
      if (req.method === 'POST' && url.pathname === '/weight') {
        const raw = await readBody(req, 1024 * 1024);
        let body = raw;
        if ((req.headers['content-type'] || '').includes('json')) {
          try { body = JSON.parse(raw); } catch { reply(400, { error: 'Ungültiges JSON' }); return; }
        }
        const { entries, skipped } = parseWeightInput(body, { now: now() });
        const current = await store.readJSON('weights.json', []);
        const deleted = await store.readJSON('weights-deleted.json', []);
        const { all, added, changed, ignored } = mergeWeights(current, entries, { now: now(), deleted });
        if (added || changed) await store.writeJSON('weights.json', all);
        await store.writeJSON('weight-last-post.json', { at: now(), received: entries.length, added, changed, skipped, ignored });
        reply(200, { ok: true, received: entries.length, added, changed, skipped, ignored });
        return;
      }

      // Gewichte für die App
      if (req.method === 'GET' && url.pathname === '/weights') {
        const since = Number(url.searchParams.get('since')) || 0;
        const all = await store.readJSON('weights.json', []);
        const deleted = await store.readJSON('weights-deleted.json', []);
        reply(200, { now: now(), entries: weightsSince(all, since), deleted: deletedSince(deleted, since) });
        return;
      }

      // Messungen löschen (z. B. fremde Person auf der Waage)
      if (req.method === 'POST' && url.pathname === '/weights/delete') {
        let body;
        try { body = JSON.parse(await readBody(req, 256 * 1024)); } catch { reply(400, { error: 'Ungültiges JSON' }); return; }
        if (!Array.isArray(body?.ids) || !body.ids.length) { reply(400, { error: 'ids fehlen' }); return; }
        const r = deleteWeights(await store.readJSON('weights.json', []), body.ids, await store.readJSON('weights-deleted.json', []), { now: now() });
        await store.writeJSON('weights.json', r.all);
        await store.writeJSON('weights-deleted.json', r.deleted);
        reply(200, { ok: true, removed: r.removed });
        return;
      }

      // Garmin-Tageswerte vom Abholskript (läuft auf dem Pi selbst)
      if (req.method === 'POST' && url.pathname === '/garmin') {
        let body;
        try { body = JSON.parse(await readBody(req, 2 * 1024 * 1024)); } catch { reply(400, { error: 'Ungültiges JSON' }); return; }
        const days = (Array.isArray(body?.days) ? body.days : []).map(normalizeGarminDay).filter(Boolean);
        let added = 0;
        let changed = 0;
        if (days.length) {
          const r = mergeGarmin(await store.readJSON('garmin.json', []), days, { now: now() });
          ({ added, changed } = r);
          if (added || changed) await store.writeJSON('garmin.json', r.all);
        }
        if (body?.status) {
          const status = normalizeFetchStatus(body.status, now());
          await store.writeJSON('garmin-status.json', status);
          // Bei länger anhaltenden Problemen selbst per Push melden
          const alerts = await readAlerts();
          const a = garminAlert(alerts.garmin, status, now());
          await store.writeJSON('alerts.json', { ...alerts, garmin: a.state });
          if (a.alert) await notify({ ...a.alert, tag: 'alert-garmin', url: './#/settings' });
        }
        reply(200, { ok: true, received: days.length, added, changed });
        return;
      }

      // Sofort bei Garmin nachfragen lassen: schreibt eine Anforderungs-Datei,
      // auf die systemd (gymgarmin-refresh.path) mit einem Abholen reagiert.
      // minAge: nicht öfter als so (ms) – schont Garmin (mind. 60 s).
      if (req.method === 'POST' && url.pathname === '/garmin/refresh') {
        let body = {};
        const raw = await readBody(req, 4096);
        if (raw.trim()) { try { body = JSON.parse(raw); } catch { reply(400, { error: 'Ungültiges JSON' }); return; } }
        const minAge = Math.max(60000, Number(body.minAge) || 60000);
        const status = await store.readJSON('garmin-status.json', null);
        // Kaputte Anforderungs-Datei (z. B. von Hand geändert) einfach überschreiben
        const last = await store.readJSON('garmin-refresh.request', null).catch(() => null);
        const lastAt = Math.max(status?.at || 0, last?.at || 0);
        if (now() - lastAt < minAge) { reply(200, { ok: true, requested: false, statusAt: status?.at || 0 }); return; }
        await store.writeJSON('garmin-refresh.request', { at: now() });
        scheduleGarminFollowUp();
        reply(200, { ok: true, requested: true, statusAt: status?.at || 0 });
        return;
      }

      // Garmin-Tageswerte für die App
      if (req.method === 'GET' && url.pathname === '/garmin') {
        const since = Number(url.searchParams.get('since')) || 0;
        const all = await store.readJSON('garmin.json', []);
        reply(200, { now: now(), days: garminSince(all, since), status: await store.readJSON('garmin-status.json', null) });
        return;
      }

      // Coach: Datenpaket der App (wird bei jeder Änderung bzw. beim Verlassen der App geschickt)
      if (req.method === 'POST' && url.pathname === '/coach/payload') {
        let body;
        try { body = JSON.parse(await readBody(req, 512 * 1024)); } catch { reply(400, { error: 'Ungültiges JSON' }); return; }
        const problem = payloadProblem(body?.payload);
        if (problem) { reply(400, { error: problem }); return; }
        await store.writeJSON('coach-payloads.json', storePayload(await store.readJSON('coach-payloads.json', {}), body.payload, now()));
        reply(200, { ok: true, day: body.payload.datum });
        return;
      }

      // Coach fragen (Timer am Abend: auto=true; App-Knopf: force=true)
      if (req.method === 'POST' && url.pathname === '/coach/run') {
        let body = {};
        const raw = await readBody(req, 16 * 1024);
        if (raw.trim()) { try { body = JSON.parse(raw); } catch { reply(400, { error: 'Ungültiges JSON' }); return; } }
        const day = /^\d{4}-\d{2}-\d{2}$/.test(body.day || '') ? body.day : localDay(now());
        const r = await runCoach({ day, force: !!body.force, auto: !!body.auto, notifyUser: body.notify !== false && body.telegram !== false });
        if (body.auto) {
          // Für den Wächter: lief der Abend-Timer, und ging es gut? (keine Daten ist kein Fehler)
          const state = await store.readJSON('coach-state.json', {}).catch(() => ({}));
          await store.writeJSON('coach-state.json', { ...state, lastAuto: { at: now(), result: r.status >= 500 ? 'error' : 'ok' } });
        }
        reply(r.status, r.body);
        return;
      }

      // Letzte Coach-Antworten für die App
      if (req.method === 'GET' && url.pathname === '/coach/latest') {
        const replies = await store.readJSON('coach-replies.json', []);
        const state = await store.readJSON('coach-state.json', {});
        reply(200, { now: now(), configured: coachReady, telegram: telegramReady, pushDevices: (await store.readJSON('push-subs.json', [])).length, replies: replies.slice(-7), notes: await store.readJSON('coach-notes.json', []), lastRun: state.lastRun || null });
        return;
      }

      // Merkliste des Coachs: ansehen, einzelne Notiz löschen
      if (req.method === 'GET' && url.pathname === '/coach/notes') { reply(200, { notes: await store.readJSON('coach-notes.json', []) }); return; }
      if (req.method === 'POST' && url.pathname === '/coach/notes/delete') {
        let body;
        try { body = JSON.parse(await readBody(req, 4096)); } catch { reply(400, { error: 'Ungültiges JSON' }); return; }
        const notes = await store.readJSON('coach-notes.json', []);
        const next = notes.filter((n) => n.id !== body?.id);
        await store.writeJSON('coach-notes.json', next);
        reply(200, { ok: true, removed: notes.length - next.length, notes: next });
        return;
      }

      // Meldung von systemd, wenn ein Dienst fehlschlägt (gymalert@.service)
      if (req.method === 'POST' && url.pathname === '/alert') {
        let body;
        try { body = JSON.parse(await readBody(req, 4096)); } catch { reply(400, { error: 'Ungültiges JSON' }); return; }
        const alerts = await readAlerts();
        const a = unitAlert(alerts.units, String(body?.unit || ''), now());
        if (a.unknown) { reply(400, { error: 'Unbekannter Dienst' }); return; }
        await store.writeJSON('alerts.json', { ...alerts, units: a.state });
        const sent = a.alert ? await notify({ ...a.alert, telegramText: a.alert.body, tag: 'alert-' + body.unit, url: './#/settings' }) : null;
        reply(200, { ok: true, notified: !!a.alert, push: sent?.push ?? 0 });
        return;
      }

      // Push: öffentlicher Schlüssel, Gerät an- und abmelden, Test
      if (req.method === 'GET' && url.pathname === '/push/key') { reply(200, { publicKey: vapid.publicKey }); return; }
      if (req.method === 'POST' && ['/push/subscribe', '/push/unsubscribe', '/push/test'].includes(url.pathname)) {
        let body = {};
        const raw = await readBody(req, 16 * 1024);
        if (raw.trim()) { try { body = JSON.parse(raw); } catch { reply(400, { error: 'Ungültiges JSON' }); return; } }
        const subs = await store.readJSON('push-subs.json', []);
        if (url.pathname === '/push/subscribe') {
          const sub = cleanSubscription(body.subscription);
          if (!sub) { reply(400, { error: 'Ungültiges Push-Abo' }); return; }
          const next = [...subs.filter((x) => x.endpoint !== sub.endpoint), { ...sub, at: now() }].slice(-5);
          await store.writeJSON('push-subs.json', next);
          reply(200, { ok: true, devices: next.length });
          return;
        }
        if (url.pathname === '/push/unsubscribe') {
          const next = subs.filter((x) => x.endpoint !== body.endpoint);
          await store.writeJSON('push-subs.json', next);
          reply(200, { ok: true, devices: next.length });
          return;
        }
        const delivered = await pushAll({ title: 'GymTracker', body: 'Test: Benachrichtigungen vom Pi funktionieren ✓', tag: 'test', url: './#/food' });
        reply(200, { ok: delivered > 0, delivered, devices: subs.length });
        return;
      }

      // Backup der App
      if (req.method === 'POST' && url.pathname === '/backup') {
        const raw = await readBody(req);
        let parsed;
        try { parsed = JSON.parse(raw); } catch { reply(400, { error: 'Ungültiges JSON' }); return; }
        if (parsed?.format !== 'gymtracker-backup' || !parsed.data) { reply(400, { error: 'Kein GymTracker-Backup' }); return; }
        const name = await store.saveBackup(raw, now());
        reply(200, { ok: true, name, size: raw.length });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/backup/latest') {
        const b = await store.latestBackup();
        if (!b) { reply(404, { error: 'Noch kein Backup' }); return; }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${b.name}"`, 'Cache-Control': 'no-store', ...cors });
        res.end(b.text);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/status') {
        const weights = await store.readJSON('weights.json', []);
        reply(200, {
          version: VERSION,
          weights: weights.length,
          lastWeight: weights.length ? weights[weights.length - 1] : null,
          lastWeightPost: await store.readJSON('weight-last-post.json', null),
          garminDays: (await store.readJSON('garmin.json', [])).length,
          garmin: await store.readJSON('garmin-status.json', null),
          coach: { configured: coachReady, telegram: telegramReady, pushDevices: (await store.readJSON('push-subs.json', [])).length, lastRun: (await store.readJSON('coach-state.json', {})).lastRun || null },
          backups: (await store.listBackups()).slice(-5),
        });
        return;
      }
      reply(404, { error: 'Unbekannt' });
    } catch (err) {
      reply(err.status || 500, { error: err.status ? err.message : 'Interner Fehler' });
      if (!err.status) console.error(err);
    }
  });
  server.on('close', () => clearTimeout(followUpTimer));
  return { server, store };
}
