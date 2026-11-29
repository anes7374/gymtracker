// Karte „Gewicht & Bulk“: Wochenschnitt, Veränderung zur Vorwoche und die
// Kalorien-Empfehlung der Bulk-Regel. Kompakt (Startseite) oder mit Diagramm.

import { h } from './dom.js';
import { icon } from './icons.js';
import { lineChart } from './chart.js';
import { navigate } from '../router.js';
import { bulkAdvice, bulkWarnings, dailyWeights, rollingAverage, weeklyAverages } from '../lib/bulk.js';
import { addDays } from '../lib/stats.js';
import { fmtNum, fmtDateTiny, fmtDate } from '../lib/format.js';

const signedKg = (v, d = 2) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmtNum(Math.abs(v), d)} kg`;

const STATUS = {
  up: { cls: 'up', icon: 'up', title: (a) => `+${a.rule.up} kcal pro Tag`, text: (a) => `Zunahme unter ${fmtNum(a.rule.min, 1)} kg/Woche – etwas mehr essen.` },
  ok: { cls: 'ok', icon: 'check', title: () => 'Passt – nichts ändern', text: (a) => `Zunahme im Ziel (${fmtNum(a.rule.min, 1)}–${fmtNum(a.rule.max, 1)} kg/Woche).` },
  down: { cls: 'down', icon: 'down', title: (a) => `−${a.rule.down} kcal pro Tag`, text: (a) => `Zunahme über ${fmtNum(a.rule.max, 1)} kg/Woche – etwas weniger essen.` },
  settling: { cls: 'none', icon: 'timer', title: () => 'Eingewöhnung – noch keine Anpassung', text: (a) => `Am Anfang steigt das Gewicht durch Wasser und Glykogen. Die erste Empfehlung gibt es ab ${fmtDate(a.firstAdvice)}.` },
  insufficient: { cls: 'none', icon: 'calendar', title: () => 'Zu wenig Messungen', text: (a) => `Für die Empfehlung braucht es in beiden Wochen mindestens ${a.rule.minDays} Tage mit Messung (letzte Woche ${a.week.n}, davor ${a.prev.n}).` },
};

/**
 * entries: Körpermaße (repo.measurements), rule: settings.bulkRule.
 * Rückgabe: Element oder null (ohne Gewichtsdaten).
 */
export function bulkCard(entries, rule, { compact = false, now = Date.now() } = {}) {
  const daily = dailyWeights(entries);
  if (!daily.length) return null;
  const a = bulkAdvice(entries, rule, now);
  const st = STATUS[a.status];
  const weekLabel = `Letzte Woche Ø ${a.week.avg != null ? fmtNum(a.week.avg, 1) + ' kg' : '–'}`;

  const advice = h('div', { class: 'bulk-advice ' + st.cls },
    h('span', { class: 'bulk-icon' }, icon(st.icon, { size: 20 })),
    h('span', { class: 'bulk-advice-text' }, h('strong', null, st.title(a)), h('span', { class: 'small' }, st.text(a))));
  // Stopp-Hinweise: ruhig formuliert, nicht rot
  const w = bulkWarnings(entries, rule, now);
  const notes = [
    w.overWeight ? `7-Tage-Schnitt über ${fmtNum(a.rule.stopWeight, 0)} kg – Plan mit dem Coach anschauen.` : null,
    w.fastGain ? `Zwei Wochen in Folge mehr als +${fmtNum(a.rule.max, 1)} kg/Woche – Tempo drosseln.` : null,
  ].filter(Boolean);
  const warn = notes.length ? h('div', { class: 'bulk-warn small' }, icon('flame', { size: 18 }), h('span', null, notes.join(' '))) : null;

  if (compact) {
    return h('button', { class: 'card bulk-card compact', onclick: () => navigate('/body') },
      h('div', { class: 'bulk-head' },
        h('span', { class: 'stat-label' }, 'Gewicht & Bulk'),
        h('span', { class: 'bulk-nums' },
          h('strong', null, weekLabel),
          a.change != null ? h('span', { class: 'muted small' }, ` · ${signedKg(a.change)}/Woche`) : null)),
      advice, warn);
  }

  // Diagramm: Tageswerte als Punkte, 7-Tage-Schnitt als Linie (letzte 8 Wochen)
  const since = addDays(now, -56);
  const shownDaily = daily.filter((p) => p.x >= since);
  const avg = rollingAverage(daily).filter((p) => p.x >= since);
  const weeks = weeklyAverages(entries, { count: 4, now });
  const chart = avg.length
    ? lineChart(avg, {
      name: 'Ø 7 Tage', lastDotOnly: true,
      others: [{ name: 'Waage', points: shownDaily, cls: 'series-muted', dots: true }],
      format: (v) => `${fmtNum(v, 1)} kg`, axisFormat: (v) => fmtNum(v, 1),
      label: `Körpergewicht der letzten 8 Wochen, 7-Tage-Schnitt zuletzt ${fmtNum(avg[avg.length - 1].y, 1)} kg`,
    })
    : h('p', { class: 'muted small' }, 'Der 7-Tage-Schnitt erscheint ab 4 Messungen innerhalb einer Woche.');

  const rows = weeks.map((w, i) => {
    const prev = weeks[i - 1];
    const diff = w.avg != null && prev?.avg != null ? w.avg - prev.avg : null;
    return h('tr', { class: w.running ? 'running' : '' },
      h('td', null, w.running ? 'diese Woche' : `ab ${fmtDateTiny(w.start)}`),
      h('td', null, w.avg != null ? `${fmtNum(w.avg, 1)} kg` : '–'),
      h('td', { class: diff == null ? '' : diff >= a.rule.min && diff <= a.rule.max ? 'up' : 'down' }, diff != null ? signedKg(diff) : ''),
      h('td', { class: 'muted' }, String(w.n)));
  }).slice(1); // erste Woche nur als Vergleichsbasis

  return h('section', { class: 'card stat-card bulk-card' },
    h('div', { class: 'card-head' }, h('h2', null, 'Gewicht & Bulk'),
      h('p', { class: 'muted small' }, 'Wochenschnitt vs. Vorwoche · Empfehlung gilt für die laufende Woche')),
    advice,
    warn,
    h('div', { class: 'chart-legend muted small' },
      h('span', null, h('i', { class: 'swatch' }), 'Ø 7 Tage'),
      h('span', null, h('i', { class: 'swatch dot series-muted' }), 'Waage (erste Messung des Tages)')),
    chart,
    h('div', { class: 'table-scroll' }, h('table', { class: 'data-table' },
      h('thead', null, h('tr', null, h('th', null, 'Woche'), h('th', null, 'Schnitt'), h('th', null, 'Δ'), h('th', null, 'Tage'))),
      h('tbody', null, rows.reverse()))),
    h('p', { class: 'muted small card-note' },
      `Regel: unter ${fmtNum(a.rule.min, 1)} kg/Woche → +${a.rule.up} kcal, über ${fmtNum(a.rule.max, 1)} kg → −${a.rule.down} kcal. Anpassen unter Mehr → Bulk-Regel.`));
}
