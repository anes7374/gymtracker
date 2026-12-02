// KI-Coach: Tagesdaten (coachPayload) für den Pi bauen und schicken, den
// Coach sofort fragen, die letzten Antworten abholen. Der Pi ruft Claude auf
// und schickt die Antwort zusätzlich per Telegram.

import * as repo from './repo.js';
import { coachPayload } from './lib/coach-data.js';
import { dayKey } from './lib/stats.js';
import { piCall, piConfig, syncWeights, syncGarmin } from './pi.js';
import { buildMicroReport } from './micros-data.js';
import { coachMicros } from './lib/micros.js';

/** Datenpaket für einen Tag – dasselbe, das „Daten“ im Tagesbericht kopiert. */
export async function buildCoachPayload(day) {
  const settings = await repo.settings();
  const ex = new Map((await repo.exercises()).map((x) => [x.id, x]));
  // Mikronährstoffe: Fehler (z. B. Tabelle nicht ladbar) dürfen den Coach nicht blockieren
  let micros = null;
  try { micros = coachMicros((await buildMicroReport(day)).report); } catch { /* ohne */ }
  return coachPayload({
    day, workouts: await repo.workouts(), prInfo: await repo.prInfo(), foodLog: await repo.foodLog(),
    goals: settings.nutritionGoals, measurements: await repo.measurements(), rule: settings.bulkRule, notes: await repo.dayNotes(),
    ranges: settings.repRanges || {}, stepOf: (id) => settings.weightSteps?.[id] ?? 2.5,
    nameOf: (id) => repo.exerciseName(id), exerciseOf: (id) => ex.get(id), garmin: await repo.garminDays(), micros,
  });
}

// Einfacher Fingerabdruck, damit unveränderte Daten nicht ständig neu geschickt werden
function hash(text) {
  let x = 0;
  for (let i = 0; i < text.length; i++) x = (Math.imul(x, 31) + text.charCodeAt(i)) | 0;
  return `${text.length}:${x}`;
}
let lastPushed = '';

/**
 * Heutige Daten an den Pi schicken, wenn sie sich geändert haben.
 * keepalive: beim Verlassen der App (die Anfrage läuft weiter, auch wenn iOS die App pausiert).
 */
export async function pushCoachPayload({ keepalive = false, day = dayKey(Date.now()) } = {}) {
  if (!(await piConfig())) return false;
  const payload = await buildCoachPayload(day);
  const body = JSON.stringify({ payload });
  const h = hash(body);
  if (h === lastPushed) return false;
  await piCall('/coach/payload', { method: 'POST', body, keepalive });
  lastPushed = h;
  return true;
}

/**
 * Coach sofort fragen (Knopf in der App). Holt vorher alles frisch: Gewichte
 * vom Pi und Garmin (der Pi fragt dafür direkt bei Garmin nach).
 * onStep(text): Zwischenstand für die Anzeige. Rückgabe: Antwort { day, text, at, … }
 */
export async function askCoachNow(day = dayKey(Date.now()), { onStep = () => {} } = {}) {
  onStep('Hole aktuelle Daten (Gewicht, Garmin) …');
  try { await syncWeights(); } catch { /* weiter mit dem, was da ist */ }
  try { await syncGarmin({ refresh: true, wait: true, minAge: 60000 }); } catch { /* dito */ }
  onStep('Coach denkt nach … das kann bis zu einer Minute dauern.');
  const payload = await buildCoachPayload(day);
  await piCall('/coach/payload', { method: 'POST', body: JSON.stringify({ payload }) });
  lastPushed = '';
  const r = await piCall('/coach/run', { method: 'POST', body: JSON.stringify({ day, force: true, telegram: false }), timeout: 180000 });
  if (!r.ok) throw new Error(r.message || 'Keine Antwort');
  await saveReply(r.reply);
  return r.reply;
}

async function saveReply(reply) {
  const map = { ...(await repo.getMeta('coachReplies', {})) };
  map[reply.day] = reply;
  // nur die letzten 14 Tage aufheben
  for (const d of Object.keys(map).sort().slice(0, -14)) delete map[d];
  await repo.setMeta('coachReplies', map);
}

/** Letzte Antworten vom Pi holen. Rückgabe: Anzahl neuer/geänderter Antworten. */
export async function syncCoachReplies() {
  if (!(await piConfig())) return 0;
  const data = await piCall('/coach/latest');
  await repo.setMeta('coachStatus', { configured: data.configured, telegram: data.telegram, lastRun: data.lastRun });
  if (Array.isArray(data.notes)) await repo.setMeta('coachNotes', data.notes);
  const have = await repo.getMeta('coachReplies', {});
  let n = 0;
  for (const r of data.replies || []) {
    if (have[r.day]?.at === r.at) continue;
    await saveReply(r);
    n++;
  }
  return n;
}

/** Merkliste des Coachs (frisch vom Pi, sonst der zuletzt gespeicherte Stand). */
export async function coachNotes() {
  try {
    const { notes } = await piCall('/coach/notes');
    await repo.setMeta('coachNotes', notes);
    return { notes, offline: false };
  } catch {
    return { notes: await repo.getMeta('coachNotes', []), offline: true };
  }
}

export async function deleteCoachNote(id) {
  const { notes } = await piCall('/coach/notes/delete', { method: 'POST', body: JSON.stringify({ id }) });
  await repo.setMeta('coachNotes', notes);
  return notes;
}

/** Antwort für einen Tag (aus dem Speicher der App). */
export async function coachReply(day) {
  return (await repo.getMeta('coachReplies', {}))[day] || null;
}
