// GymTracker-Dienst für den Raspberry Pi: nimmt Gewichte vom iOS-Kurzbefehl an,
// liefert sie an die App und hebt Backups auf. Ohne Abhängigkeiten (nur Node).
//
// Alle Endpunkte außer /health brauchen „Authorization: Bearer <TOKEN>“.
// CORS nur für die App-Adresse(n) aus ALLOWED_ORIGINS.

import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { createStore } from './lib/store.mjs';
import { parseWeightInput, mergeWeights, weightsSince, deleteWeights, deletedSince } from './lib/weights.mjs';
import { normalizeGarminDay, mergeGarmin, garminSince, normalizeFetchStatus } from './lib/garmin.mjs';

export const VERSION = '1.2.0';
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
 * options: { dataDir, token, allowedOrigins: [..], now: () => ms }
 */
export async function createApp({ dataDir, token, allowedOrigins = [], now = () => Date.now() }) {
  if (!token || token.length < 24) throw new Error('TOKEN fehlt oder ist zu kurz (mind. 24 Zeichen)');
  const store = createStore(dataDir);
  await store.init();

  const send = (res, status, body, headers = {}) => {
    const isText = typeof body === 'string';
    res.writeHead(status, { 'Content-Type': isText ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(isText ? body : JSON.stringify(body));
  };

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    const cors = origin && allowedOrigins.includes(origin)
      ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '600' }
      : {};
    const reply = (status, body) => send(res, status, body, cors);
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'OPTIONS') { res.writeHead(cors['Access-Control-Allow-Origin'] ? 204 : 403, cors); res.end(); return; }
      if (url.pathname === '/health') { reply(200, { ok: true, version: VERSION, time: now() }); return; }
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
        if (body?.status) await store.writeJSON('garmin-status.json', normalizeFetchStatus(body.status, now()));
        reply(200, { ok: true, received: days.length, added, changed });
        return;
      }

      // Garmin-Tageswerte für die App
      if (req.method === 'GET' && url.pathname === '/garmin') {
        const since = Number(url.searchParams.get('since')) || 0;
        const all = await store.readJSON('garmin.json', []);
        reply(200, { now: now(), days: garminSince(all, since), status: await store.readJSON('garmin-status.json', null) });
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
  return { server, store };
}
