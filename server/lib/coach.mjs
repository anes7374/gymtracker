// KI-Coach auf dem Pi: Tagesdaten der App (coachPayload) an Claude geben und
// die Antwort per Telegram schicken. Der Claude-Client und fetch werden
// hereingereicht – so lässt sich alles ohne Netz testen.

export const COACH_DEFAULTS = {
  model: 'claude-opus-5-5',
  effort: 'medium',
  maxTokens: 16000,
};
export const KEEP_PAYLOAD_DAYS = 21;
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

/**
 * Schritte & Co. sind auf dem Pi oft frischer als in der App (Garmin wird
 * stündlich geholt). Ersetzt nur Tageswerte, die sich im Lauf des Tages ändern.
 */
export function freshenPayload(payload, garminDays = []) {
  const g = garminDays.find((d) => d.day === payload.datum);
  if (!g) return payload;
  const p = structuredClone(payload);
  if (p.schlaf) {
    if (g.steps != null) p.schlaf.schritte = g.steps;
    if (g.activeKcal != null) p.schlaf.aktive_kcal = g.activeKcal;
    if (g.stress != null) p.schlaf.stress_schnitt = g.stress;
  }
  const last = Array.isArray(p.letzte_7_tage) ? p.letzte_7_tage.find((x) => x.datum === p.datum) : null;
  if (last && g.steps != null) last.schritte = g.steps;
  return p;
}

/** Nachricht an Claude: Daten + die letzten Antworten zur Einordnung. */
export function buildUserMessage(payload, previous = []) {
  const prev = previous
    .filter((r) => r.day < payload.datum)
    .slice(-3)
    .map((r) => `--- ${r.day} ---\n${r.text}`)
    .join('\n\n');
  const kind = payload.modus === 'WOCHE' ? 'Wochenrückblick (Sonntag)' : 'Tagesbericht';
  return [
    `Hier sind die Daten für ${payload.wochentag || ''} ${payload.datum}. Schreib den ${kind}.`,
    prev ? `\nDeine letzten Antworten (nur zur Einordnung – nicht wiederholen):\n${prev}` : '',
    '\nDaten der App (JSON):',
    JSON.stringify(payload),
  ].join('\n');
}

/**
 * Claude fragen. client: Anthropic-SDK-Client (oder Attrappe im Test).
 * Rückgabe: { text, model, stopReason, usage }
 */
export async function askCoach({ client, system, payload, previous = [], model = COACH_DEFAULTS.model, effort = COACH_DEFAULTS.effort, maxTokens = COACH_DEFAULTS.maxTokens }) {
  const response = await client.beta.messages.create({
    model,
    max_tokens: maxTokens,
    // Lehnt das Modell ab, springt serverseitig automatisch ein passendes Modell ein
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort },
    system,
    messages: [{ role: 'user', content: buildUserMessage(payload, previous) }],
  });
  if (response.stop_reason === 'refusal') {
    throw Object.assign(new Error('Claude hat die Antwort abgelehnt'), { code: 'refusal' });
  }
  const text = (response.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  if (!text) throw Object.assign(new Error('Leere Antwort von Claude'), { code: 'empty' });
  return { text, model: response.model, stopReason: response.stop_reason, usage: response.usage || null };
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
