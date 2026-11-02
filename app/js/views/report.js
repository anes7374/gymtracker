// Monatsbericht: Kennzahlen vs. Vormonat, Trainingstage, Fortschritt je Übung,
// Sätze pro Muskelgruppe – und ein Bild zum Teilen (z. B. für den Coach).

import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { navigate } from '../router.js';
import * as repo from '../repo.js';
import { monthReport } from '../lib/analysis.js';
import { dayKey } from '../lib/stats.js';
import { shareCanvas, canvasFont as font, roundRect, clip, paintBackground } from '../ui/share.js';
import { fmtNum, fmtMonth, count } from '../lib/format.js';

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const fmtVolume = (kg) => (kg >= 10000 ? `${fmtNum(kg / 1000, 1)} t` : `${fmtNum(kg, 0)} kg`);
const signedPct = (v, d = 0) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmtNum(Math.abs(v * 100), d)} %`;
const key = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}`;

export async function reportView(param) {
  const [y, m] = String(param).split('-').map(Number);
  const now = new Date();
  const year = Number.isInteger(y) ? y : now.getFullYear();
  const month = m >= 1 && m <= 12 ? m - 1 : now.getMonth();
  const workouts = await repo.workouts();
  const prInfo = await repo.prInfo();
  const r = monthReport(workouts, year, month, { categoryOf: (id) => repo.exercise(id)?.category, prInfo });
  const isCurrent = year === now.getFullYear() && month === now.getMonth();
  const prevKey = key(month ? year : year - 1, (month + 11) % 12);
  const nextKey = key(month === 11 ? year + 1 : year, (month + 1) % 12);
  const go = (k) => navigate('/report/' + k, { replace: true });

  const head = h('div', { class: 'cal-head report-head' },
    h('button', { class: 'icon-btn', 'aria-label': 'Vorheriger Monat', onclick: () => go(prevKey) }, icon('back')),
    h('div', { class: 'report-title' },
      h('h1', { class: 'page-title' }, fmtMonth(r.from)),
      h('span', { class: 'muted small' }, isCurrent ? 'laufender Monat · Vergleich mit dem ganzen Vormonat' : 'im Vergleich zum Vormonat')),
    h('button', { class: 'icon-btn', 'aria-label': 'Nächster Monat', disabled: isCurrent, onclick: () => go(nextKey) }, icon('chevron')));

  const body = h('div', { class: 'page report' }, head);
  if (!r.current.count) {
    body.append(h('div', { class: 'empty' }, icon('calendar', { size: 40 }), h('p', null, 'In diesem Monat gibt es keine Trainings.')));
    return { title: 'Monatsbericht', back: '/progress', tab: 'progress', body };
  }

  const delta = (c, p) => {
    if (!p) return h('span', { class: 'stat-sub' });
    const pct = (c - p) / p;
    const dir = Math.abs(pct) < 0.01 ? 'flat' : pct > 0 ? 'up' : 'down';
    return h('span', { class: 'delta ' + dir }, `${dir === 'up' ? '▲' : dir === 'down' ? '▼' : '='} ${fmtNum(Math.abs(pct * 100), 0)} %`);
  };
  const tile = (label, value, c, p) => h('div', { class: 'stat' },
    h('span', { class: 'stat-label' }, label), h('span', { class: 'stat-value' }, value), delta(c, p));
  const cur = r.current, prev = r.previous;

  body.append(
    h('div', { class: 'stat-row grid2' },
      tile('Trainings', fmtNum(cur.count, 0), cur.count, prev.count),
      tile('Trainingszeit', cur.duration ? `${fmtNum(cur.duration / 3600000, 1)} h` : '–', cur.duration, prev.duration),
      tile('Volumen', fmtVolume(cur.volume), cur.volume, prev.volume),
      tile('Arbeitssätze', fmtNum(cur.sets, 0), cur.sets, prev.sets),
      tile('Neue Rekorde', fmtNum(cur.prs, 0), cur.prs, prev.prs),
      tile('Übungen besser', r.compared ? `${r.improved} / ${r.compared}` : '–', null, null)),
    prev.count ? h('p', { class: 'muted small tiles-note' }, `▲▼ im Vergleich zu ${fmtMonth(new Date(year, month - 1, 1))} (${count(prev.count, 'Training', 'Trainings')})`) : null,
    monthGrid(year, month, new Set(r.days)),
    exerciseSection(r),
    muscleSection(r),
    h('div', { class: 'button-stack' },
      h('button', { class: 'btn primary block', onclick: () => shareCanvas(renderReportCanvas(r), `monatsbericht-${key(year, month)}.png`, `Monatsbericht ${fmtMonth(r.from)}`) },
        icon('share'), 'Als Bild teilen')));

  return { title: 'Monatsbericht', back: '/progress', tab: 'progress', body };
}

/** Kleiner Monatskalender mit den Trainingstagen. */
function monthGrid(year, month, days) {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  const n = new Date(year, month + 1, 0).getDate();
  const grid = h('div', { class: 'cal-grid report-cal' }, WEEKDAYS.map((d) => h('span', { class: 'cal-dow' }, d)));
  for (let i = 0; i < lead; i++) grid.append(h('span'));
  for (let d = 1; d <= n; d++) {
    const k = dayKey(new Date(year, month, d).getTime());
    grid.append(h('span', { class: 'cal-day' + (days.has(k) ? ' trained' : '') }, String(d)));
  }
  return h('section', { class: 'card cal-card' },
    h('div', { class: 'card-head' }, h('h2', null, 'Trainingstage'), h('p', { class: 'muted small' }, `${count(days.size, 'Tag', 'Tage')} mit Training`)),
    grid);
}

function exerciseSection(r) {
  const list = r.exercises.slice(0, 15);
  return h('section', { class: 'card stat-card' },
    h('div', { class: 'card-head' }, h('h2', null, 'Fortschritt je Übung'),
      h('p', { class: 'muted small' }, 'Bestes geschätztes 1RM im Monat, Veränderung zum Vormonat')),
    list.length ? h('div', { class: 'trend-list' }, list.map((e) => {
      const dir = e.change == null ? 'new' : e.change > 0.005 ? 'up' : e.change < -0.005 ? 'down' : 'flat';
      return h('button', { class: 'trend-row', onclick: () => navigate('/exercises/' + e.exerciseId) },
        h('strong', { class: 'trend-name' }, repo.exerciseName(e.exerciseId)),
        e.change == null
          ? h('span', { class: 'muted small' }, 'neu')
          : h('span', { class: 'trend-badge ' + dir }, `${dir === 'up' ? '▲' : dir === 'down' ? '▼' : '→'} ${signedPct(e.change, 1)}`),
        h('span', { class: 'trend-sub muted small' }, `${count(e.sessions, 'Training', 'Trainings')} · 1RM ${fmtNum(e.best, 1)} kg`));
    })) : h('p', { class: 'muted small' }, 'Keine Übungen mit Gewicht in diesem Monat.'),
    r.exercises.length > list.length ? h('p', { class: 'muted small' }, `+ ${count(r.exercises.length - list.length, 'weitere Übung', 'weitere Übungen')}`) : null);
}

function muscleSection(r) {
  if (!r.muscles.length) return null;
  const max = Math.max(20, ...r.muscles.map((m) => m.perWeek));
  return h('section', { class: 'card stat-card' },
    h('div', { class: 'card-head' }, h('h2', null, 'Sätze pro Muskelgruppe'), h('p', { class: 'muted small' }, 'Ø Arbeitssätze pro Woche')),
    h('div', { class: 'mg-list' }, r.muscles.map((m) =>
      h('div', { class: 'mg-row' },
        h('span', { class: 'mg-label' }, m.category),
        h('div', { class: 'mg-track' }, h('div', { class: 'mg-fill', style: { width: (m.perWeek / max) * 100 + '%' } })),
        h('span', { class: 'mg-value' }, fmtNum(m.perWeek, 1))))));
}

// --- Bild zum Teilen ---------------------------------------------------------------

/** 1080 × 1350: Kennzahlen, Trainingstage, Top-Übungen, Muskelgruppen. */
export function renderReportCanvas(r) {
  const W = 1080, H = 1350, P = 80;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  paintBackground(g, W, H);

  g.fillStyle = '#6aa8ff';
  g.font = font(34, 700);
  g.fillText('MONATSBERICHT', P, P + 30);
  g.fillStyle = '#ffffff';
  g.font = font(80, 800);
  g.fillText(fmtMonth(r.from), P, P + 140);

  // Kennzahlen 3 × 2
  const cur = r.current, prev = r.previous;
  const pct = (a, b) => (b ? signedPct((a - b) / b) : '');
  const stats = [
    ['Trainings', fmtNum(cur.count, 0), pct(cur.count, prev.count)],
    ['Zeit', cur.duration ? `${fmtNum(cur.duration / 3600000, 1)} h` : '–', pct(cur.duration, prev.duration)],
    ['Volumen', fmtVolume(cur.volume), pct(cur.volume, prev.volume)],
    ['Sätze', fmtNum(cur.sets, 0), pct(cur.sets, prev.sets)],
    ['Rekorde', fmtNum(cur.prs, 0), ''],
    ['Übungen besser', r.compared ? `${r.improved}/${r.compared}` : '–', ''],
  ];
  const bw = (W - 2 * P - 40) / 3, bh = 150;
  stats.forEach(([label, value, d], i) => {
    const x = P + (i % 3) * (bw + 20), y = 270 + Math.floor(i / 3) * (bh + 20);
    g.fillStyle = 'rgba(255,255,255,0.07)';
    roundRect(g, x, y, bw, bh, 24);
    g.fill();
    g.fillStyle = '#8b94a2';
    g.font = font(26, 600);
    g.fillText(label, x + 26, y + 44);
    g.fillStyle = '#ffffff';
    g.font = font(50, 800);
    g.fillText(clip(g, value, bw - 52), x + 26, y + 106);
    if (d) {
      g.fillStyle = d.startsWith('+') ? '#4cc38a' : d.startsWith('−') ? '#ff8a7a' : '#8b94a2';
      g.font = font(24, 700);
      g.fillText(d, x + 26, y + 136);
    }
  });

  // Trainingstage als Punktreihe
  let y = 650;
  g.fillStyle = '#8b94a2';
  g.font = font(28, 700);
  g.fillText(`TRAININGSTAGE · ${r.days.length}`, P, y);
  const n = new Date(r.year, r.month + 1, 0).getDate();
  const days = new Set(r.days);
  const step = (W - 2 * P) / n;
  for (let d = 1; d <= n; d++) {
    const trained = days.has(dayKey(new Date(r.year, r.month, d).getTime()));
    g.fillStyle = trained ? '#3987e5' : 'rgba(255,255,255,0.12)';
    g.beginPath();
    g.arc(P + step * (d - 0.5), y + 40, Math.min(12, step / 2 - 3), 0, Math.PI * 2);
    g.fill();
  }

  // Top-Übungen
  y = 790;
  g.fillStyle = '#8b94a2';
  g.font = font(28, 700);
  g.fillText('FORTSCHRITT (1RM VS. VORMONAT)', P, y);
  y += 10;
  const top = [...r.exercises].filter((e) => e.change != null).sort((a, b) => b.change - a.change).slice(0, 6);
  const list = top.length ? top : r.exercises.slice(0, 6);
  for (const e of list) {
    y += 58;
    g.fillStyle = '#f3f5f8';
    g.font = font(36, 600);
    g.fillText(clip(g, repo.exerciseName(e.exerciseId), W - 2 * P - 330), P, y);
    const txt = `${fmtNum(e.best, 1)} kg` + (e.change != null ? `  ${signedPct(e.change, 1)}` : '');
    g.fillStyle = e.change > 0.005 ? '#4cc38a' : e.change < -0.005 ? '#ff8a7a' : '#b6bdc8';
    g.font = font(34, 700);
    g.fillText(txt, W - P - g.measureText(txt).width, y);
  }

  // Muskelgruppen
  g.fillStyle = 'rgba(255,255,255,0.08)';
  g.fillRect(P, H - 150, W - 2 * P, 2);
  g.fillStyle = '#b6bdc8';
  g.font = font(28, 600);
  const mg = r.muscles.slice(0, 5).map((m) => `${m.category} ${fmtNum(m.perWeek, 0)}`).join(' · ');
  g.fillText(clip(g, `Sätze/Woche: ${mg}`, W - 2 * P), P, H - 95);
  return c;
}
