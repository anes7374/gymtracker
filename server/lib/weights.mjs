// Körpergewicht vom iOS-Kurzbefehl (Apple Health) annehmen, prüfen und
// zusammenführen. Rein, ohne Dateien und Netzwerk – testbar mit node --test.
//
// Eintrag (wie in der App, Store „measurements“): { id, date (ms), bodyweight, bodyfat? }

const MIN_KG = 30;
const MAX_KG = 300;
const DAY = 86400000;

/** „82,4 kg“, „82.4“, 82.4 -> 82.4 (oder null). */
export function parseKg(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const m = String(v ?? '').replace(/ /g, ' ').match(/-?\d+(?:[.,]\d+)?/);
  return m ? Number(m[0].replace(',', '.')) : null;
}

/** Prozent („18,5 %“, „0.185“ als Anteil) -> 18.5 (oder null). */
export function parsePercent(v) {
  const x = parseKg(v);
  if (x == null) return null;
  return x > 0 && x < 1 ? Math.round(x * 1000) / 10 : x;
}

/**
 * Datum lesen: ISO 8601 („2026-11-30T07:12:00+01:00“), „2026-11-30 07:12“,
 * deutsch „30.11.2026, 07:12“ oder Millisekunden. Rückgabe: ms oder null.
 */
export function parseDate(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v ?? '').trim();
  if (!s) return null;
  const de = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (de) {
    const [, d, mo, y, h = '0', mi = '0', se = '0'] = de;
    return new Date(+y, +mo - 1, +d, +h, +mi, +se).getTime();
  }
  const t = Date.parse(s.replace(/^(\d{4}-\d{2}-\d{2}) (\d)/, '$1T$2'));
  return Number.isFinite(t) ? t : null;
}

/** Auf die Minute runden – so erkennt man denselben Messwert wieder. */
const minute = (ms) => Math.floor(ms / 60000) * 60000;
export const weightId = (ms) => 'hk-' + minute(ms);

/**
 * Eingabe vom Kurzbefehl lesen. Erlaubt:
 *  - JSON: { entries: [{ date, kg, fat? }] } oder direkt eine Liste
 *  - Text: eine Messung pro Zeile, „Datum;Gewicht[;Körperfett]“ (auch Tab oder |)
 * Ungültige Zeilen werden übersprungen und gezählt.
 * Rückgabe: { entries: [{ id, date, bodyweight, bodyfat? }], skipped }
 */
export function parseWeightInput(body, { now = Date.now() } = {}) {
  let rows = [];
  if (body && typeof body === 'object') {
    rows = Array.isArray(body) ? body : Array.isArray(body.entries) ? body.entries : [];
    rows = rows.map((r) => ({ date: r?.date ?? r?.startDate ?? r?.time, kg: r?.kg ?? r?.value ?? r?.weight, fat: r?.fat ?? r?.bodyfat }));
  } else {
    rows = String(body ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const [date, kg, fat] = l.split(/\s*[;\t|]\s*/);
      return { date, kg, fat };
    });
  }
  const entries = [];
  let skipped = 0;
  for (const r of rows) {
    const date = parseDate(r.date);
    const kg = parseKg(r.kg);
    if (date == null || kg == null || kg < MIN_KG || kg > MAX_KG || date > now + DAY || date < now - 3 * 365 * DAY) { skipped++; continue; }
    const e = { id: weightId(date), date: minute(date), bodyweight: Math.round(kg * 100) / 100 };
    const fat = r.fat != null && r.fat !== '' ? parsePercent(r.fat) : null;
    if (fat != null && fat > 2 && fat < 70) e.bodyfat = Math.round(fat * 10) / 10;
    entries.push(e);
  }
  return { entries, skipped };
}

/**
 * Neue Messungen mit den gespeicherten zusammenführen (gleiche Minute = derselbe
 * Wert, der neue gewinnt). Rückgabe: { all (nach Datum sortiert), added, changed }
 */
export function mergeWeights(existing, incoming, { now = Date.now(), deleted = [] } = {}) {
  const map = new Map(existing.map((e) => [e.id, e]));
  const gone = new Set(deleted.map((d) => d.id));
  let added = 0, changed = 0, ignored = 0;
  for (const e of incoming) {
    if (gone.has(e.id)) { ignored++; continue; } // bewusst gelöscht – nicht wieder aufnehmen
    const cur = map.get(e.id);
    if (!cur) { map.set(e.id, { ...e, receivedAt: now }); added++; }
    else if (cur.bodyweight !== e.bodyweight || cur.bodyfat !== e.bodyfat) { map.set(e.id, { ...cur, ...e, receivedAt: now }); changed++; }
  }
  return { all: [...map.values()].sort((a, b) => a.date - b.date), added, changed, ignored };
}

/** Messungen, die seit `since` (Empfangszeit) neu oder geändert sind – für die App. */
export function weightsSince(all, since = 0) {
  return all.filter((e) => (e.receivedAt ?? 0) > since).map(({ receivedAt, ...e }) => e);
}

/**
 * Messungen löschen (z. B. fremde Person auf der Waage). Gelöschte IDs werden
 * gemerkt, damit die App sie auch entfernt und ein erneuter Import sie nicht
 * zurückbringt. Rückgabe: { all, deleted (Merkliste), removed }
 */
export function deleteWeights(all, ids, deleted = [], { now = Date.now() } = {}) {
  const want = new Set(ids.filter((x) => typeof x === 'string' && x));
  const keep = all.filter((e) => !want.has(e.id));
  const known = new Set(deleted.map((d) => d.id));
  const next = [...deleted, ...[...want].filter((id) => !known.has(id)).map((id) => ({ id, deletedAt: now }))];
  return { all: keep, deleted: next, removed: all.length - keep.length };
}

/** Gelöschte IDs seit `since` – für die App. */
export function deletedSince(deleted, since = 0) {
  return deleted.filter((d) => d.deletedAt > since).map((d) => d.id);
}
