// Nährstoffe: Ballaststoffe, Gemüse/Obst, Salz, Vitamine und Mineralstoffe gegen
// den Bedarf – Schnitt der letzten 7 Tage oder ein Tag. Tippen auf eine Zeile
// zeigt, welche deiner Lebensmittel viel davon haben.

import { h, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet } from '../ui/sheets.js';
import { refresh } from '../router.js';
import * as repo from '../repo.js';
import { buildMicroReport, setMicroRef } from '../micros-data.js';
import { loadBase } from '../ui/food-search-ui.js';
import { bestSources, codeOf, LOW_COVERAGE } from '../lib/micros.js';
import { searchAll } from '../lib/food-search.js';
import { dayKey } from '../lib/stats.js';
import { fmtNum, fmtDate } from '../lib/format.js';

const state = { mode: 'avg' }; // 'avg' = Ø 7 Tage, 'day' = gewählter Tag
const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };

/** Zahl passend gerundet: 1,7 g · 35 g · 3.465 mg */
export const fmtMicro = (v, unit) => `${fmtNum(v, v >= 10 ? 0 : 1)} ${unit}`;

export async function microsView(day = dayKey(Date.now())) {
  const isToday = day === dayKey(Date.now());
  const body = h('div', { class: 'page micros' });
  const { report, foods, table, log } = await buildMicroReport(day);

  const seg = h('div', { class: 'segmented' },
    [['avg', 'Ø 7 Tage'], ['day', isToday ? 'Heute' : fmtDate(fromKey(day))]].map(([mode, label]) =>
      h('button', { class: 'seg' + (state.mode === mode ? ' active' : ''), onclick: () => { state.mode = mode; refresh(); } }, label)));
  body.append(seg);

  const avg = state.mode === 'avg';
  const rows = avg ? report.avg.rows : report.day.rows;
  const coverage = avg ? report.avg.coverage : report.day.coverage;
  const missing = avg ? report.avg.missing : report.day.missing;
  const empty = avg ? !report.avg.days : !report.day.logged;

  if (empty) {
    body.append(h('div', { class: 'empty' }, icon('apple', { size: 40 }),
      h('p', null, avg ? 'In den letzten 7 Tagen ist noch nichts eingetragen.' : 'An diesem Tag ist noch nichts eingetragen.')));
    return { title: 'Nährstoffe', back: '/food', tab: 'food', body };
  }

  body.append(h('p', { class: 'muted small micro-intro' },
    avg ? `Durchschnitt aus ${report.avg.days === 1 ? '1 Tag' : `${report.avg.days} Tagen`} mit Einträgen. ` : '',
    'Bedarf: D-A-CH-Referenzwerte für Männer 19–24.'));

  // Abdeckung: Wie viel der Kalorien hat Nährstoffdaten?
  if (coverage < LOW_COVERAGE) {
    body.append(h('button', { class: 'card hint warn micro-coverage', onclick: () => mappingSheet(foods, log) },
      h('span', null,
        h('strong', null, `Für ${Math.round((1 - coverage) * 100)} % deiner Kalorien fehlen Daten`), h('br'),
        `Die Werte sind daher eher zu niedrig. Ohne Daten: ${missing.slice(0, 3).map((m) => m.name).join(', ')}. Tippen zum Zuordnen.`)));
  }

  const section = (title, group) => h('section', { class: 'card micro-card' },
    h('h2', { class: 'micro-head' }, title),
    rows.filter((r) => r.group === group || (group === 'vitmin' && r.group !== 'basis')).map((r) => microRow(r, foods, table)));
  body.append(section('Basis', 'basis'), section('Vitamine & Mineralstoffe', 'vitmin'));

  body.append(h('button', { class: 'btn ghost block', onclick: () => mappingSheet(foods, log) }, icon('list', { size: 20 }), 'Lebensmittel zuordnen'));
  body.append(h('p', { class: 'muted small center' }, 'Nährstoffdaten: Bundeslebensmittelschlüssel 4.0 (Max Rubner-Institut).'));
  return { title: 'Nährstoffe', back: isToday ? '/food' : '/food/day/' + day, tab: 'food', body };
}

const STATUS_TEXT = { ok: '✓', low: 'knapp', gap: 'zu wenig', over: 'zu viel' };

function microRow(r, foods, table) {
  const pct = Math.round(r.share * 100);
  const tips = h('div', { class: 'micro-tips', hidden: true });
  const row = h('button', {
    class: `micro-row st-${r.noGap && r.status !== 'ok' ? 'info' : r.status}`,
    'aria-expanded': 'false',
    onclick: () => {
      const open = tips.hidden;
      tips.hidden = !open;
      row.setAttribute('aria-expanded', String(open));
      if (open && !tips.firstChild) fillTips(tips, r, foods, table);
    },
  },
  h('span', { class: 'micro-label' }, r.label),
  h('span', { class: 'micro-value' }, `${fmtMicro(r.value, r.unit)} `, h('span', { class: 'muted' }, `/ ${r.kind === 'max' ? 'max. ' : ''}${fmtNum(r.target, 0)} ${r.unit}`)),
  h('span', { class: 'micro-bar' }, h('span', { style: { width: `${Math.min(100, pct)}%` } })),
  h('span', { class: 'micro-status' }, r.kind === 'max' ? (r.status === 'ok' ? '✓' : STATUS_TEXT.over) : r.status === 'ok' ? '✓' : `${pct} %`));
  return h('div', { class: 'micro-item' }, row, tips);
}

function fillTips(el, r, foods, table) {
  const parts = [];
  if (r.note) parts.push(h('p', { class: 'muted small' }, r.note));
  if (r.kind === 'min') {
    const best = bestSources(r.key, foods, table);
    const produce = r.key === 'veg' || r.key === 'fruit';
    parts.push(best.length
      ? h('p', { class: 'small' }, produce ? `${r.label} in deinen Lebensmitteln: ` : 'Viel davon in deinen Lebensmitteln: ',
        best.map((b, i) => [i ? ' · ' : '', h('strong', null, b.food.name), produce ? '' : ` (${b.portion}: ${fmtMicro(b.value, r.unit)})`]))
      : h('p', { class: 'muted small' }, 'Keins deiner gespeicherten Lebensmittel hat nennenswert viel davon.'));
  }
  el.append(...parts);
}

/**
 * Welche Lebensmittel haben keine Nährstoffdaten – und welchem BLS-Eintrag sind
 * die anderen zugeordnet? Zuerst die, die zuletzt gegessen wurden.
 */
async function mappingSheet(foods, log) {
  const recent = new Map();
  const cutoff = Date.now() - 30 * 864e5;
  const recipes = new Map((await repo.recipes()).map((r) => [r.id, r]));
  const bump = (id) => recent.set(id, (recent.get(id) || 0) + 1);
  for (const e of log) {
    if (e.at < cutoff) continue;
    if (e.ref?.type === 'food') bump(e.ref.id);
    else if (e.ref?.type === 'recipe') (e.ingredients || recipes.get(e.ref.id)?.items || []).forEach((i) => bump(i.foodId));
  }
  const list = h('div', { class: 'micro-map' });
  const render = () => {
    // Zuerst ohne Daten, dann nach „zuletzt oft gegessen“
    const shown = foods.filter((f) => !f.blsCode).sort((a, b) => (!!codeOf(a) - !!codeOf(b))
      || (recent.get(b.id) || 0) - (recent.get(a.id) || 0) || a.name.localeCompare(b.name));
    clear(list).append(
      h('p', { class: 'muted small' }, 'Vitamine & Co. kommen aus der BLS-Datenbank. Lebensmittel aus der BLS-Suche haben sie automatisch, für alle anderen wählst du hier den passenden Eintrag. Markenprodukte: einfach das Grundlebensmittel nehmen (z. B. „Himbeeren tiefgekühlt“ → Himbeere roh).'),
      shown.length ? shown.map((f) => h('button', { class: 'food-row', onclick: () => pickRef(f, (saved) => { foods[foods.indexOf(f)] = saved; render(); refresh(); }) },
        h('span', { class: 'food-row-text' },
          h('strong', null, f.name),
          h('small', { class: codeOf(f) ? 'muted' : 'micro-none' }, codeOf(f) ? `≈ ${f.microRef.name}${f.microRef.auto ? ' (automatisch)' : ''}` : 'keine Nährstoffdaten')),
        icon('chevron', { size: 18, cls: 'muted' })))
        : h('p', { class: 'muted' }, 'Alle Lebensmittel stammen aus der BLS-Datenbank – nichts zuzuordnen.'));
  };
  render();
  openSheet({ title: 'Lebensmittel zuordnen', full: true, body: list });
}

/** BLS-Eintrag für ein Lebensmittel suchen und speichern. */
function pickRef(food, onSaved) {
  const input = h('input', { type: 'search', class: 'input', placeholder: 'z. B. Himbeere roh', value: food.microRef?.name || food.name });
  const results = h('div', { class: 'micro-map' });
  let base = [];
  let sheet = null;
  const render = () => {
    const hits = searchAll(input.value, { base, limitBase: 25, limitOwn: 0 }).base;
    clear(results).append(
      h('button', { class: 'food-row', onclick: async () => { onSaved(await setMicroRef(food, null)); sheet.close(); } },
        h('span', { class: 'food-row-text' }, h('strong', null, 'Keine Nährstoffdaten'), h('small', { class: 'muted' }, 'z. B. Proteinpulver, Süßigkeiten'))),
      hits.map((b) => h('button', { class: 'food-row', onclick: async () => { onSaved(await setMicroRef(food, b)); sheet.close(); } },
        h('span', { class: 'food-row-text' }, h('strong', null, b.name), h('small', { class: 'muted' }, `${fmtNum(b.kcal, 0)} kcal je 100 g (deins: ${fmtNum(food.kcal, 0)})`)))));
  };
  input.addEventListener('input', render);
  sheet = openSheet({ title: food.name, full: true, body: h('div', { class: 'micro-pick' }, input, results) });
  loadBase().then((b) => { base = b; render(); }).catch(() => results.append(h('p', { class: 'muted' }, 'Datenbank konnte nicht geladen werden.')));
}

/**
 * Eine Zeile für „Heute“: die größten Lücken im 7-Tage-Schnitt – oder ✓.
 * Rückgabe: Element (Knopf zur Übersicht) oder null ohne Einträge.
 */
export async function microsLine(day, navigateTo) {
  const { report } = await buildMicroReport(day);
  if (!report.avg.days) return null;
  const gaps = report.avg.rows.filter((r) => report.gaps.includes(r.key));
  const text = gaps.length
    ? gaps.slice(0, 3).map((r) => `${r.label} ${r.kind === 'max' ? 'zu viel' : Math.round(r.share * 100) + ' %'}`).join(' · ')
    : '✓ keine Lücken';
  return h('button', { class: 'card micro-line', onclick: navigateTo },
    h('span', { class: 'eyebrow' }, 'Nährstoffe · Ø 7 Tage'),
    h('span', { class: 'micro-line-text' + (gaps.length ? '' : ' ok') }, text),
    icon('chevron', { size: 18, cls: 'muted' }));
}
