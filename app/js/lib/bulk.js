// Bulk-Steuerung: ein Gewicht pro Tag, gleitender 7-Tage-Schnitt, Wochenvergleich
// und daraus eine Kalorien-Empfehlung. Rein, ohne DOM – auch in Node testbar.

import { startOfWeek, addDays, dayKey } from './stats.js';

/**
 * Standardregel: Zunahme pro Woche (Wochenschnitt vs. Vorwoche) zwischen min und
 * max kg = passt; darunter +up kcal, darüber −down kcal. Eine Woche zählt erst
 * ab minDays Tagen mit Messung.
 * start: Beginn des Bulks ('YYYY-MM-DD' oder null). Die ersten 2 Wochen danach
 * sind Eingewöhnung (Wasser, Glykogen) – dann gibt es noch keine Empfehlung.
 * stopWeight: Warnung, wenn der 7-Tage-Schnitt darüber liegt.
 */
export const DEFAULT_BULK_RULE = { min: 0.2, max: 0.5, up: 200, down: 150, minDays: 4, start: null, stopWeight: 95 };
export const SETTLING_DAYS = 14;

const parseDay = (k) => { if (!k) return null; const [y, m, d] = String(k).split('-').map(Number); return y ? new Date(y, m - 1, d).getTime() : null; };

/**
 * Ab wann die Regel nach dem Bulk-Start wieder urteilt: frühestens 14 Tage nach
 * dem Start und erst, wenn auch die Vergleichswoche komplett nach der Startwoche liegt.
 */
export function firstAdviceDate(start) {
  const s = parseDay(start);
  if (s == null) return null;
  return Math.max(addDays(s, SETTLING_DAYS), addDays(startOfWeek(s), 21));
}

const dayStart = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
const mean = (list) => list.reduce((s, p) => s + p.y, 0) / list.length;

/**
 * Ein Wert pro Tag: die früheste Messung (meist morgens nüchtern – am besten vergleichbar).
 * Rückgabe: [{ x: Zeitpunkt der Messung, y: kg }] aufsteigend.
 */
export function dailyWeights(entries) {
  const byDay = new Map();
  for (const e of entries) {
    if (!(e.bodyweight > 0)) continue;
    const k = dayKey(e.date);
    const cur = byDay.get(k);
    if (!cur || e.date < cur.x) byDay.set(k, { x: e.date, y: e.bodyweight });
  }
  return [...byDay.values()].sort((a, b) => a.x - b.x);
}

/**
 * Gleitender Schnitt über die letzten `days` Kalendertage (inkl. Messtag) – ein
 * Punkt je Messtag, sobald mindestens `minDays` Werte im Fenster liegen.
 */
export function rollingAverage(daily, { days = 7, minDays = 4 } = {}) {
  const out = [];
  let start = 0;
  for (let i = 0; i < daily.length; i++) {
    const from = addDays(dayStart(daily[i].x), -(days - 1));
    while (daily[start].x < from) start++;
    const win = daily.slice(start, i + 1);
    if (win.length >= minDays) out.push({ x: daily[i].x, y: mean(win), n: win.length });
  }
  return out;
}

/** Schnitt einer Kalenderwoche (Mo–So) ab `weekStart`. */
function weekAverage(daily, weekStart) {
  const end = addDays(weekStart, 7);
  const list = daily.filter((p) => p.x >= weekStart && p.x < end);
  return { start: weekStart, n: list.length, avg: list.length ? mean(list) : null };
}

/**
 * Empfehlung aus den letzten zwei abgeschlossenen Kalenderwochen. So bleibt sie
 * die ganze Woche gleich und springt nicht täglich.
 * Rückgabe: {
 *   status: 'up' | 'ok' | 'down' | 'insufficient' | 'settling' (Eingewöhnung nach dem Bulk-Start),
 *   kcal: +up / 0 / −down (bei 'insufficient' 0),
 *   change: kg pro Woche (oder null), week, prev, current: { start, n, avg },
 *   rule
 * }
 */
export function bulkAdvice(entries, rule = DEFAULT_BULK_RULE, now = Date.now()) {
  const r = { ...DEFAULT_BULK_RULE, ...rule };
  const daily = dailyWeights(entries);
  const thisWeek = startOfWeek(now);
  const week = weekAverage(daily, addDays(thisWeek, -7));
  const prev = weekAverage(daily, addDays(thisWeek, -14));
  const current = weekAverage(daily, thisWeek);
  const base = { week, prev, current, rule: r, firstAdvice: firstAdviceDate(r.start) };
  if (base.firstAdvice != null && now < base.firstAdvice && now >= parseDay(r.start)) {
    return { ...base, status: 'settling', kcal: 0, change: week.avg != null && prev.avg != null ? week.avg - prev.avg : null };
  }
  if (week.n < r.minDays || prev.n < r.minDays) return { ...base, status: 'insufficient', kcal: 0, change: null };
  const change = week.avg - prev.avg;
  // kleine Toleranz gegen Rundungsartefakte an den Grenzen
  const status = change < r.min - 1e-9 ? 'up' : change > r.max + 1e-9 ? 'down' : 'ok';
  return { ...base, status, change, kcal: status === 'up' ? r.up : status === 'down' ? -r.down : 0 };
}

/** Wochenschnitte der letzten `count` abgeschlossenen Wochen plus laufende Woche (aufsteigend). */
export function weeklyAverages(entries, { count = 8, now = Date.now() } = {}) {
  const daily = dailyWeights(entries);
  const thisWeek = startOfWeek(now);
  const out = [];
  for (let k = count; k >= 0; k--) out.push({ ...weekAverage(daily, addDays(thisWeek, -7 * k)), running: k === 0 });
  return out;
}

/**
 * Stopp-Warnungen (fertig berechnet, damit niemand selbst rechnen muss):
 * - overWeight: 7-Tage-Schnitt über rule.stopWeight
 * - fastGain: die letzten zwei Wochenvergleiche beide über rule.max (nicht in der Eingewöhnung)
 */
export function bulkWarnings(entries, rule = DEFAULT_BULK_RULE, now = Date.now()) {
  const r = { ...DEFAULT_BULK_RULE, ...rule };
  const daily = dailyWeights(entries).filter((p) => p.x <= now);
  const avg = rollingAverage(daily).pop() || null;
  const recentAvg = avg && avg.x >= addDays(now, -3) ? avg.y : null;
  const thisWeek = startOfWeek(now);
  const w = [3, 2, 1].map((k) => weekAverage(daily, addDays(thisWeek, -7 * k)));
  const ok = (x) => x.n >= r.minDays;
  const changes = [ok(w[0]) && ok(w[1]) ? w[1].avg - w[0].avg : null, ok(w[1]) && ok(w[2]) ? w[2].avg - w[1].avg : null];
  const first = firstAdviceDate(r.start);
  const settled = first == null || now >= first;
  return {
    avg7: recentAvg,
    overWeight: recentAvg != null && recentAvg > r.stopWeight,
    fastGain: settled && changes.every((c) => c != null && c > r.max + 1e-9),
    changes,
  };
}
