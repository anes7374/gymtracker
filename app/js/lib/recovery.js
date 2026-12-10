// Erholung aus Garmin-Tageswerten (vom Pi): letzte Nacht, Vergleich mit den
// 7 Tagen davor, Texte für Karte/Bericht und das Coach-Format.
// Rein, ohne DOM – auch in Node testbar.
//
// Tageswert (vom Pi, server/lib/garmin.mjs):
// { day:'YYYY-MM-DD', sleep:{minutes,deep,light,rem,awake,score,quality,start,end,hrv,respiration},
//   naps:{minutes,list:[{minutes,start,end}]}, hrv:{lastNight,weekly,status}, restingHr, steps, stepGoal, activeKcal,
//   intensity:{moderate,vigorous}, stress, bodyBattery:{high,low,wake}, updatedAt }
// „day“ = Tag des Aufwachens: Schlaf vom 30.11. = Nacht vom 29. auf den 30.

import { fmtNum } from './format.js';

export const HRV_STATUS = { BALANCED: 'ausgeglichen', UNBALANCED: 'unausgeglichen', LOW: 'niedrig', POOR: 'schlecht' };
export const SLEEP_QUALITY = { EXCELLENT: 'ausgezeichnet', GOOD: 'gut', FAIR: 'mittel', POOR: 'schlecht' };

const DAY = 86400000;
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);

function shiftDay(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + n * DAY);
  return t.toISOString().slice(0, 10);
}

/** 435 -> „7:15 h“ */
export function fmtSleep(minutes) {
  if (!(minutes > 0)) return '–';
  const m = Math.round(minutes);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} h`;
}

const avgOf = (list) => {
  const xs = list.filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0);
  return xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : null;
};

/**
 * Erholung für einen Tag: Werte des Tages + Schnitt der 7 Tage davor.
 * days: Liste der Tageswerte (beliebige Reihenfolge) · day: 'YYYY-MM-DD'
 * Rückgabe: null, wenn es für den Tag gar nichts gibt.
 */
export function recoveryFor(days, day) {
  const byDay = new Map((days || []).map((d) => [d.day, d]));
  const today = byDay.get(day);
  if (!today) return null;
  const prev = [];
  for (let i = 1; i <= 7; i++) { const d = byDay.get(shiftDay(day, -i)); if (d) prev.push(d); }
  const avg = {
    sleepMinutes: avgOf(prev.map((d) => d.sleep?.minutes)),
    sleepScore: avgOf(prev.map((d) => d.sleep?.score)),
    restingHr: avgOf(prev.map((d) => d.restingHr)),
    hrv: avgOf(prev.map((d) => d.hrv?.lastNight)),
    steps: avgOf(prev.map((d) => d.steps)),
    n: prev.length,
  };
  const diff = {
    // + = höher als sonst (beim Ruhepuls eher schlecht, bei HRV eher gut)
    restingHr: today.restingHr && avg.restingHr ? Math.round(today.restingHr - avg.restingHr) : null,
    hrvPercent: today.hrv?.lastNight && avg.hrv ? Math.round((today.hrv.lastNight / avg.hrv - 1) * 100) : null,
    sleepMinutes: today.sleep?.minutes && avg.sleepMinutes ? Math.round(today.sleep.minutes - avg.sleepMinutes) : null,
  };
  return { day, today, avg, diff };
}

/** Jüngster Tag mit Schlafdaten (für die Karte, falls heute noch nichts da ist). */
export function latestDay(days) {
  return [...(days || [])].filter((d) => d.sleep || d.restingHr).sort((a, b) => b.day.localeCompare(a.day))[0]?.day ?? null;
}

/** „Nickerchen 46 Min (14:42–15:28)“ – null, wenn keins. */
export function napText(naps) {
  if (!(naps?.minutes > 0)) return null;
  const dur = naps.minutes >= 60 ? fmtSleep(naps.minutes) : `${naps.minutes} Min`;
  const times = (naps.list || []).filter((n) => n.start && n.end).map((n) => `${n.start}–${n.end}`);
  return `Nickerchen ${dur}${times.length ? ` (${times.join(', ')})` : ''}`;
}

/** Eine Zeile für den Tagesbericht (Text). */
export function recoveryLine(rec) {
  if (!rec) return null;
  const t = rec.today;
  const parts = [];
  if (t.sleep) parts.push(`Schlaf ${fmtSleep(t.sleep.minutes)}${t.sleep.score ? ` (Score ${t.sleep.score})` : ''}`);
  if (t.hrv?.lastNight) parts.push(`HRV ${t.hrv.lastNight} ms${HRV_STATUS[t.hrv.status] ? ' ' + HRV_STATUS[t.hrv.status] : ''}`);
  if (t.restingHr) parts.push(`Ruhepuls ${t.restingHr}`);
  if (t.bodyBattery?.wake ?? t.bodyBattery?.high) parts.push(`Body Battery ${t.bodyBattery.wake ?? t.bodyBattery.high}`);
  if (t.steps != null) parts.push(`${fmtNum(t.steps, 0)} Schritte`);
  return parts.length ? parts.join(' · ') : null;
}

/** Coach-Format (deutsche Schlüssel, fertig gerechnet). */
export function coachSleep(rec) {
  if (!rec) return null;
  const t = rec.today;
  const s = t.sleep || null;
  return {
    hinweis: 'Schlaf = Nacht vor diesem Tag. Nickerchen, Schritte, Stress = an diesem Tag (bisheriger Stand).',
    dauer_h: s ? r1(s.minutes / 60) : null,
    dauer_text: s ? fmtSleep(s.minutes) : null,
    score: s?.score ?? null,
    qualitaet: s?.quality ? SLEEP_QUALITY[s.quality] || s.quality.toLowerCase() : null,
    eingeschlafen: s?.start ?? null,
    aufgewacht: s?.end ?? null,
    tiefschlaf_min: s?.deep ?? null, rem_min: s?.rem ?? null, wach_min: s?.awake ?? null,
    nickerchen_min: t.naps?.minutes ?? null,
    nickerchen_zeiten: t.naps?.list?.length ? t.naps.list.filter((n) => n.start && n.end).map((n) => `${n.start}–${n.end}`) : null,
    hrv_nacht_ms: t.hrv?.lastNight ?? s?.hrv ?? null,
    hrv_status: t.hrv?.status ? HRV_STATUS[t.hrv.status] || t.hrv.status.toLowerCase() : null,
    ruhepuls: t.restingHr ?? null,
    body_battery_morgens: t.bodyBattery?.wake ?? null,
    body_battery_hoechst: t.bodyBattery?.high ?? null,
    stress_schnitt: t.stress ?? null,
    schritte: t.steps ?? null, schrittziel: t.stepGoal ?? null,
    aktive_kcal: t.activeKcal ?? null,
    intensitaetsminuten: t.intensity ? (t.intensity.moderate || 0) + 2 * (t.intensity.vigorous || 0) : null,
    schnitt_7_tage_davor: rec.avg.n ? {
      tage: rec.avg.n,
      dauer_h: rec.avg.sleepMinutes ? r1(rec.avg.sleepMinutes / 60) : null,
      score: rec.avg.sleepScore ? Math.round(rec.avg.sleepScore) : null,
      ruhepuls: rec.avg.restingHr ? r1(rec.avg.restingHr) : null,
      hrv_ms: rec.avg.hrv ? Math.round(rec.avg.hrv) : null,
      schritte: rec.avg.steps ? Math.round(rec.avg.steps) : null,
    } : null,
    abweichung: {
      ruhepuls_schlaege: rec.diff.restingHr,
      hrv_prozent: rec.diff.hrvPercent,
      schlaf_min: rec.diff.sleepMinutes,
    },
  };
}
