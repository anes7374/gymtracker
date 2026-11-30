// Ernährung – Essen hinzufügen: ein Suchfeld für eigene Lebensmittel, Rezepte,
// Grundnahrungsmittel und Markenprodukte, Barcode-Scanner, Zuletzt/Häufig/Favoriten,
// gespeicherte Mahlzeiten, „Wie gestern“ und Schnell-Eintrag.

import { h, toast } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet } from '../ui/sheets.js';
import { back } from '../router.js';
import * as repo from '../repo.js';
import { amountSheet } from '../ui/food-ui.js';
import { recipeEntrySheet, saveRecipeEntry } from '../ui/recipe-sheet.js';
import { foodSearchPanel } from '../ui/food-search-ui.js';
import { MEALS, makeEntry, quickEntry } from '../lib/nutrition.js';
import { addDays, dayKey } from '../lib/stats.js';
import { fmtNum, parseNumber } from '../lib/format.js';

const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };

export async function addFoodView(day, mealKey) {
  const meal = MEALS.find((m) => m.key === mealKey) || MEALS[3];
  const [log, savedMeals] = await Promise.all([repo.foodLog(), repo.meals()]);
  const isToday = day === dayKey(Date.now());
  const stamp = () => (isToday ? Date.now() : fromKey(day));
  let added = 0;
  const doneBtn = h('button', { class: 'btn primary small', onclick: () => back('/food') }, 'Fertig');
  const count = (n) => { added += n; doneBtn.textContent = `Fertig (${added})`; };

  // Ein Lebensmittel oder Rezept mit Menge loggen
  const addEntry = async (item, type, preset = {}) => {
    let entry;
    if (type === 'recipe') {
      // Rezept: Zutaten sichtbar und einzeln anpassbar
      const res = await recipeEntrySheet({ recipe: item, amount: preset.amount ?? 1, unit: preset.unit ?? 'portion' });
      if (!res) return;
      entry = await saveRecipeEntry(res, { recipe: item, meal: meal.key, day, at: stamp() });
    } else {
      const res = await amountSheet({ item, type, amount: preset.amount, unit: preset.unit });
      if (!res) return;
      entry = await repo.saveLogEntry(makeEntry({ item, type, ...res, meal: meal.key, day, at: stamp() }));
    }
    count(1);
    toast(`${item.name} · ${fmtNum(entry.kcal, 0)} kcal ✓`, {
      action: { label: 'Rückgängig', onClick: async () => { await repo.deleteLogEntry(entry.id); count(-1); toast('Entfernt'); } },
    });
  };

  // Mehrere Einträge auf einmal (gespeicherte Mahlzeit, „Wie gestern“)
  const addMany = async (entries, label) => {
    const at = stamp();
    const copies = await repo.saveLogEntries(entries.map(({ id, day: _d, at: _a, meal: _m, ...e }, i) => ({ ...e, day, meal: meal.key, at: at + i })));
    count(copies.length);
    const kcal = copies.reduce((s, e) => s + e.kcal, 0);
    toast(`${label}: ${copies.length} Einträge · ${fmtNum(kcal, 0)} kcal ✓`, {
      action: { label: 'Rückgängig', onClick: async () => { for (const c of copies) await repo.deleteLogEntry(c.id); count(-copies.length); toast('Entfernt'); } },
    });
  };

  const yesterday = dayKey(addDays(fromKey(day), -1));
  const yList = log.filter((e) => e.day === yesterday && e.meal === meal.key);
  const yKcal = yList.reduce((s, e) => s + e.kcal, 0);

  const panel = foodSearchPanel({
    meal: meal.key,
    onPick: (item, type, preset) => addEntry(item, type, preset),
    extra: {
      key: 'meals', label: 'Mahlzeiten', empty: 'Noch keine gespeicherten Mahlzeiten. Auf „Heute“ bei einer Mahlzeit ⋯ → „Als Mahlzeit speichern“.',
      render: () => savedMeals.map((m) => h('button', { class: 'food-row', onclick: () => addMany(m.entries, m.name) },
        h('span', { class: 'food-row-text' }, h('strong', null, m.name),
          h('small', { class: 'muted' }, `${m.entries.length} Einträge · ${fmtNum(m.entries.reduce((s, e) => s + e.kcal, 0), 0)} kcal · ${m.entries.map((e) => e.name).join(', ')}`)),
        icon('plus', { size: 20, cls: 'muted' }))),
    },
  });

  const body = h('div', { class: 'page food-add' },
    h('div', { class: 'quick-actions' },
      yList.length ? h('button', { class: 'chip', onclick: () => addMany(yList, 'Wie gestern') }, icon('restart', { size: 16 }), `Wie gestern (${fmtNum(yKcal, 0)} kcal)`) : null,
      h('button', { class: 'chip', onclick: () => quickAddSheet(meal, day, stamp, () => count(1)) }, icon('flame', { size: 16 }), 'Schnell-Eintrag')),
    panel.el);
  return { title: meal.label, back: '/food', tab: 'food', actions: [doneBtn], body };
}

/** Schnell-Eintrag: nur Kalorien (und optional Makros), z. B. auswärts gegessen. */
function quickAddSheet(meal, day, stamp, onAdded) {
  const field = (label, placeholder) => {
    const el = h('input', { class: 'input', type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder });
    return [h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), el), el];
  };
  const name = h('input', { class: 'input', type: 'text', placeholder: 'z. B. Döner auswärts', autocomplete: 'off' });
  const [kF, kcal] = field('Kalorien (kcal)', 'z. B. 700');
  const [pF, prot] = field('Protein (g)', 'optional');
  const [cF, carb] = field('Kohlenhydrate (g)', 'optional');
  const [fF, fat] = field('Fett (g)', 'optional');
  const save = async () => {
    const k = parseNumber(kcal.value);
    if (!(k > 0)) { toast('Bitte die Kalorien eingeben'); kcal.focus(); return; }
    await repo.saveLogEntry(quickEntry({
      name: name.value.trim(), kcal: k, protein: parseNumber(prot.value) ?? 0, carbs: parseNumber(carb.value) ?? 0, fat: parseNumber(fat.value) ?? 0,
      meal: meal.key, day, at: stamp(),
    }));
    onAdded();
    toast(`Schnell-Eintrag · ${fmtNum(k, 0)} kcal ✓`);
    s.close();
  };
  const s = openSheet({
    title: 'Schnell-Eintrag',
    body: h('div', { class: 'form' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Bezeichnung (optional)'), name),
      h('div', { class: 'grid2 form-grid' }, kF, pF, cF, fF),
      h('p', { class: 'muted small', style: { margin: 0 } }, 'Für Essen, das du nicht genau kennst – eine grobe Schätzung reicht.')),
    footer: h('button', { class: 'btn primary block', onclick: save }, 'Hinzufügen'),
  });
  requestAnimationFrame(() => kcal.focus());
}
