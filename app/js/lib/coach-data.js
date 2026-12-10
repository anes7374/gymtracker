// Datenpaket für den KI-Coach: alles fertig berechnet, damit das Modell nur
// erklärt und nichts selbst rechnet. Rein, ohne DOM – auch in Node testbar.
// Schlaf/Erholung kommt von Garmin über den Pi (lib/recovery.js).

import { daySummary, dailyTotals, MEALS } from './nutrition.js';
import { bulkAdvice, bulkWarnings, dailyWeights, rollingAverage } from './bulk.js';
import { isCountable, sessionStats, progressionTarget, prLabel } from './calc.js';
import { plateaus, recentPRs, dayKey, addDays, startOfWeek } from './stats.js';
import { fatigueSignal } from './analysis.js';
import { recoveryFor, coachSleep } from './recovery.js';

const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
const hhmm = (ts) => { const d = new Date(ts); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const setText = (s) => {
  const w = s.weight;
  const base = w == null || w === 0 ? `${s.reps} Wdh.` : `${String(r2(w)).replace('.', ',')} kg × ${s.reps}`;
  return (s.type === 'drop' ? 'Drop ' : '') + base + (s.rpe ? ` @RPE ${s.rpe}` : '');
};

const RULE_TEXT = {
  up: (r) => `+${r.up} kcal pro Tag (Zunahme unter ${r.min} kg/Woche)`,
  ok: (r) => `keine Änderung (Zunahme im Ziel ${r.min}–${r.max} kg/Woche)`,
  down: (r) => `−${r.down} kcal pro Tag (Zunahme über ${r.max} kg/Woche)`,
  insufficient: (r) => `keine Empfehlung – zu wenige Wiegungen (mind. ${r.minDays} Tage pro Woche)`,
  settling: () => 'keine Empfehlung – Eingewöhnung nach dem Bulk-Start (Wasser/Glykogen)',
};

/**
 * input: { day (YYYY-MM-DD), now, workouts (neueste zuerst egal), prInfo, foodLog,
 *          goals, measurements, rule, notes (Map day -> {text}), ranges (Wdh.-Ziele je Übung),
 *          steps (Gewichtsschritt je Übung), nameOf(exerciseId), exerciseOf(exerciseId),
 *          garmin (Garmin-Tageswerte vom Pi) }
 */
export function coachPayload(input) {
  const { day, now = Date.now(), workouts = [], prInfo = new Map(), foodLog = [], goals, measurements = [], rule, notes = new Map(),
    ranges = {}, stepOf = () => 2.5, nameOf = (id) => id, exerciseOf = () => null, garmin = [], micros = null } = input;
  const garminByDay = new Map(garmin.map((x) => [x.day, x]));
  const [y, m, d] = day.split('-').map(Number);
  const dayTs = new Date(y, m - 1, d, 12).getTime();
  const dayEnd = new Date(y, m - 1, d, 23, 59, 59).getTime();
  const evalNow = Math.min(now, dayEnd);
  const isSunday = new Date(dayTs).getDay() === 0;

  // --- Gewicht & Bulk-Regel
  const daily = dailyWeights(measurements);
  const avg = rollingAverage(daily).filter((p) => p.x <= dayEnd).pop();
  const today = daily.find((p) => dayKey(p.x) === day);
  const advice = bulkAdvice(measurements, rule, evalNow);
  const warn = bulkWarnings(measurements, rule, evalNow);
  const bulk = {
    start: advice.rule.start,
    eingewoehnung: advice.status === 'settling',
    erste_empfehlung_ab: advice.firstAdvice ? dayKey(advice.firstAdvice) : null,
    gewicht_heute_kg: today ? r1(today.y) : null,
    schnitt_7_tage_kg: avg ? r1(avg.y) : null,
    letzte_woche_schnitt_kg: r2(advice.week.avg), letzte_woche_messtage: advice.week.n,
    vorwoche_schnitt_kg: r2(advice.prev.avg), vorwoche_messtage: advice.prev.n,
    aenderung_kg_pro_woche: r2(advice.change),
    regel_empfehlung: { status: advice.status, kcal_aenderung: advice.kcal, text: RULE_TEXT[advice.status](advice.rule) },
    stopp: { schnitt_ueber_grenze: warn.overWeight, grenze_kg: advice.rule.stopWeight, zwei_wochen_zu_schnell: warn.fastGain },
  };

  // --- Essen
  const g = { ...goals };
  const dayEntries = foodLog.filter((e) => e.day === day).sort((a, b) => a.at - b.at);
  const sum = daySummary(dayEntries, g);
  const essen = dayEntries.length ? {
    kcal: sum.total.kcal, protein_g: Math.round(sum.total.protein), carbs_g: Math.round(sum.total.carbs), fett_g: Math.round(sum.total.fat),
    im_korridor: sum.kcalStatus === 'in', status: { in: 'im Korridor', under: 'darunter', over: 'darüber' }[sum.kcalStatus],
    eintraege: dayEntries.length,
    // Hinweis: Uhrzeit = wann eingetragen, nicht unbedingt wann gegessen
    letzter_eintrag_uhrzeit: hhmm(dayEntries[dayEntries.length - 1].at),
    mahlzeiten: MEALS.map((ml) => {
      const list = dayEntries.filter((e) => e.meal === ml.key);
      if (!list.length) return null;
      return { name: ml.label, kcal: Math.round(list.reduce((s, e) => s + e.kcal, 0)), protein_g: Math.round(list.reduce((s, e) => s + e.protein, 0)),
        lebensmittel: list.map((e) => `${e.name} ${e.unit === 'portion' ? e.amount + ' Port.' : Math.round(e.amount) + ' g'}`
          + (Array.isArray(e.ingredients) && e.ingredients.length ? ` (${e.ingredients.map((i) => `${i.grams} g ${i.name}`).join(', ')})` : '')) };
    }).filter(Boolean),
  } : null;

  // --- Training des Tages
  const dayWorkouts = workouts.filter((w) => dayKey(w.startedAt) === day).sort((a, b) => a.startedAt - b.startedAt);
  const prior = (w) => workouts.filter((x) => x.startedAt < w.startedAt);
  const lastSetsOf = (w, exerciseId) => {
    const before = prior(w).sort((a, b) => b.startedAt - a.startedAt);
    for (const x of before) { const e = x.exercises.find((ee) => ee.exerciseId === exerciseId); if (e) return e.sets; }
    return null;
  };
  const training = dayWorkouts.map((w) => {
    const info = prInfo.get(w.id);
    return {
      name: w.name, start: hhmm(w.startedAt), ende: w.endedAt ? hhmm(w.endedAt) : null,
      dauer_min: w.endedAt > w.startedAt ? Math.round((w.endedAt - w.startedAt) / 60000) : null,
      notiz: w.notes || null,
      uebungen: w.exercises.map((e, ei) => {
        const work = e.sets.filter(isCountable);
        if (!work.length) return null;
        const range = ranges[e.exerciseId] || null;
        const prTypes = [...new Set((info?.byExercise?.[ei] || []).flat())];
        const prog = range ? progressionTarget(work, range, stepOf(e.exerciseId)) : null;
        const last = lastSetsOf(w, e.exerciseId);
        return {
          name: nameOf(e.exerciseId),
          saetze: work.map(setText),
          letztes_mal: last ? last.filter(isCountable).map(setText) : null,
          wdh_ziel: range ? `${range[0]}–${range[1]}` : null,
          alle_saetze_oben_geschafft: range ? !!prog : null,
          naechstes_mal: prog ? `${String(prog.weight).replace('.', ',')} kg × ${prog.reps}` : null,
          rekorde: prTypes.map((t) => prLabel(t, exerciseOf(e.exerciseId))),
          notiz: e.notes || null,
        };
      }).filter(Boolean),
    };
  });

  // --- Letzte 7 Tage (inkl. heute)
  const from = addDays(dayTs, -6);
  const foodDays = new Map(dailyTotals(foodLog, from, dayTs).map((x) => [x.day, x]));
  const letzte7 = [];
  for (let t = from; dayKey(t) <= day; t = addDays(t, 1)) {
    const k = dayKey(t);
    const f = foodDays.get(k);
    const wd = daily.find((p) => dayKey(p.x) === k);
    letzte7.push({
      datum: k, wochentag: WEEKDAYS[new Date(t).getDay()],
      gewicht_kg: wd ? r1(wd.y) : null,
      kcal: f?.count ? f.kcal : null, protein_g: f?.count ? Math.round(f.protein) : null,
      carbs_g: f?.count ? Math.round(f.carbs) : null, fett_g: f?.count ? Math.round(f.fat) : null,
      training: workouts.filter((w) => dayKey(w.startedAt) === k).map((w) => w.name).join(', ') || null,
      schlaf_h: garminByDay.get(k)?.sleep ? r1(garminByDay.get(k).sleep.minutes / 60) : null,
      schlaf_score: garminByDay.get(k)?.sleep?.score ?? null,
      nickerchen_min: garminByDay.get(k)?.naps?.minutes ?? null,
      ruhepuls: garminByDay.get(k)?.restingHr ?? null,
      hrv_ms: garminByDay.get(k)?.hrv?.lastNight ?? null,
      schritte: garminByDay.get(k)?.steps ?? null,
      notiz: notes.get(k)?.text || null,
    });
  }

  // --- Kraft über die letzte Woche
  const weekFrom = addDays(dayTs, -6);
  const evalWorkouts = workouts.filter((w) => w.startedAt <= dayEnd);
  const prs = recentPRs(evalWorkouts, prInfo, new Date(weekFrom).setHours(0, 0, 0, 0))
    .map((p) => ({ datum: dayKey(p.date), uebung: nameOf(p.exerciseId), art: p.types.map((t) => prLabel(t, exerciseOf(p.exerciseId))), satz: setText(p.set) }));
  const fatigue = fatigueSignal(evalWorkouts, { now: evalNow });
  const kraft = {
    rekorde_7_tage: prs,
    plateaus: plateaus(evalWorkouts, { now: evalNow }).map((p) => ({ uebung: nameOf(p.exerciseId), wochen_ohne_bestwert: p.weeks })),
    mehrere_uebungen_schwaecher: fatigue.active,
    schwaechere_uebungen: fatigue.dropped.map((x) => ({ uebung: nameOf(x.exerciseId), aenderung_prozent: Math.round(x.change * 1000) / 10 })),
  };

  // --- Woche (Mo bis heute)
  const ws = startOfWeek(dayTs);
  const weekDays = dailyTotals(foodLog, ws, dayTs).filter((x) => x.count);
  const woche = {
    trainings: workouts.filter((w) => w.startedAt >= ws && w.startedAt <= dayEnd).length,
    tage_mit_essen: weekDays.length,
    schnitt_kcal: weekDays.length ? Math.round(weekDays.reduce((s, x) => s + x.kcal, 0) / weekDays.length) : null,
    schnitt_protein_g: weekDays.length ? Math.round(weekDays.reduce((s, x) => s + x.protein, 0) / weekDays.length) : null,
    tage_im_korridor: weekDays.filter((x) => Math.abs(x.kcal - g.kcal) <= (g.corridor ?? 150)).length,
  };

  return {
    modus: isSunday ? 'WOCHE' : 'TAG',
    datum: day, wochentag: WEEKDAYS[new Date(dayTs).getDay()],
    ziele: { kcal: g.kcal, korridor: g.corridor ?? 150, protein_g: g.protein, fett_g: g.fat, carbs_g: sum.target.carbs },
    bulk,
    heute: { essen, training, ruhetag: !training.length, notiz: notes.get(day)?.text || null },
    letzte_7_tage: letzte7,
    kraft,
    woche,
    schlaf: coachSleep(recoveryFor(garmin, day)), // Garmin über den Pi; null = keine Daten
    mikros: micros, // Vitamine, Mineralstoffe, Ballaststoffe, Gemüse/Obst (coachMicros); null = keine Daten
    hinweis_daten: 'Essens-Uhrzeiten sind Eintragszeiten. Fehlende Werte = nicht erfasst.',
  };
}
