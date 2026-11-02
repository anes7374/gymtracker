// Tiefere Auswertungen: Wiederholungs-Rekorde, Trend & Prognose, Muskelgruppen
// je Woche, Ermüdungs-/Deload-Signal, Monatsbericht, Zeitraum-Vergleich.
// Rein, ohne DOM – auch in Node testbar.

import { isCountable, setMetrics, sessionStats, sortAsc, exerciseHistory } from './calc.js';
import { periodSummary, startOfWeek, addDays, dayKey, DAY } from './stats.js';

// --- Wiederholungs-Rekorde ------------------------------------------------------------

/**
 * Bestes Gewicht für mindestens r Wiederholungen (r = 1 … maxReps).
 * Ein Satz 80 kg × 8 zählt also für 1 bis 8 Wdh. Dazu eine Schätzung aus dem
 * besten 1RM (Epley rückwärts) für Wiederholungszahlen ohne echten Satz.
 * Sätze ohne Gewicht (reines Körpergewicht) zählen nicht.
 */
export function repRecords(workouts, exerciseId, maxReps = 15) {
  const rows = Array.from({ length: maxReps }, (_, i) => ({ reps: i + 1, weight: null, date: null, workoutId: null, estimate: null }));
  let best1RM = 0;
  for (const h of exerciseHistory(workouts, exerciseId)) {
    for (const s of h.sets) {
      if (!isCountable(s) || !s.weight) continue;
      const e = setMetrics(s).e1rm;
      if (e > best1RM) best1RM = e;
      for (let r = 1; r <= Math.min(s.reps, maxReps); r++) {
        const row = rows[r - 1];
        if (row.weight == null || s.weight > row.weight + 1e-9) Object.assign(row, { weight: s.weight, date: h.date, workoutId: h.workoutId });
      }
    }
  }
  if (best1RM > 0) for (const row of rows) row.estimate = row.reps === 1 ? best1RM : best1RM / (1 + row.reps / 30);
  return rows;
}

// --- Trend & Prognose -------------------------------------------------------------------

/** Lineare Regression über {x, y}-Punkte. Steigung je Millisekunde, r² als Güte. */
export function linearTrend(points) {
  const n = points.length;
  if (n < 2) return null;
  const mx = points.reduce((s, p) => s + p.x, 0) / n;
  const my = points.reduce((s, p) => s + p.y, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (const p of points) { sxy += (p.x - mx) * (p.y - my); sxx += (p.x - mx) ** 2; syy += (p.y - my) ** 2; }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const r2 = syy === 0 ? 1 : (sxy * sxy) / (sxx * syy);
  return { slope, intercept, r2, n, at: (x) => intercept + slope * x };
}

/** Nächste „runde“ Marke über einem Wert (2,5er-Schritte unter 50, sonst 5er). */
export function nextMilestone(value) {
  const step = Math.abs(value) < 50 ? 2.5 : 5;
  return Math.floor(value / step + 1e-9) * step + step;
}

/**
 * Prognose: Wann wird `target` erreicht, wenn der Trend so weitergeht?
 * Nur bei klarem Aufwärtstrend (mind. 4 Punkte, r² ≥ 0,3) und innerhalb eines Jahres.
 * Rückgabe: { date, perWeek, target, r2 } oder null.
 */
export function forecast(points, target, { now = Date.now(), maxDays = 365 } = {}) {
  const t = linearTrend(points);
  if (!t || t.n < 4 || t.r2 < 0.3 || !(t.slope > 0)) return null;
  const x = (target - t.intercept) / t.slope;
  const date = Math.max(x, now);
  if (date - now > maxDays * DAY) return null;
  return { date, perWeek: t.slope * 7 * DAY, target, r2: t.r2 };
}

// --- Muskelgruppen je Woche -----------------------------------------------------------------

/**
 * Arbeitssätze je Muskelgruppe und Woche. secondaryOf(exerciseId) liefert die
 * Hilfsmuskeln, die – wenn `secondary` aktiv – mit `weight` (0,5) zählen.
 * Rückgabe: { weeks: [Wochenanfänge], rows: [{ category, values: [...], total }] } (absteigend nach Summe)
 */
export function muscleSetsByWeek(workouts, categoryOf, { from, to, secondary = false, secondaryOf = () => [], weight = 0.5 }) {
  const weeks = [];
  for (let ws = startOfWeek(from); ws <= to; ws = addDays(ws, 7)) weeks.push(ws);
  const index = new Map(weeks.map((w, i) => [w, i]));
  const rows = new Map();
  const add = (cat, i, v) => {
    if (!rows.has(cat)) rows.set(cat, Array(weeks.length).fill(0));
    rows.get(cat)[i] += v;
  };
  for (const w of workouts) {
    if (w.startedAt < from || w.startedAt > to) continue;
    const i = index.get(startOfWeek(w.startedAt));
    if (i == null) continue;
    for (const e of w.exercises) {
      const n = e.sets.filter(isCountable).length;
      if (!n) continue;
      add(categoryOf(e.exerciseId) || 'Sonstige', i, n);
      if (secondary) for (const c of secondaryOf(e.exerciseId) || []) add(c, i, n * weight);
    }
  }
  return {
    weeks,
    rows: [...rows].map(([category, values]) => ({ category, values, total: values.reduce((a, b) => a + b, 0) }))
      .sort((a, b) => b.total - a.total),
  };
}

// --- Ermüdung / Deload ------------------------------------------------------------------------

/**
 * Sinkt die Leistung bei mehreren Übungen gleichzeitig? Vergleich je Übung:
 * Ø verlässliches 1RM der letzten 14 Tage vs. Ø der bis zu 4 Trainings davor
 * (innerhalb von 10 Wochen). Signal, wenn mind. 3 Übungen um ≥ 4 % gefallen sind
 * und das mindestens die Hälfte der bewerteten Übungen ist.
 */
export function fatigueSignal(workouts, { now = Date.now(), drop = 0.04 } = {}) {
  const sessions = new Map();
  for (const w of sortAsc(workouts)) {
    if (w.startedAt > now || w.startedAt < now - 10 * 7 * DAY) continue;
    for (const e of w.exercises) {
      const v = sessionStats(e.sets).best1RMReliable;
      if (!(v > 0)) continue;
      if (!sessions.has(e.exerciseId)) sessions.set(e.exerciseId, []);
      sessions.get(e.exerciseId).push({ x: w.startedAt, v });
    }
  }
  const avg = (a) => a.reduce((s, p) => s + p.v, 0) / a.length;
  const evaluated = [];
  for (const [exerciseId, list] of sessions) {
    const recent = list.filter((s) => s.x >= now - 14 * DAY);
    const prior = list.filter((s) => s.x < now - 14 * DAY).slice(-4);
    if (!recent.length || prior.length < 2) continue;
    evaluated.push({ exerciseId, change: avg(recent) / avg(prior) - 1 });
  }
  const dropped = evaluated.filter((e) => e.change <= -drop).sort((a, b) => a.change - b.change);
  const active = dropped.length >= 3 && dropped.length >= evaluated.length / 2;
  return {
    active,
    evaluated: evaluated.length,
    dropped,
    avgChange: dropped.length ? dropped.reduce((s, e) => s + e.change, 0) / dropped.length : 0,
  };
}

// --- Monatsbericht ----------------------------------------------------------------------------

/** Bestes verlässliches 1RM je Übung im Zeitraum. */
function best1RMByExercise(workouts, from, to) {
  const map = new Map();
  for (const w of workouts) {
    if (w.startedAt < from || w.startedAt >= to) continue;
    for (const e of w.exercises) {
      const v = sessionStats(e.sets).best1RMReliable;
      if (v > 0) map.set(e.exerciseId, Math.max(map.get(e.exerciseId) || 0, v));
    }
  }
  return map;
}

/**
 * Bericht für einen Kalendermonat (month 0–11): Kennzahlen, Vergleich zum
 * Vormonat, Fortschritt je Übung (bestes 1RM vs. Vormonat), Sätze je
 * Muskelgruppe pro Woche, Trainingstage. `partial`: Monat läuft noch.
 */
export function monthReport(workouts, year, month, { categoryOf = () => 'Sonstige', prInfo = null, now = Date.now() } = {}) {
  const from = new Date(year, month, 1).getTime();
  const to = new Date(year, month + 1, 1).getTime();
  const prevFrom = new Date(year, month - 1, 1).getTime();
  const cur = periodSummary(workouts, from, to, prInfo);
  const prev = periodSummary(workouts, prevFrom, from, prInfo);
  const nowBest = best1RMByExercise(workouts, from, to);
  const prevBest = best1RMByExercise(workouts, prevFrom, from);
  const sessions = new Map();
  const days = new Set();
  const muscles = new Map();
  for (const w of workouts) {
    if (w.startedAt < from || w.startedAt >= to) continue;
    days.add(dayKey(w.startedAt));
    for (const id of new Set(w.exercises.map((e) => e.exerciseId))) sessions.set(id, (sessions.get(id) || 0) + 1);
    for (const e of w.exercises) {
      const n = e.sets.filter(isCountable).length;
      const cat = categoryOf(e.exerciseId) || 'Sonstige';
      if (n) muscles.set(cat, (muscles.get(cat) || 0) + n);
    }
  }
  const exercises = [...nowBest]
    .map(([exerciseId, best]) => ({
      exerciseId, best, sessions: sessions.get(exerciseId) || 0,
      change: prevBest.get(exerciseId) ? best / prevBest.get(exerciseId) - 1 : null,
    }))
    .sort((a, b) => b.sessions - a.sessions || (b.change ?? -1) - (a.change ?? -1));
  // Laufender Monat: Ø pro Woche nur über die bisherigen Tage
  const weeks = Math.max(1, (Math.min(to, now) - from) / (7 * DAY));
  return {
    year, month, from, to,
    partial: now < to,
    current: cur,
    previous: prev,
    exercises,
    improved: exercises.filter((e) => e.change != null && e.change > 0.005).length,
    compared: exercises.filter((e) => e.change != null).length,
    muscles: [...muscles].map(([category, sets]) => ({ category, perWeek: sets / weeks })).sort((a, b) => b.perWeek - a.perWeek),
    days: [...days].sort(),
  };
}

// --- Zeitraum-Vergleich für eine Übung -------------------------------------------------------

/** Kennzahlen einer Übung in einem Zeitraum [from, to). */
export function exercisePeriodStats(workouts, exerciseId, from, to) {
  let sessions = 0, sets = 0, reps = 0, volume = 0, best1RM = 0, maxWeight = null;
  for (const h of exerciseHistory(workouts, exerciseId)) {
    if (h.date < from || h.date >= to) continue;
    sessions++;
    sets += h.stats.count;
    volume += h.stats.volume;
    best1RM = Math.max(best1RM, h.stats.best1RMReliable);
    if (h.stats.hasWeight) maxWeight = maxWeight == null ? h.stats.maxWeight : Math.max(maxWeight, h.stats.maxWeight);
    reps += h.sets.filter(isCountable).reduce((s, x) => s + x.reps, 0);
  }
  return { sessions, sets, volume, best1RM: best1RM || null, maxWeight, avgReps: sets ? reps / sets : null };
}
