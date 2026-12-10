// Garmin-Tageswerte: Rohdaten vom Abholskript (Python, garminconnect) in ein
// schlankes, einheitliches Format bringen und zusammenführen. Rein, ohne I/O.
//
// Ein Tag = das Kalenderdatum des Aufwachens. Der Schlaf „vom 30.11.“ ist die
// Nacht vom 29. auf den 30.

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const KEEP_DAYS = 400;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const int = (v) => (num(v) == null ? null : Math.round(v));
const min = (sec) => (num(sec) == null ? null : Math.round(sec / 60));
const r1 = (v) => (num(v) == null ? null : Math.round(v * 10) / 10);
const str = (v, max = 40) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** Garmins „lokale“ Zeitstempel sind Ortszeit, als wäre sie UTC -> „HH:MM“. */
function localClock(ts) {
  if (num(ts) == null) return null;
  const d = new Date(ts);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

/** Nickerchen: Garmin liefert GMT-Zeit + Versatz in Minuten -> lokale „HH:MM“. */
function napClock(gmt, offsetMin) {
  if (typeof gmt !== 'string') return null;
  const t = Date.parse(/Z$/.test(gmt) ? gmt : gmt + 'Z');
  return Number.isFinite(t) ? localClock(t + (num(offsetMin) ?? 0) * 60000) : null;
}

function napsOf(sl) {
  const list = (Array.isArray(sl.dailyNapDTOS) ? sl.dailyNapDTOS : []).slice(0, 6)
    .map((n) => compact({
      minutes: min(n?.napTimeSec),
      start: napClock(n?.napStartTimestampGMT, n?.napStartTimeOffset),
      end: napClock(n?.napEndTimestampGMT, n?.napEndTimeOffset),
    }))
    .filter((n) => n?.minutes > 0);
  const minutes = list.length ? list.reduce((s, n) => s + n.minutes, 0) : min(sl.napTimeSeconds);
  return minutes > 0 ? { minutes, list } : null;
}

function compact(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (v != null) out[k] = v;
  return Object.keys(out).length ? out : null;
}

/**
 * input: { date, stats, sleep (dailySleepDTO), hrv (hrvSummary) } – alles optional außer date.
 * Rückgabe: Tageswert oder null (ungültig oder ganz leer).
 */
export function normalizeGarminDay(input) {
  if (!input || typeof input !== 'object' || !DAY_RE.test(input.date || '')) return null;
  const st = input.stats && typeof input.stats === 'object' ? input.stats : {};
  const sl = input.sleep && typeof input.sleep === 'object' ? input.sleep : {};
  const hv = input.hrv && typeof input.hrv === 'object' ? input.hrv : {};

  const sleepMin = min(sl.sleepTimeSeconds);
  const sleep = sleepMin > 0 ? compact({
    minutes: sleepMin,
    deep: min(sl.deepSleepSeconds), light: min(sl.lightSleepSeconds), rem: min(sl.remSleepSeconds), awake: min(sl.awakeSleepSeconds),
    score: int(sl.sleepScores?.overall?.value),
    quality: str(sl.sleepScores?.overall?.qualifierKey),
    start: localClock(sl.sleepStartTimestampLocal), end: localClock(sl.sleepEndTimestampLocal),
    hrv: int(sl.avgSleepHRV), respiration: r1(sl.averageRespirationValue),
  }) : null;

  const naps = napsOf(sl);

  const hrv = compact({ lastNight: int(hv.lastNightAvg), weekly: int(hv.weeklyAvg), status: str(hv.status) });

  const bodyBattery = compact({
    high: int(st.bodyBatteryHighestValue), low: int(st.bodyBatteryLowestValue), wake: int(st.bodyBatteryAtWakeTime),
  });

  const day = {
    day: input.date,
    sleep,
    naps,
    hrv,
    restingHr: int(st.restingHeartRate) || null,
    steps: int(st.totalSteps),
    stepGoal: int(st.dailyStepGoal),
    activeKcal: int(st.activeKilocalories),
    intensity: compact({ moderate: int(st.moderateIntensityMinutes), vigorous: int(st.vigorousIntensityMinutes) }),
    stress: int(st.averageStressLevel) > 0 ? int(st.averageStressLevel) : null,
    bodyBattery,
  };
  const hasData = day.sleep || day.naps || day.hrv || day.restingHr || day.steps || day.bodyBattery;
  if (!hasData) return null;
  for (const k of Object.keys(day)) if (day[k] == null) delete day[k];
  return day;
}

const same = (a, b) => {
  const { updatedAt: _a, ...x } = a;
  const { updatedAt: _b, ...y } = b;
  return JSON.stringify(x) === JSON.stringify(y);
};

/**
 * Neue Tageswerte in die Liste einarbeiten (gleicher Tag = ersetzen, wenn anders).
 * Rückgabe: { all (nach Tag sortiert, höchstens KEEP_DAYS), added, changed }
 */
export function mergeGarmin(current, days, { now = Date.now() } = {}) {
  const byDay = new Map((current || []).map((d) => [d.day, d]));
  let added = 0;
  let changed = 0;
  for (const d of days) {
    if (!d) continue;
    const cur = byDay.get(d.day);
    if (!cur) { byDay.set(d.day, { ...d, updatedAt: now }); added++; continue; }
    if (same(cur, d)) continue;
    byDay.set(d.day, { ...d, updatedAt: now });
    changed++;
  }
  const all = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(-KEEP_DAYS);
  return { all, added, changed };
}

/** Alles, was seit `since` (ms) neu oder geändert ist. */
export function garminSince(all, since = 0) {
  return (all || []).filter((d) => (d.updatedAt || 0) > since);
}

/** Meldung des Abholskripts prüfen (für /status und die App). */
export function normalizeFetchStatus(input, now = Date.now()) {
  const kinds = ['ok', 'auth', 'rate', 'network', 'error'];
  const kind = kinds.includes(input?.kind) ? input.kind : (input?.ok ? 'ok' : 'error');
  return { ok: kind === 'ok', kind, message: str(input?.message, 200), at: now };
}
