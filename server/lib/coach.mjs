// KI-Coach auf dem Pi: Tagesdaten der App (coachPayload) an Claude geben und
// die Antwort per Telegram schicken. Der Claude-Client und fetch werden
// hereingereicht – so lässt sich alles ohne Netz testen.

// Sonnet 5.5 mit geringer Denktiefe: ca. 2 Cent pro Bericht, Qualität im Vergleich
// mit Opus kaum schlechter (getestet am 30.11.2026). Umstellbar über COACH_MODEL/COACH_EFFORT.
export const COACH_DEFAULTS = {
  model: 'claude-sonnet-5-5',
  effort: 'low',
  maxTokens: 16000,
};
export const KEEP_PAYLOAD_DAYS = 21;
export const NOTES_MAX = 15;        // Langzeit-Merkliste: höchstens so viele Einträge
export const NOTES_PER_RUN = 2;     // höchstens so viele neue Notizen pro Bericht
const NOTE_MAX_LEN = 200;

/** Antwortformat (structured output): Bericht + Merkliste getrennt. */
export const COACH_SCHEMA = {
  type: 'object',
  properties: {
    bericht: { type: 'string', description: 'Der Text für Anes (Tagesbericht oder Wochenrückblick).' },
    merken: { type: 'array', items: { type: 'string' }, description: 'Neue Langzeit-Notizen (0–2), je ein kurzer Satz.' },
    erledigt: { type: 'array', items: { type: 'string' }, description: 'IDs von Notizen, die nicht mehr stimmen oder erledigt sind.' },
  },
  required: ['bericht', 'merken', 'erledigt'],
  additionalProperties: false,
};
export const KEEP_REPLIES = 120;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PAYLOAD = 300 * 1024;

/** Lokales Datum 'YYYY-MM-DD' (Pi läuft in Europe/Vienna). */
export function localDay(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Datenpaket der App prüfen. Rückgabe: Fehlermeldung oder null. */
export function payloadProblem(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return 'Kein Datenpaket';
  if (!DAY_RE.test(p.datum || '')) return 'Datum fehlt';
  if (!['TAG', 'WOCHE'].includes(p.modus)) return 'Modus fehlt';
  if (JSON.stringify(p).length > MAX_PAYLOAD) return 'Datenpaket zu groß';
  return null;
}

/** Datenpakete je Tag aufheben (neuestes gewinnt), alte wegwerfen. */
export function storePayload(map, payload, now = Date.now()) {
  const next = { ...(map || {}), [payload.datum]: { at: now, payload } };
  const days = Object.keys(next).sort();
  for (const d of days.slice(0, Math.max(0, days.length - KEEP_PAYLOAD_DAYS))) delete next[d];
  return next;
}

const HRV_DE = { BALANCED: 'ausgeglichen', UNBALANCED: 'unausgeglichen', LOW: 'niedrig', POOR: 'schlecht' };
const QUALITY_DE = { EXCELLENT: 'ausgezeichnet', GOOD: 'gut', FAIR: 'mittel', POOR: 'schlecht' };
const r1 = (v) => Math.round(v * 10) / 10;

/** Frühestes Gewicht eines (lokalen) Tages aus den Messungen vom Kurzbefehl. */
function morningWeight(weights, day) {
  const list = (weights || []).filter((w) => w.bodyweight > 0 && localDay(w.date) === day).sort((x, y) => x.date - y.date);
  return list.length ? r1(list[0].bodyweight) : null;
}

/**
 * Die Daten der App mit den Werten des Pi auffrischen – der Pi ist bei Garmin
 * (holt vor jedem Bericht neu) und beim Gewicht (Kurzbefehl) oft weiter als
 * der letzte Stand, den die App geschickt hat. Garmin-Werte des Pi ersetzen die
 * der App (sie stammen ohnehin von dort); Gewichte werden nur ergänzt, wo die
 * App noch keines hatte. Das Original bleibt unverändert.
 */
export function freshenPayload(payload, garminDays = [], weights = []) {
  const p = structuredClone(payload);
  const byDay = new Map((garminDays || []).map((d) => [d.day, d]));
  const set = (obj, key, value) => { if (value != null) obj[key] = value; };

  const g = byDay.get(p.datum);
  if (g) {
    if (!p.schlaf) p.schlaf = { hinweis: 'Schlaf = Nacht vor diesem Tag. Schritte/Stress = bisheriger Tagesstand.' };
    const s = p.schlaf;
    if (g.sleep) {
      set(s, 'dauer_h', g.sleep.minutes ? r1(g.sleep.minutes / 60) : null);
      set(s, 'score', g.sleep.score);
      set(s, 'qualitaet', QUALITY_DE[g.sleep.quality] || null);
      set(s, 'eingeschlafen', g.sleep.start);
      set(s, 'aufgewacht', g.sleep.end);
      set(s, 'tiefschlaf_min', g.sleep.deep);
      set(s, 'rem_min', g.sleep.rem);
      set(s, 'wach_min', g.sleep.awake);
    }
    set(s, 'hrv_nacht_ms', g.hrv?.lastNight ?? g.sleep?.hrv ?? null);
    set(s, 'hrv_status', HRV_DE[g.hrv?.status] || null);
    set(s, 'ruhepuls', g.restingHr);
    set(s, 'body_battery_morgens', g.bodyBattery?.wake);
    set(s, 'body_battery_hoechst', g.bodyBattery?.high);
    set(s, 'stress_schnitt', g.stress);
    set(s, 'schritte', g.steps);
    set(s, 'schrittziel', g.stepGoal);
    set(s, 'aktive_kcal', g.activeKcal);
  }

  for (const day of Array.isArray(p.letzte_7_tage) ? p.letzte_7_tage : []) {
    const d = byDay.get(day.datum);
    if (d) {
      set(day, 'schlaf_h', d.sleep?.minutes ? r1(d.sleep.minutes / 60) : null);
      set(day, 'schlaf_score', d.sleep?.score);
      set(day, 'ruhepuls', d.restingHr);
      set(day, 'hrv_ms', d.hrv?.lastNight);
      set(day, 'schritte', d.steps);
    }
    if (day.gewicht_kg == null) set(day, 'gewicht_kg', morningWeight(weights, day.datum));
  }
  if (p.bulk && p.bulk.gewicht_heute_kg == null) set(p.bulk, 'gewicht_heute_kg', morningWeight(weights, p.datum));
  return p;
}

/** Nachricht an Claude: Daten + Merkliste + die letzten Antworten zur Einordnung. */
export function buildUserMessage(payload, previous = [], notes = []) {
  const prev = previous
    .filter((r) => r.day < payload.datum)
    .slice(-3)
    .map((r) => `--- ${r.day} ---\n${r.text}`)
    .join('\n\n');
  const kind = payload.modus === 'WOCHE' ? 'Wochenrückblick (Sonntag)' : 'Tagesbericht';
  return [
    `Hier sind die Daten für ${payload.wochentag || ''} ${payload.datum}. Schreib den ${kind}.`,
    notes.length
      ? `\nDeine Merkliste (Langzeit-Notizen, älteste zuerst):\n${notes.map((n) => `- [${n.id}] ${n.day}: ${n.text}`).join('\n')}`
      : '\nDeine Merkliste ist noch leer.',
    prev ? `\nDeine letzten Antworten (nur zur Einordnung – nicht wiederholen):\n${prev}` : '',
    '\nDaten der App (JSON):',
    JSON.stringify(payload),
  ].join('\n');
}

/** Serverseitige Ausweichmodelle bei Ablehnung: nur bei diesen Modellen verfügbar. */
export const supportsFallback = (model) => /^claude-(opus-5-5|opus-5|sonnet-5-5|fable-5-[12])$/.test(model);

/**
 * Claude fragen. client: Anthropic-SDK-Client (oder Attrappe im Test).
 * Rückgabe: { text, model, stopReason, usage }
 */
export async function askCoach({ client, system, payload, previous = [], notes = [], model = COACH_DEFAULTS.model, effort = COACH_DEFAULTS.effort, maxTokens = COACH_DEFAULTS.maxTokens }) {
  const response = await client.beta.messages.create({
    model,
    max_tokens: maxTokens,
    // Lehnt das Modell ab, springt serverseitig automatisch ein passendes Modell ein
    // (gibt es nur bei Opus/Sonnet/Fable, nicht bei Haiku)
    ...(supportsFallback(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    output_config: { effort, format: { type: 'json_schema', schema: COACH_SCHEMA } },
    system,
    messages: [{ role: 'user', content: buildUserMessage(payload, previous, notes) }],
  });
  if (response.stop_reason === 'refusal') {
    throw Object.assign(new Error('Claude hat die Antwort abgelehnt'), { code: 'refusal' });
  }
  const raw = (response.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  const out = parseCoachOutput(raw);
  if (!out.bericht) throw Object.assign(new Error('Leere Antwort von Claude'), { code: 'empty' });
  return { text: out.bericht, merken: out.merken, erledigt: out.erledigt, model: response.model, stopReason: response.stop_reason, usage: response.usage || null };
}

/** JSON-Antwort lesen; ist es (wider Erwarten) kein JSON, gilt der ganze Text als Bericht. */
export function parseCoachOutput(raw) {
  try {
    const o = JSON.parse(raw);
    if (o && typeof o.bericht === 'string') {
      const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()) : []);
      return { bericht: o.bericht.trim(), merken: list(o.merken), erledigt: list(o.erledigt) };
    }
  } catch { /* kein JSON */ }
  return { bericht: String(raw || '').trim(), merken: [], erledigt: [] };
}

/**
 * Merkliste fortschreiben: Erledigtes raus, Neues (höchstens NOTES_PER_RUN,
 * keine Doppelten) dazu, älteste fallen bei mehr als NOTES_MAX weg.
 */
export function applyNotes(notes, { merken = [], erledigt = [] }, { day, now = Date.now() }) {
  const done = new Set(erledigt);
  const next = (notes || []).filter((n) => !done.has(n.id));
  const seen = new Set(next.map((n) => n.text.toLowerCase()));
  let seq = Math.max(0, ...(notes || []).map((n) => Number(String(n.id).replace(/\D/g, '')) || 0));
  const added = [];
  for (const raw of merken.slice(0, NOTES_PER_RUN)) {
    const text = raw.replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX_LEN);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    const note = { id: `n${++seq}`, day, at: now, text };
    next.push(note);
    added.push(note);
  }
  return { notes: next.slice(-NOTES_MAX), added, removed: (notes || []).length - (next.length - added.length) };
}

/** Antwort merken (eine je Tag, neueste gewinnt). */
export function storeReply(list, reply) {
  const rest = (list || []).filter((r) => r.day !== reply.day);
  return [...rest, reply].sort((a, b) => a.day.localeCompare(b.day)).slice(-KEEP_REPLIES);
}

/** Text in Telegram-taugliche Stücke (max. 4096 Zeichen) teilen, möglichst an Absätzen. */
export function splitTelegram(text, max = 4000) {
  const parts = [];
  let rest = String(text);
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max);
    if (cut < max / 2) cut = rest.lastIndexOf('\n', max);
    if (cut < max / 2) cut = rest.lastIndexOf(' ', max);
    if (cut < max / 2) cut = max;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Nachricht per Telegram-Bot schicken (reiner Text, keine Formatierung). */
export async function sendTelegram({ fetchFn = fetch, token, chatId, text }) {
  for (const part of splitTelegram(text)) {
    const res = await fetchFn(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: part, disable_web_page_preview: true }),
    });
    if (!res.ok) throw Object.assign(new Error(`Telegram antwortet mit ${res.status}`), { code: 'telegram' });
  }
}
