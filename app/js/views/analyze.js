// Analyse: Kennzahl × Übung × Zeitraum frei kombinieren.
//   Wie entwickelt sich eine Übung (mit Trendlinie)?
//   Wie schlagen sich zwei Übungen im Vergleich (in % seit Start)?
//   Wie unterscheiden sich zwei Zeiträume?

import { h, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { lineChart } from '../ui/chart.js';
import { pickExercises } from '../ui/picker.js';
import { navigate } from '../router.js';
import * as repo from '../repo.js';
import { exerciseHistory, progressSeries, SERIES } from '../lib/calc.js';
import { periodSummary, addMonths, DAY } from '../lib/stats.js';
import { linearTrend, exercisePeriodStats } from '../lib/analysis.js';
import { fmtNum, fmtDateShort, count } from '../lib/format.js';

const METRICS = [['e1rm', '1RM'], ['weight', 'Gewicht'], ['volume', 'Volumen'], ['reps', 'Wdh.']];
const RANGES = [['3m', '3 M', 3], ['6m', '6 M', 6], ['1y', '1 J', 12], ['all', 'Alle', null]];
const PERIODS = [['4w', '4 Wochen'], ['month', 'Monat'], ['3m', '3 Monate'], ['year', '12 Monate']];

const state = { a: null, b: null, metric: 'e1rm', range: '6m', period: '4w', scope: 'exercise' };

/** Zeitraum-Paare: [vorher, jetzt] als [from, to). */
function periodPair(key, now = Date.now()) {
  const end = now + 1;
  if (key === '4w') return [[end - 56 * DAY, end - 28 * DAY], [end - 28 * DAY, end]];
  if (key === '3m') return [[addMonths(end, -6), addMonths(end, -3)], [addMonths(end, -3), end]];
  if (key === 'year') return [[addMonths(end, -24), addMonths(end, -12)], [addMonths(end, -12), end]];
  // Monat: letzter voller Kalendermonat vs. der davor
  const d = new Date(now);
  const m0 = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const m1 = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
  const m2 = new Date(d.getFullYear(), d.getMonth() - 2, 1).getTime();
  return [[m2, m1], [m1, m0]];
}

const fmtRange = ([from, to]) => `${fmtDateShort(from).slice(0, 6)}–${fmtDateShort(to - 1)}`;
const fmtVolume = (kg) => (kg >= 10000 ? `${fmtNum(kg / 1000, 1)} t` : `${fmtNum(kg, 0)} kg`);
const signedPct = (v, d = 1) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmtNum(Math.abs(v), d)} %`;

export async function analyzeView() {
  const workouts = await repo.workouts();
  const body = h('div', { class: 'page analyze' });
  if (!workouts.length) {
    body.append(h('div', { class: 'empty' }, icon('chart', { size: 40 }), h('p', null, 'Noch keine Trainings zum Auswerten.')));
    return { title: 'Analyse', back: '/progress', tab: 'progress', body };
  }
  // Start: meisttrainierte Übung der letzten 3 Monate
  if (!state.a || !repo.exercise(state.a)) {
    const freq = new Map();
    for (const w of workouts) {
      if (w.startedAt < Date.now() - 90 * DAY) break;
      for (const e of w.exercises) freq.set(e.exerciseId, (freq.get(e.exerciseId) || 0) + 1);
    }
    state.a = [...freq].sort((x, y) => y[1] - x[1])[0]?.[0] || workouts[0].exercises[0]?.exerciseId || null;
  }

  const exCard = h('section', { class: 'card stat-card' });
  const periodCard = h('section', { class: 'card stat-card' });
  body.append(exCard, periodCard);

  const histCache = new Map();
  const historyOf = (id) => {
    if (!histCache.has(id)) histCache.set(id, exerciseHistory(workouts, id));
    return histCache.get(id);
  };

  const pick = async (slot) => {
    const [id] = await pickExercises({ title: slot === 'a' ? 'Übung wählen' : 'Vergleichen mit …', multi: false, exclude: [state.a, state.b].filter(Boolean) });
    if (id) { state[slot] = id; renderAll(); }
  };

  function renderExercises() {
    const { a, b } = state;
    const exA = repo.exercise(a), exB = b ? repo.exercise(b) : null;
    const months = RANGES.find((r) => r[0] === state.range)[2];
    const since = months ? addMonths(Date.now(), -months) : -Infinity;
    const series = (id, ex) => progressSeries(historyOf(id), state.metric, { since, assisted: !!ex?.assisted });
    const ptsA = a ? series(a, exA) : [];
    const ptsB = b ? series(b, exB) : [];
    const unit = SERIES[state.metric].unit;
    const dec = state.metric === 'volume' ? 0 : 1;
    const fmtAbs = (v) => `${fmtNum(v, dec)} ${unit}`;

    const picker = h('div', { class: 'pick-row' },
      h('button', { class: 'pick-btn a', onclick: () => pick('a') }, h('i', { class: 'swatch' }), h('span', null, a ? repo.exerciseName(a) : 'Übung wählen'), icon('down', { size: 16 })),
      b
        ? h('span', { class: 'pick-btn b' },
          h('button', { class: 'pick-main', onclick: () => pick('b') }, h('i', { class: 'swatch series-b' }), h('span', null, repo.exerciseName(b))),
          h('button', { class: 'icon-btn small', 'aria-label': 'Vergleich entfernen', onclick: () => { state.b = null; renderAll(); } }, icon('close', { size: 18 })))
        : h('button', { class: 'pick-btn add', onclick: () => pick('b') }, icon('plus', { size: 18 }), 'Vergleichen mit …'));
    const seg = h('div', { class: 'segmented', role: 'tablist' }, METRICS.map(([k, label]) => h('button', {
      class: 'seg' + (k === state.metric ? ' active' : ''), role: 'tab', 'aria-selected': String(k === state.metric),
      onclick: () => { state.metric = k; renderExercises(); },
    }, label)));
    const ranges = h('div', { class: 'chips compact' }, RANGES.map(([k, label]) => h('button', {
      class: 'chip' + (k === state.range ? ' active' : ''), onclick: () => { state.range = k; renderExercises(); },
    }, label)));

    const parts = [h('div', { class: 'card-head' }, h('h2', null, 'Übungen'), h('p', { class: 'muted small' }, b ? 'Veränderung in % seit dem ersten Training im Zeitraum' : SERIES[state.metric].label)),
      picker, seg, ranges];

    if (!ptsA.length) {
      parts.push(h('div', { class: 'empty small' }, h('p', null, 'Keine Daten für diese Kennzahl im Zeitraum.')));
      clear(exCard).append(...parts);
      return;
    }

    const stat = (pts) => {
      const first = pts[0].y, last = pts[pts.length - 1].y;
      const t = pts.length >= 3 ? linearTrend(pts) : null;
      return { first, last, change: first ? (last / Math.abs(first) - Math.sign(first)) * 100 : null, n: pts.length, perWeek: t ? t.slope * 7 * DAY : null, r2: t?.r2 };
    };
    if (b && ptsB.length) {
      // Beide relativ zum eigenen Startwert -> vergleichbar trotz unterschiedlicher Gewichte
      const idx = (pts) => pts.map((p) => ({ x: p.x, y: pts[0].y ? (p.y / Math.abs(pts[0].y) - Math.sign(pts[0].y)) * 100 : 0, raw: p.y }));
      parts.push(lineChart(idx(ptsA), {
        format: (v) => signedPct(v),
        axisFormat: (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmtNum(Math.abs(v), 0)} %`,
        name: repo.exerciseName(a),
        others: [{ name: repo.exerciseName(b), points: idx(ptsB), cls: 'series-b' }],
        label: `Vergleich ${repo.exerciseName(a)} und ${repo.exerciseName(b)} in Prozent`,
      }));
    } else {
      const t = ptsA.length >= 4 ? linearTrend(ptsA) : null;
      parts.push(lineChart(ptsA, {
        format: fmtAbs,
        axisFormat: (v) => (v >= 10000 ? fmtNum(v / 1000, 1) + 'k' : fmtNum(v, 1)),
        trend: t ? { at: t.at, from: ptsA[0].x } : null,
        label: `${SERIES[state.metric].label} ${repo.exerciseName(a)}`,
      }));
      if (b) parts.push(h('p', { class: 'muted small' }, `${repo.exerciseName(b)}: keine Daten für diese Kennzahl im Zeitraum.`));
    }

    // Kennzahlen-Tabelle je Übung
    const rows = [[a, ptsA, 'a'], ...(b && ptsB.length ? [[b, ptsB, 'b']] : [])].map(([id, pts, slot]) => {
      const s = stat(pts);
      return h('tr', null,
        h('td', null, h('i', { class: 'swatch' + (slot === 'b' ? ' series-b' : '') }), repo.exerciseName(id)),
        h('td', null, `${fmtNum(s.first, dec)} → ${fmtNum(s.last, dec)}`),
        h('td', { class: s.change > 0 ? 'up' : s.change < 0 ? 'down' : '' }, s.change != null ? signedPct(s.change) : '–'),
        h('td', null, s.perWeek != null ? `${s.perWeek >= 0 ? '+' : '−'}${fmtNum(Math.abs(s.perWeek), state.metric === 'volume' ? 0 : 2)}` : '–'));
    });
    parts.push(h('div', { class: 'table-scroll' }, h('table', { class: 'data-table' },
      h('thead', null, h('tr', null, h('th', null, 'Übung'), h('th', null, `Start → Ende (${unit})`), h('th', null, 'Δ'), h('th', { title: 'Steigung der Trendlinie' }, `${unit}/Wo.`))),
      h('tbody', null, rows))));

    // Rohdaten
    const dates = [...new Set([...ptsA, ...ptsB].map((p) => p.x))].sort((x, y) => y - x);
    const byA = new Map(ptsA.map((p) => [p.x, p])), byB = new Map(ptsB.map((p) => [p.x, p]));
    parts.push(h('details', { class: 'data-details' },
      h('summary', null, `Daten als Tabelle (${count(dates.length, 'Training', 'Trainings')})`),
      h('div', { class: 'table-scroll' }, h('table', { class: 'data-table' },
        h('thead', null, h('tr', null, h('th', null, 'Datum'), h('th', null, repo.exerciseName(a)), b ? h('th', null, repo.exerciseName(b)) : null)),
        h('tbody', null, dates.map((x) => {
          const pa = byA.get(x), pb = byB.get(x);
          return h('tr', { onclick: () => navigate('/history/' + (pa || pb).workoutId) },
            h('td', null, fmtDateShort(x)), h('td', null, pa ? fmtAbs(pa.y) : ''), b ? h('td', null, pb ? fmtAbs(pb.y) : '') : null);
        }))))));
    clear(exCard).append(...parts);
  }

  function renderPeriods() {
    const [before, after] = periodPair(state.period);
    const chips = h('div', { class: 'chips compact' }, PERIODS.map(([k, label]) => h('button', {
      class: 'chip' + (k === state.period ? ' active' : ''), onclick: () => { state.period = k; renderPeriods(); },
    }, label)));
    const scope = h('div', { class: 'segmented small', role: 'tablist' },
      [['exercise', state.a ? repo.exerciseName(state.a) : 'Übung'], ['all', 'Alle Trainings']].map(([k, label]) => h('button', {
        class: 'seg' + (k === state.scope ? ' active' : ''), role: 'tab', 'aria-selected': String(k === state.scope),
        onclick: () => { state.scope = k; renderPeriods(); },
      }, label)));

    let rows;
    if (state.scope === 'all' || !state.a) {
      const p = periodSummary(workouts, ...before), c = periodSummary(workouts, ...after);
      rows = [
        ['Trainings', p.count, c.count, (v) => fmtNum(v, 0)],
        ['Ø pro Woche', p.perWeek, c.perWeek, (v) => fmtNum(v, 1)],
        ['Arbeitssätze', p.sets, c.sets, (v) => fmtNum(v, 0)],
        ['Volumen', p.volume, c.volume, fmtVolume],
        ['Trainingszeit', p.duration / 3600000, c.duration / 3600000, (v) => `${fmtNum(v, 1)} h`],
      ];
    } else {
      const p = exercisePeriodStats(workouts, state.a, ...before), c = exercisePeriodStats(workouts, state.a, ...after);
      rows = [
        ['Trainings', p.sessions, c.sessions, (v) => fmtNum(v, 0)],
        ['Arbeitssätze', p.sets, c.sets, (v) => fmtNum(v, 0)],
        ['Volumen', p.volume, c.volume, fmtVolume],
        ['Bestes 1RM', p.best1RM, c.best1RM, (v) => `${fmtNum(v, 1)} kg`],
        ['Schwerstes Gewicht', p.maxWeight, c.maxWeight, (v) => `${fmtNum(v)} kg`],
        ['Ø Wdh. pro Satz', p.avgReps, c.avgReps, (v) => fmtNum(v, 1)],
      ];
    }
    const table = h('table', { class: 'data-table compare-table' },
      h('thead', null, h('tr', null, h('th', null, ''), h('th', null, 'Vorher', h('small', null, fmtRange(before))), h('th', null, 'Jetzt', h('small', null, fmtRange(after))), h('th', null, 'Δ'))),
      h('tbody', null, rows.map(([label, p, c, fmt]) => {
        const d = p && c != null ? ((c - p) / Math.abs(p)) * 100 : null;
        return h('tr', null,
          h('td', null, label),
          h('td', null, p != null ? fmt(p) : '–'),
          h('td', null, c != null ? h('strong', null, fmt(c)) : '–'),
          h('td', { class: d > 0.5 ? 'up' : d < -0.5 ? 'down' : '' }, d != null ? signedPct(d, 0) : '–'));
      })));
    clear(periodCard).append(
      h('div', { class: 'card-head' }, h('h2', null, 'Zeiträume vergleichen'), h('p', { class: 'muted small' }, 'Gleich lange Zeiträume direkt hintereinander')),
      chips, scope, h('div', { class: 'table-scroll' }, table));
  }

  function renderAll() { renderExercises(); renderPeriods(); }
  renderAll();
  return { title: 'Analyse', back: '/progress', tab: 'progress', body };
}
