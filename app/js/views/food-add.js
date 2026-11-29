// Ernährung – Essen hinzufügen: Suche in eigenen Lebensmitteln und Rezepten,
// Zuletzt gegessen, Favoriten, „Wie gestern“, Online-Suche (Open Food Facts).

import { h, clear, toast } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { back } from '../router.js';
import * as repo from '../repo.js';
import { amountSheet, foodFormSheet, offSearchSheet, totalsFor, amountText, unitOf } from '../ui/food-ui.js';
import { MEALS, makeEntry, recentItems, looksLikeBarcode } from '../lib/nutrition.js';
import { addDays, dayKey } from '../lib/stats.js';
import { fmtNum, normalizeSearch } from '../lib/format.js';

const state = { tab: 'recent' };
const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };

export async function addFoodView(day, mealKey) {
  const meal = MEALS.find((m) => m.key === mealKey) || MEALS[3];
  const [foods, recipes, log] = await Promise.all([repo.foods(), repo.recipes(), repo.foodLog()]);
  const foodsById = new Map(foods.map((f) => [f.id, f]));
  const recipesById = new Map(recipes.map((r) => [r.id, r]));
  let added = 0;

  // Eintrag speichern (Zeitpunkt: jetzt, bei vergangenen Tagen mittags)
  const addEntry = async (item, type, preset = {}) => {
    const totals = type === 'recipe' ? await totalsFor(item) : null;
    const res = await amountSheet({ item, type, totals, amount: preset.amount, unit: preset.unit, title: `${item.name}` });
    if (!res) return;
    const at = day === dayKey(Date.now()) ? Date.now() : fromKey(day);
    const entry = await repo.saveLogEntry(makeEntry({ item, type, totals, ...res, meal: meal.key, day, at }));
    added++;
    toast(`${item.name} · ${fmtNum(entry.kcal, 0)} kcal ✓`, {
      action: { label: 'Rückgängig', onClick: async () => { await repo.deleteLogEntry(entry.id); added--; toast('Entfernt'); } },
    });
    doneBtn.textContent = `Fertig (${added})`;
  };

  // „Wie gestern“: alle Einträge dieser Mahlzeit vom Vortag kopieren
  const yesterday = dayKey(addDays(fromKey(day), -1));
  const yList = log.filter((e) => e.day === yesterday && e.meal === meal.key);
  const copyYesterday = async () => {
    const at = day === dayKey(Date.now()) ? Date.now() : fromKey(day);
    const copies = await repo.saveLogEntries(yList.map(({ id, ...e }, i) => ({ ...e, day, at: at + i })));
    added += copies.length;
    toast(`${copies.length} Einträge übernommen ✓`);
    back('/food');
  };

  // Liste
  const input = h('input', { class: 'input', type: 'search', placeholder: 'Suchen …', enterkeyhint: 'search', autocomplete: 'off', 'aria-label': 'Lebensmittel suchen' });
  const tabs = h('div', { class: 'segmented small' });
  const list = h('div', { class: 'food-list' });

  const foodRow = (f, sub = null, onClick = () => addEntry(f, 'food')) => h('button', { class: 'food-row', onclick: onClick },
    h('span', { class: 'food-row-text' },
      h('strong', null, f.fav ? '★ ' : '', f.name),
      h('small', { class: 'muted' }, sub || [f.brand, `${fmtNum(f.kcal, 0)} kcal · P ${fmtNum(f.protein, 1)} g je 100 ${unitOf(f)}`].filter(Boolean).join(' · '))),
    icon('plus', { size: 20, cls: 'muted' }));
  const recipeRow = (r) => h('button', { class: 'food-row', onclick: () => addEntry(r, 'recipe') },
    h('span', { class: 'food-row-text' }, h('strong', null, r.fav ? '★ ' : '', r.name), h('small', { class: 'muted' }, `Rezept · ${r.items.length} Zutaten · ${fmtNum(r.portions, 1)} Portionen`)),
    icon('plus', { size: 20, cls: 'muted' }));

  const render = () => {
    const q = normalizeSearch(input.value);
    clear(tabs);
    clear(list);
    if (q) {
      const fr = foods.filter((f) => normalizeSearch(`${f.name} ${f.brand || ''} ${f.barcode || ''}`).includes(q));
      const rr = recipes.filter((r) => normalizeSearch(r.name).includes(q));
      list.append(...rr.map(recipeRow), ...fr.slice(0, 50).map((f) => foodRow(f)));
      list.append(h('button', { class: 'food-row online', onclick: () => online(input.value) },
        h('span', { class: 'food-row-text' },
          h('strong', null, looksLikeBarcode(input.value) ? 'Barcode online nachschlagen' : `„${input.value.trim()}“ online suchen`),
          h('small', { class: 'muted' }, 'Open Food Facts – Werte vor dem Speichern prüfen')),
        icon('search', { size: 20, cls: 'muted' })));
      return;
    }
    for (const [key, label] of [['recent', 'Zuletzt'], ['fav', 'Favoriten'], ['recipes', 'Rezepte'], ['all', 'Alle']]) {
      tabs.append(h('button', { class: 'seg' + (state.tab === key ? ' active' : ''), onclick: () => { state.tab = key; render(); } }, label));
    }
    let rows = [];
    if (state.tab === 'recent') {
      rows = recentItems(log, { meal: meal.key, limit: 25 }).map((x) => {
        const item = x.ref.type === 'recipe' ? recipesById.get(x.ref.id) : foodsById.get(x.ref.id);
        if (!item) return null;
        const sub = `zuletzt ${amountText(x.amount, x.unit, item)}`;
        return x.ref.type === 'recipe'
          ? h('button', { class: 'food-row', onclick: () => addEntry(item, 'recipe', x) }, h('span', { class: 'food-row-text' }, h('strong', null, item.name), h('small', { class: 'muted' }, 'Rezept · ' + sub)), icon('plus', { size: 20, cls: 'muted' }))
          : foodRow(item, sub, () => addEntry(item, 'food', x));
      }).filter(Boolean);
    } else if (state.tab === 'fav') {
      rows = [...recipes.filter((r) => r.fav).map(recipeRow), ...foods.filter((f) => f.fav).map((f) => foodRow(f))];
    } else if (state.tab === 'recipes') {
      rows = recipes.map(recipeRow);
    } else {
      rows = foods.map((f) => foodRow(f));
    }
    list.append(...rows);
    if (!rows.length) {
      list.append(h('p', { class: 'muted small center' }, {
        recent: 'Noch nichts gegessen. Suche oben, lege ein Lebensmittel an oder suche online.',
        fav: 'Noch keine Favoriten. Unter „Lebensmittel“ mit ★ markieren.',
        recipes: 'Noch keine Rezepte. Unter „Lebensmittel“ → Rezepte anlegen.',
        all: 'Noch keine Lebensmittel gespeichert.',
      }[state.tab]));
    }
  };
  input.addEventListener('input', render);

  const online = async (q = '') => {
    const f = await offSearchSheet(q.trim());
    if (f) { foods.push(f); foodsById.set(f.id, f); await addEntry(f, 'food'); }
  };
  const createNew = async () => {
    const f = await foodFormSheet(input.value.trim() && !looksLikeBarcode(input.value) ? { name: input.value.trim() } : null);
    if (f) { foods.push(f); foodsById.set(f.id, f); await addEntry(f, 'food'); }
  };

  render();
  const doneBtn = h('button', { class: 'btn primary small', onclick: () => back('/food') }, 'Fertig');
  const yKcal = yList.reduce((s, e) => s + e.kcal, 0);
  const body = h('div', { class: 'page food-add' },
    h('div', { class: 'search-row' }, input),
    h('div', { class: 'quick-actions' },
      h('button', { class: 'chip', onclick: createNew }, icon('plus', { size: 16 }), 'Neues Lebensmittel'),
      h('button', { class: 'chip', onclick: () => online() }, icon('search', { size: 16 }), 'Online suchen'),
      yList.length ? h('button', { class: 'chip', onclick: copyYesterday }, icon('restart', { size: 16 }), `Wie gestern (${fmtNum(yKcal, 0)} kcal)`) : null),
    tabs, list);
  return { title: meal.label, back: '/food', tab: 'food', actions: [doneBtn], body };
}
