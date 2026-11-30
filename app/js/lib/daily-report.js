// Tagesbericht als Text (zum Kopieren in den Coach-Chat): Gewicht, Essen,
// Training, Wochenbilanz. Rein, ohne DOM – auch in Node testbar.

import { MEALS } from './nutrition.js';
import { isCountable } from './calc.js';
import { fmtNum, fmtDate, fmtSet, fmtDuration } from './format.js';
import { recoveryLine } from './recovery.js';

const ADVICE = { up: 'mehr essen', ok: 'passt', down: 'weniger essen', insufficient: 'zu wenig Messungen', settling: 'Eingewöhnung, noch keine Anpassung' };
const signed = (v, d, unit) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmtNum(Math.abs(v), d)}${unit}`;

/**
 * day: Zeitstempel des Tages · summary: daySummary(...) · entries: Einträge des Tages
 * weight: { today, avg7 } (kg oder null) · advice: bulkAdvice(...) oder null
 * workouts: Trainings des Tages · nameOf(exerciseId) · prCount(workout)
 * week: { trainings, loggedDays, kcal, protein } (Ø der laufenden Woche)
 * recovery: recoveryFor(...) oder null (Garmin)
 */
export function dailyReportText({ day, summary, entries = [], weight = null, advice = null, workouts = [], nameOf = (id) => id, prCount = () => 0, week = null, note = '', recovery = null }) {
  const L = [`Tagesbericht ${fmtDate(day)}`, ''];

  // Gewicht
  if (weight?.today != null || weight?.avg7 != null) {
    L.push(`Gewicht: ${weight.today != null ? fmtNum(weight.today, 1) + ' kg' : 'heute nicht gewogen'}` +
      (weight.avg7 != null ? ` · Ø 7 Tage ${fmtNum(weight.avg7, 1)} kg` : ''));
  }
  if (advice?.status === 'settling') {
    L.push(`  Bulk-Regel: ${ADVICE.settling}`);
  } else if (advice && advice.status !== 'insufficient') {
    L.push(`  Letzte Woche Ø ${fmtNum(advice.week.avg, 1)} kg (${signed(advice.change, 2, ' kg')}/Woche) → ${ADVICE[advice.status]}` +
      (advice.kcal ? ` (${signed(advice.kcal, 0, ' kcal')})` : ''));
  } else if (advice) {
    L.push(`  Bulk-Regel: ${ADVICE.insufficient}`);
  }

  // Erholung (Garmin)
  const rec = recoveryLine(recovery);
  if (rec) L.push('', `Erholung: ${rec}`);

  // Essen
  if (summary && entries.length) {
    const t = summary.total, g = summary.target;
    const st = summary.kcalStatus === 'in' ? ' – im Korridor' : '';
    L.push('', `Essen: ${fmtNum(t.kcal, 0)} / ${fmtNum(g.kcal, 0)} kcal (${signed(t.kcal - g.kcal, 0, '')})${st}`);
    L.push(`  Protein ${fmtNum(t.protein, 0)} / ${g.protein} g · KH ${fmtNum(t.carbs, 0)} / ${g.carbs} g · Fett ${fmtNum(t.fat, 0)} / ${g.fat} g`);
    for (const m of MEALS) {
      const list = entries.filter((e) => e.meal === m.key);
      if (!list.length) continue;
      const kcal = list.reduce((s, e) => s + e.kcal, 0);
      const items = list.map((e) => `${e.name} ${e.unit === 'portion' ? fmtNum(e.amount, 2) + ' Port.' : fmtNum(e.amount, 0) + ' g'}`);
      L.push(`  ${m.label} (${fmtNum(kcal, 0)} kcal): ${items.join(', ')}`);
    }
  } else {
    L.push('', 'Essen: nichts erfasst');
  }

  // Training
  if (workouts.length) {
    for (const w of workouts) {
      const sets = w.exercises.reduce((s, e) => s + e.sets.filter(isCountable).length, 0);
      const prs = prCount(w);
      const dur = w.endedAt > w.startedAt ? ` · ${fmtDuration(w.endedAt - w.startedAt)}` : '';
      L.push('', `Training: ${w.name}${dur} · ${sets} ${sets === 1 ? 'Satz' : 'Sätze'}${prs ? ` · ${prs} ${prs === 1 ? 'Rekord' : 'Rekorde'}` : ''}`);
      for (const e of w.exercises) {
        const work = e.sets.filter(isCountable);
        if (!work.length) continue;
        L.push(`  ${nameOf(e.exerciseId)}: ${work.map((s) => fmtSet(s, { unit: false })).join(', ')}` + (e.notes ? ` (${e.notes})` : ''));
      }
      if (w.notes) L.push(`  Notiz: ${w.notes}`);
    }
  } else {
    L.push('', 'Training: Ruhetag');
  }

  if (note) L.push('', `Notiz: ${note}`);

  // Woche
  if (week) {
    const parts = [`${week.trainings} ${week.trainings === 1 ? 'Training' : 'Trainings'}`];
    if (week.loggedDays) parts.push(`Ø ${fmtNum(week.kcal, 0)} kcal`, `Ø Protein ${fmtNum(week.protein, 0)} g (${week.loggedDays} ${week.loggedDays === 1 ? 'Tag' : 'Tage'} erfasst)`);
    L.push('', `Diese Woche: ${parts.join(' · ')}`);
  }
  // Leere Abschnitte (z. B. ohne Gewicht) hinterlassen keine doppelten Leerzeilen
  return L.join('\n').replace(/\n{3,}/g, '\n\n');
}
