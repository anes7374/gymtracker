// Verbindung zum Raspberry Pi: Adresse prüfen, Gewichte vom Pi übernehmen,
// entscheiden, wann ein Backup fällig ist. Rein, ohne Netzwerk und DOM.

export const DEFAULT_PI_URL = 'https://gympi.tail52a78c.ts.net';
export const BACKUP_INTERVAL = 12 * 3600000;  // automatisches Backup höchstens alle 12 h
export const SYNC_INTERVAL = 5 * 60000;       // Gewichte höchstens alle 5 min abfragen

/** Adresse vereinheitlichen. Nur https (außer localhost zum Testen). Rückgabe: URL ohne „/“ am Ende oder null. */
export function normalizePiUrl(input) {
  let s = String(input ?? '').trim();
  if (!s) return null;
  if (!/^[a-z]+:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { return null; }
  const local = ['localhost', '127.0.0.1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
}

/**
 * Gewichte vom Pi -> neue Körpermaß-Einträge für die App. Übersprungen wird,
 * was schon da ist: gleiche ID (schon abgeholt) oder ein eigener Eintrag in
 * derselben Minute mit gleichem Gewicht (z. B. von Hand eingetragen).
 * Geänderte Werte (gleiche ID, anderes Gewicht) werden aktualisiert.
 * Rückgabe: { put: [...], unchanged }
 */
export function weightsToMeasurements(entries, existing) {
  const byId = new Map(existing.map((m) => [m.id, m]));
  const minute = (t) => Math.floor(t / 60000);
  const manual = new Set(existing.filter((m) => m.bodyweight > 0).map((m) => `${minute(m.date)}:${m.bodyweight}`));
  const put = [];
  let unchanged = 0;
  for (const e of entries) {
    if (!(e.bodyweight > 0) || !Number.isFinite(e.date) || typeof e.id !== 'string') continue;
    const cur = byId.get(e.id);
    if (cur) {
      if (cur.bodyweight === e.bodyweight && cur.bodyfat === e.bodyfat) { unchanged++; continue; }
      put.push({ ...cur, bodyweight: e.bodyweight, ...(e.bodyfat ? { bodyfat: e.bodyfat } : {}), source: 'health' });
      continue;
    }
    if (manual.has(`${minute(e.date)}:${e.bodyweight}`)) { unchanged++; continue; }
    const m = { id: e.id, date: e.date, bodyweight: e.bodyweight, source: 'health' };
    if (e.bodyfat) m.bodyfat = e.bodyfat;
    put.push(m);
  }
  return { put, unchanged };
}

/**
 * Ist ein automatisches Backup fällig? Noch nie gesichert -> sofort. Sonst nur,
 * wenn sich seit dem letzten Backup etwas geändert hat und das Intervall um ist.
 */
export function backupDue({ lastBackupAt = 0, lastChangeAt = 0, now = Date.now(), interval = BACKUP_INTERVAL }) {
  if (!lastBackupAt) return true;
  return lastChangeAt > lastBackupAt && now - lastBackupAt >= interval;
}
