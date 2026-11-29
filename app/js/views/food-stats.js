// Ernährung – Statistik: Kalorien und Protein je Tag gegen das Ziel, Schnitte,
// geschätzter Erhaltungsbedarf.

import { h, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { barChart } from '../ui/chart.js';
import { navigate } from '../router.js';
import * as repo from '../repo.js';
import { dailyTotals, averageLogged, estimateMaintenance, carbsGoal, DEFAULT_GOALS } from '../lib/nutrition.js';
import { addDays } from '../lib/stats.js';
import { fmtNum, fmtDate, fmtDateTiny } from '../lib/format.js';

const RANGES = [[7, '7 Tage'], [30, '30 Tage'], [90, '90 Tage']];
const state = { days: 7 };

export async function foodStatsView() {
  const [log, ms, settings] = await Promise.all([repo.foodLog(), repo.measurements(), repo.settings()]);
  const goals = { ...DEFAULT_GOALS, ...settings.nutritionGoals };
  const body = h('div', { class: 'page' });
  const chips = h('div', { class: 'chips range-chips' });
  const content = h('div', { class: 'progress-content' });
  body.append(maintenanceCard(log, ms, goals), chips, content);

  const render = () => {
    clear(chips).append(...RANGES.map(([d, label]) => h('button', { class: 'chip' + (state.days === d ? ' active' : ''), onclick: () => { state.days = d; render(); } }, label)));
    const now = Date.now();
    const days = dailyTotals(log, addDays(now, -(state.days - 1)), now);
    const avg = averageLogged(days);
    const tile = (label, value, sub) => h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, label), h('span', { class: 'stat-value' }, value), h('span', { class: 'stat-sub muted' }, sub));
    const diff = (v, g) => (v == null ? '' : `${v - g >= 0 ? '+' : '−'}${fmtNum(Math.abs(v - g), 0)} zum Ziel`);
    if (!avg.days) {
      clear(content).append(h('div', { class: 'empty' }, icon('apple', { size: 40 }), h('p', null, 'In diesem Zeitraum ist noch nichts erfasst.')));
      return;
    }
    const pts = (key) => days.map((d) => ({ x: d.x, y: d.count ? d[key] : 0 }));
    const chartOpts = { tip: (p) => fmtDate(p.x), xLabel: (p) => fmtDateTiny(p.x) };
    clear(content).append(
      h('div', { class: 'stat-row grid2' },
        tile('Ø Kalorien', `${fmtNum(avg.kcal, 0)} kcal`, diff(avg.kcal, goals.kcal)),
        tile('Ø Protein', `${fmtNum(avg.protein, 0)} g`, diff(avg.protein, goals.protein)),
        tile('Ø KH / Fett', `${fmtNum(avg.carbs, 0)} / ${fmtNum(avg.fat, 0)} g`, `Ziel ${carbsGoal(goals)} / ${goals.fat} g`),
        tile('Tage erfasst', `${avg.days} / ${state.days}`, 'Schnitt nur über erfasste Tage')),
      h('section', { class: 'card stat-card' },
        h('div', { class: 'card-head' }, h('h2', null, 'Kalorien pro Tag'), h('p', { class: 'muted small' }, `Linie = Ziel ${fmtNum(goals.kcal, 0)} kcal`)),
        barChart(pts('kcal'), { ...chartOpts, goal: goals.kcal, format: (v) => fmtNum(v, 0), tipValue: (v) => `${fmtNum(v, 0)} kcal`, label: `Kalorien pro Tag, Ziel ${goals.kcal}` })),
      h('section', { class: 'card stat-card' },
        h('div', { class: 'card-head' }, h('h2', null, 'Protein pro Tag'), h('p', { class: 'muted small' }, `Linie = Ziel ${goals.protein} g`)),
        barChart(pts('protein'), { ...chartOpts, goal: goals.protein, format: (v) => fmtNum(v, 0), tipValue: (v) => `${fmtNum(v, 0)} g Protein`, label: `Protein pro Tag, Ziel ${goals.protein} g` })),
      h('section', { class: 'card table-card' },
        h('div', { class: 'table-scroll' }, h('table', { class: 'data-table' },
          h('thead', null, h('tr', null, h('th', null, 'Tag'), h('th', null, 'kcal'), h('th', null, 'Protein'), h('th', null, 'KH'), h('th', null, 'Fett'))),
          h('tbody', null, [...days].reverse().filter((d) => d.count).map((d) => h('tr', { onclick: () => navigate('/food/day/' + d.day) },
            h('td', null, fmtDateTiny(d.x)),
            h('td', { class: Math.abs(d.kcal - goals.kcal) <= (goals.corridor ?? 150) ? 'up' : '' }, fmtNum(d.kcal, 0)),
            h('td', { class: d.protein >= goals.protein * 0.95 ? 'up' : '' }, `${fmtNum(d.protein, 0)} g`),
            h('td', null, `${fmtNum(d.carbs, 0)} g`),
            h('td', null, `${fmtNum(d.fat, 0)} g`))))))));
  };
  render();
  return { title: 'Statistik', tab: 'nstats', body };
}

function maintenanceCard(log, ms, goals) {
  const e = estimateMaintenance(log, ms);
  if (!e) {
    return h('section', { class: 'card stat-card' },
      h('div', { class: 'card-head' }, h('h2', null, 'Erhaltungsbedarf'),
        h('p', { class: 'muted small' }, 'Schätzt die App aus deinem Essen und deinem Gewichtsverlauf – genauer als jede Formel. Dafür braucht es in den letzten 3 Wochen mindestens 14 Tage mit erfasstem Essen und 14 Wiegungen.')));
  }
  const surplus = goals.kcal - e.tdee;
  return h('section', { class: 'card stat-card' },
    h('div', { class: 'card-head' }, h('h2', null, 'Erhaltungsbedarf (geschätzt)'),
      h('p', { class: 'muted small' }, `Letzte 3 Wochen · ${e.loggedDays} Tage Essen, ${e.weighDays} Wiegungen · Genauigkeit: ${e.confidence}`)),
    h('div', { class: 'hero' }, h('span', { class: 'hero-value' }, `≈ ${fmtNum(e.tdee, 0)} kcal`), h('span', { class: 'muted' }, 'pro Tag')),
    h('p', { class: 'small', style: { margin: 0 } },
      `Gegessen im Schnitt ${fmtNum(e.intake, 0)} kcal, Gewicht ${e.kgPerWeek >= 0 ? '+' : '−'}${fmtNum(Math.abs(e.kgPerWeek), 2)} kg/Woche. ` +
      `Dein Ziel von ${fmtNum(goals.kcal, 0)} kcal liegt ${surplus >= 0 ? fmtNum(surplus, 0) + ' kcal darüber' : fmtNum(-surplus, 0) + ' kcal darunter'}.`),
    h('p', { class: 'muted small card-note' }, 'Grobe Schätzung (7700 kcal je kg). Wasser, Salz und vergessene Einträge verschieben sie – nach weiteren Wochen wird sie stabiler.'));
}
