// Verbindung zum Raspberry Pi: Gewichte aus Apple Health und Garmin-Tageswerte
// abholen, Backups senden.
// Adresse und Schlüssel liegen im meta-Speicher (NICHT im Backup – der Schlüssel
// soll nicht mit einer Backup-Datei herumwandern).

import * as repo from './repo.js';
import { refresh, currentPath } from './router.js';
import { toast } from './ui/dom.js';
import { DEFAULT_PI_URL, SYNC_INTERVAL, normalizePiUrl, weightsToMeasurements, backupDue } from './lib/pi-sync.js';
import { createBackup, serializeBackup } from './lib/backup.js';
import { pushCoachPayload, syncCoachReplies } from './coach.js';
import { refreshPushRegistration } from './push.js';

/** { url, token } oder null, wenn nicht eingerichtet. */
export async function piConfig() {
  const url = normalizePiUrl(await repo.getMeta('piUrl', DEFAULT_PI_URL));
  const token = await repo.getMeta('piToken', '');
  return url && token ? { url, token } : null;
}

export async function savePiConfig({ url, token }) {
  const u = normalizePiUrl(url);
  if (!u) throw new Error('Bitte eine https-Adresse eingeben.');
  await repo.setMeta('piUrl', u);
  if (token != null) await repo.setMeta('piToken', String(token).trim());
}

async function call(cfg, path, { method = 'GET', body = null, timeout = 20000, keepalive = false } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(cfg.url + path, {
      method, body, signal: ctrl.signal, keepalive,
      headers: { Authorization: `Bearer ${cfg.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    });
    if (res.status === 401) throw Object.assign(new Error('Schlüssel falsch'), { code: 'auth' });
    if (!res.ok) throw new Error(`Pi antwortet mit ${res.status}`);
    return res.json();
  } catch (err) {
    if (err.name === 'AbortError') throw Object.assign(new Error('Pi antwortet nicht (Zeitüberschreitung)'), { code: 'offline' });
    if (err instanceof TypeError) throw Object.assign(new Error(navigator.onLine === false ? 'Keine Internetverbindung' : 'Pi nicht erreichbar'), { code: 'offline' });
    throw err;
  } finally {
    clearTimeout(t);
  }
}

/** Anfrage an den Pi mit gespeicherter Adresse und Schlüssel (für andere Module). */
export async function piCall(path, opts) {
  const cfg = await piConfig();
  if (!cfg) throw new Error('Pi noch nicht eingerichtet');
  return call(cfg, path, opts);
}

/** Verbindung prüfen: Status des Pi. */
export async function piStatus() {
  const cfg = await piConfig();
  if (!cfg) throw new Error('Noch nicht eingerichtet');
  return call(cfg, '/status');
}

/** Neue Gewichte vom Pi holen und speichern. Rückgabe: Anzahl neu/geändert. */
export async function syncWeights() {
  const cfg = await piConfig();
  if (!cfg) return 0;
  const since = await repo.getMeta('piWeightsSince', 0);
  const data = await call(cfg, `/weights?since=${since}`);
  // Auf dem Pi gelöschte Messungen (z. B. jemand anderes auf der Waage) auch hier entfernen
  const removed = Array.isArray(data.deleted) && data.deleted.length ? await repo.deleteMeasurements(data.deleted.filter((id) => typeof id === 'string')) : 0;
  const gone = new Set(data.deleted || []);
  const { put } = weightsToMeasurements((data.entries || []).filter((e) => !gone.has(e.id)), await repo.measurements());
  if (put.length) await repo.saveMeasurements(put);
  await repo.setMeta('piWeightsSince', data.now);
  await repo.setMeta('piLastSync', Date.now());
  return put.length;
}

/**
 * Garmin-Tageswerte (Schlaf, HRV, Ruhepuls, Schritte) vom Pi holen.
 * Rückgabe: { count, status } – status = Meldung des Abholskripts (z. B. Anmeldung abgelaufen).
 */
export async function syncGarmin({ refresh = false, wait = false, minAge = 60000 } = {}) {
  const cfg = await piConfig();
  if (!cfg) return { count: 0, status: null };
  if (refresh) {
    // Pi soll sofort bei Garmin nachfragen; mit wait warten, bis er fertig ist (max. 45 s).
    // Klappt das Nachfragen nicht, trotzdem den vorhandenen Stand vom Pi holen.
    let r = { requested: false };
    try { r = await call(cfg, '/garmin/refresh', { method: 'POST', body: JSON.stringify({ minAge }) }); } catch { /* weiter */ }
    if (r.requested && wait) {
      for (let i = 0; i < 15; i++) {
        await new Promise((res) => setTimeout(res, 3000));
        const st = await call(cfg, '/garmin?since=' + Date.now());
        if ((st.status?.at || 0) > r.statusAt) break;
      }
    }
  }
  const since = await repo.getMeta('piGarminSince', 0);
  const data = await call(cfg, `/garmin?since=${since}`);
  const days = (data.days || []).filter((d) => d && /^\d{4}-\d{2}-\d{2}$/.test(d.day));
  if (days.length) await repo.saveGarminDays(days);
  await repo.setMeta('piGarminSince', data.now);
  await repo.setMeta('piGarminStatus', data.status || null);
  return { count: days.length, status: data.status || null };
}

/** Komplettes Backup an den Pi senden. */
export async function backupToPi() {
  const cfg = await piConfig();
  if (!cfg) throw new Error('Noch nicht eingerichtet');
  const text = serializeBackup(createBackup(await repo.exportAll()));
  const r = await call(cfg, '/backup', { method: 'POST', body: text, timeout: 60000 });
  await repo.setMeta('piLastBackup', Date.now());
  return r;
}

let lastAuto = 0;
/**
 * Im Hintergrund: Gewichte holen (höchstens alle 5 min) und – wenn fällig –
 * Backup senden. Fehler bleiben still (offline ist normal), nur Neues wird gemeldet.
 */
/** Beim Verlassen der App: aktuelle Daten für den Coach mitschicken (schnell, ohne Rückfrage). */
export function piOnHide() {
  pushCoachPayload({ keepalive: true }).catch(() => { /* egal */ });
}

export async function autoPi({ force = false } = {}) {
  if (!force && Date.now() - lastAuto < SYNC_INTERVAL) return;
  lastAuto = Date.now();
  if (!(await piConfig())) return;
  try {
    const n = await syncWeights();
    if (n) {
      toast(`${n === 1 ? '1 Gewicht' : `${n} Gewichte`} aus Apple Health übernommen`);
      if (/^\/(food|body)/.test(currentPath())) refresh();
    }
  } catch { /* offline oder Pi aus – nächstes Mal */ }
  try {
    // Beim Öffnen: höchstens alle 15 min frisch bei Garmin nachfragen lassen,
    // nicht darauf warten – das Ergebnis holt ein zweiter Abgleich kurz danach.
    const g = await syncGarmin({ refresh: true, minAge: 15 * 60000 });
    if (g.count && /^\/($|food|body|home)/.test(currentPath())) refresh();
    setTimeout(() => {
      syncGarmin().then((x) => { if (x.count && /^\/($|food|body|home)/.test(currentPath())) refresh(); }).catch(() => {});
    }, 30000);
  } catch { /* nächstes Mal */ }
  try {
    await pushCoachPayload();
    await refreshPushRegistration();
    if (await syncCoachReplies() && /^\/($|food)/.test(currentPath())) refresh();
  } catch { /* nächstes Mal */ }
  try {
    if (backupDue({ lastBackupAt: await repo.getMeta('piLastBackup', 0), lastChangeAt: repo.lastChangeAt() })) await backupToPi();
  } catch { /* nächstes Mal */ }
}
