// Ernährung – Lebensmittel & Rezepte verwalten.

import { h, clear, toast, selectOnFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { actionSheet, confirmDialog, openSheet } from '../ui/sheets.js';
import { navigate, back, refresh } from '../router.js';
import * as repo from '../repo.js';
import { foodFormSheet, offSearchSheet, macroText, unitOf } from '../ui/food-ui.js';
import { recipeTotals } from '../lib/nutrition.js';
import { fmtNum, normalizeSearch, parseNumber, count } from '../lib/format.js';

const state = { tab: 'foods', query: '' };

export async function foodsView() {
  const [foods, recipes] = await Promise.all([repo.foods(), repo.recipes()]);
  const foodsById = new Map(foods.map((f) => [f.id, f]));
  const body = h('div', { class: 'page' });
  const seg = h('div', { class: 'segmented' });
  const input = h('input', { class: 'input', type: 'search', placeholder: 'Suchen …', value: state.query, autocomplete: 'off', 'aria-label': 'Suchen' });
  const list = h('div', { class: 'food-list card list-card' });
  const actionsRow = h('div', { class: 'quick-actions' });

  const render = () => {
    state.query = input.value;
    const q = normalizeSearch(input.value);
    clear(seg).append(...[['foods', `Lebensmittel (${foods.length})`], ['recipes', `Rezepte (${recipes.length})`]].map(([k, label]) =>
      h('button', { class: 'seg' + (state.tab === k ? ' active' : ''), onclick: () => { state.tab = k; render(); } }, label)));
    clear(actionsRow);
    clear(list);
    if (state.tab === 'foods') {
      actionsRow.append(
        h('button', { class: 'chip', onclick: async () => { if (await foodFormSheet()) refresh(); } }, icon('plus', { size: 16 }), 'Neues Lebensmittel'),
        h('button', { class: 'chip', onclick: async () => { if (await offSearchSheet(input.value)) refresh(); } }, icon('search', { size: 16 }), 'Online suchen'));
      const shown = foods.filter((f) => !q || normalizeSearch(`${f.name} ${f.brand || ''} ${f.barcode || ''}`).includes(q));
      list.append(...shown.map((f) => h('button', { class: 'food-row', onclick: () => foodMenu(f) },
        h('span', { class: 'food-row-text' },
          h('strong', null, f.fav ? '★ ' : '', f.name),
          h('small', { class: 'muted' }, [f.brand, `${macroText(f)} je 100 ${unitOf(f)}`].filter(Boolean).join(' · '))),
        f.source === 'off' ? h('span', { class: 'tag new', title: 'Open Food Facts' }, 'OFF') : null)));
      if (!shown.length) list.append(h('p', { class: 'muted small pad' }, foods.length ? 'Nichts gefunden.' : 'Noch keine Lebensmittel. Lege eins an oder suche online – danach sind sie auch offline verfügbar.'));
    } else {
      actionsRow.append(h('button', { class: 'chip', onclick: () => navigate('/recipe/new') }, icon('plus', { size: 16 }), 'Neues Rezept'));
      const shown = recipes.filter((r) => !q || normalizeSearch(r.name).includes(q));
      list.append(...shown.map((r) => {
        const t = recipeTotals(r, foodsById);
        return h('button', { class: 'food-row', onclick: () => navigate('/recipe/' + r.id) },
          h('span', { class: 'food-row-text' },
            h('strong', null, r.fav ? '★ ' : '', r.name),
            h('small', { class: 'muted' }, `${count(r.items.length, 'Zutat', 'Zutaten')} · pro Portion ${macroText(t.perPortion, { short: true })}`)),
          icon('chevron', { size: 18, cls: 'muted' }));
      }));
      if (!shown.length) list.append(h('p', { class: 'muted small pad' }, recipes.length ? 'Nichts gefunden.' : 'Noch keine Rezepte. Ein Rezept legst du einmal mit Zutaten in Gramm an und loggst es danach mit einem Tipp.'));
    }
  };
  input.addEventListener('input', render);
  render();
  body.append(seg, input, actionsRow, list);
  return { title: 'Lebensmittel', tab: 'foods', body };
}

async function foodMenu(f) {
  const choice = await actionSheet({
    title: f.name,
    message: `${macroText(f)} je 100 ${unitOf(f)}` + (f.portion ? ` · ${f.portion.name} = ${fmtNum(f.portion.grams, 0)} ${unitOf(f)}` : ''),
    items: [
      { label: f.fav ? 'Aus Favoriten entfernen' : 'Als Favorit markieren', value: 'fav', icon: 'star' },
      { label: 'Bearbeiten', value: 'edit', icon: 'edit' },
      { label: 'Löschen', value: 'delete', icon: 'trash', danger: true },
    ],
  });
  if (choice === 'fav') { await repo.saveFood({ ...f, fav: !f.fav }); refresh(); }
  else if (choice === 'edit') { if (await foodFormSheet(f)) refresh(); }
  else if (choice === 'delete') {
    const used = await repo.foodUsage(f.id);
    if (await confirmDialog({
      title: `„${f.name}“ löschen?`,
      message: (used ? `Kommt in ${count(used, 'Rezept', 'Rezepten')} vor – dort fehlt es danach. ` : '') + 'Bereits geloggte Tage bleiben unverändert.',
      confirmLabel: 'Löschen', danger: true,
    })) { await repo.deleteFood(f.id); toast('Gelöscht'); refresh(); }
  }
}

// --- Rezept-Editor ---------------------------------------------------------------------

export async function recipeView(id) {
  const isNew = id === 'new';
  const existing = isNew ? null : (await repo.recipes()).find((r) => r.id === id);
  if (!isNew && !existing) { navigate('/foods', { replace: true }); return null; }
  const r = existing ? structuredClone(existing) : { name: '', portions: 1, items: [] };
  const foods = await repo.foods();
  const foodsById = new Map(foods.map((f) => [f.id, f]));
  let dirty = false;

  const name = h('input', { class: 'title-input', type: 'text', value: r.name, placeholder: 'Name, z. B. Chili con Carne', 'aria-label': 'Name des Rezepts', oninput: () => { r.name = name.value; dirty = true; } });
  const portionsVal = h('span', { class: 'step-val' });
  const cooked = selectOnFocus(h('input', { class: 'input', type: 'text', inputmode: 'decimal', placeholder: 'optional', value: r.cookedGrams ? String(r.cookedGrams) : '' }));
  cooked.addEventListener('input', () => { const v = parseNumber(cooked.value); if (v > 0) r.cookedGrams = v; else delete r.cookedGrams; dirty = true; renderTotals(); });
  const items = h('div', { class: 'card list-card' });
  const totalsBox = h('div', { class: 'recipe-totals' });

  const setPortions = (d) => { r.portions = Math.max(0.5, Math.min(50, (r.portions || 1) + d)); dirty = true; portionsVal.textContent = fmtNum(r.portions, 1); renderTotals(); };
  const renderTotals = () => {
    const t = recipeTotals(r, foodsById);
    clear(totalsBox).append(...[
      h('div', { class: 'info-row' }, h('span', null, 'Gesamt'), h('strong', null, macroText(t.total))),
      h('div', { class: 'info-row' }, h('span', null, 'Pro Portion'), h('strong', null, macroText(t.perPortion))),
      t.per100 ? h('div', { class: 'info-row' }, h('span', null, `Je 100 g ${r.cookedGrams ? '(gekocht)' : '(roh)'}`), h('span', { class: 'muted' }, macroText(t.per100, { short: true }))) : null,
      t.missing ? h('p', { class: 'form-warn small' }, `${count(t.missing, 'Zutat fehlt', 'Zutaten fehlen')} (gelöscht).`) : null,
    ].filter(Boolean));
  };
  const renderItems = () => {
    clear(items);
    if (!r.items.length) items.append(h('p', { class: 'muted small pad' }, 'Noch keine Zutaten.'));
    r.items.forEach((it, i) => {
      const f = foodsById.get(it.foodId);
      const g = selectOnFocus(h('input', { class: 'input grams-input', type: 'text', inputmode: 'decimal', value: String(it.grams).replace('.', ','), 'aria-label': 'Menge' }));
      g.addEventListener('input', () => { const v = parseNumber(g.value); if (v > 0) { it.grams = v; dirty = true; renderTotals(); } });
      items.append(h('div', { class: 'ingredient-row' },
        h('span', { class: 'food-row-text' }, h('strong', null, f ? f.name : 'Gelöschtes Lebensmittel'), h('small', { class: 'muted' }, f ? `${fmtNum(f.kcal, 0)} kcal je 100 ${unitOf(f)}` : '')),
        g, h('span', { class: 'muted small' }, unitOf(f)),
        h('button', { class: 'icon-btn danger', 'aria-label': 'Zutat entfernen', onclick: () => { r.items.splice(i, 1); dirty = true; renderItems(); } }, icon('trash', { size: 20 }))));
    });
    renderTotals();
  };

  const addIngredient = async () => {
    const f = await pickFoodSheet(foods);
    if (!f) return;
    if (!foodsById.has(f.id)) { foods.push(f); foodsById.set(f.id, f); }
    r.items.push({ foodId: f.id, grams: f.portion?.grams || 100 });
    dirty = true;
    renderItems();
  };

  const save = async () => {
    if (!r.name.trim()) { toast('Bitte einen Namen eingeben'); name.focus(); return; }
    if (!r.items.length) { toast('Bitte mindestens eine Zutat hinzufügen'); return; }
    await repo.saveRecipe({ ...r, name: r.name.trim() });
    dirty = false;
    toast('Rezept gespeichert');
    back('/foods');
  };
  const cancel = async () => {
    if (dirty && !(await confirmDialog({ title: 'Änderungen verwerfen?', confirmLabel: 'Verwerfen', danger: true }))) return;
    back('/foods');
  };
  const del = async () => {
    if (!(await confirmDialog({ title: `„${r.name}“ löschen?`, message: 'Bereits geloggte Tage bleiben unverändert.', confirmLabel: 'Löschen', danger: true }))) return;
    await repo.deleteRecipe(r.id);
    toast('Rezept gelöscht');
    back('/foods');
  };

  portionsVal.textContent = fmtNum(r.portions, 1);
  renderItems();
  const body = h('div', { class: 'page' },
    h('div', { class: 'workout-top' }, name),
    h('section', { class: 'card setting-block' },
      h('div', { class: 'rule-row' }, h('span', { class: 'rule-label' }, 'Portionen'),
        h('div', { class: 'stepper' },
          h('button', { class: 'step', 'aria-label': 'Weniger Portionen', onclick: () => setPortions(-0.5) }, '−'), portionsVal,
          h('button', { class: 'step', 'aria-label': 'Mehr Portionen', onclick: () => setPortions(0.5) }, '+'))),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Gewicht gekocht in g (zum Loggen in Gramm)'), cooked)),
    h('h2', { class: 'section-title' }, 'Zutaten (roh, in Gramm)'),
    items,
    h('button', { class: 'btn secondary block', onclick: addIngredient }, icon('plus'), 'Zutat hinzufügen'),
    h('h2', { class: 'section-title' }, 'Nährwerte'),
    h('section', { class: 'card list-card' }, totalsBox),
    h('button', { class: 'btn ghost block', onclick: async () => { r.fav = !r.fav; dirty = true; toast(r.fav ? '★ Favorit' : 'Kein Favorit mehr'); } }, icon('star', { size: 20 }), 'Favorit umschalten'),
    isNew ? null : h('button', { class: 'btn danger-text block', onclick: del }, 'Rezept löschen'));
  return {
    title: isNew ? 'Neues Rezept' : 'Rezept', back: '/foods', onBack: cancel, tab: 'foods', hideTabbar: true,
    actions: [h('button', { class: 'btn primary small', onclick: save }, 'Speichern')], body,
  };
}

/** Sheet: Lebensmittel für eine Zutat wählen (lokal, neu anlegen oder online). */
function pickFoodSheet(foods) {
  return new Promise((resolve) => {
    let picked = null;
    const input = h('input', { class: 'input', type: 'search', placeholder: 'Suchen …', autocomplete: 'off' });
    const list = h('div', { class: 'food-list' });
    const render = () => {
      const q = normalizeSearch(input.value);
      clear(list).append(...foods.filter((f) => !q || normalizeSearch(`${f.name} ${f.brand || ''}`).includes(q)).slice(0, 60).map((f) =>
        h('button', { class: 'food-row', onclick: () => { picked = f; s.close(); } },
          h('span', { class: 'food-row-text' }, h('strong', null, f.name), h('small', { class: 'muted' }, `${fmtNum(f.kcal, 0)} kcal · P ${fmtNum(f.protein, 1)} g je 100 ${unitOf(f)}`)))));
    };
    input.addEventListener('input', render);
    const s = openSheet({
      title: 'Zutat wählen',
      full: true,
      body: h('div', { class: 'form' },
        input,
        h('div', { class: 'quick-actions' },
          h('button', { class: 'chip', onclick: async () => { const f = await foodFormSheet(input.value.trim() ? { name: input.value.trim() } : null); if (f) { picked = f; s.close(); } } }, icon('plus', { size: 16 }), 'Neu anlegen'),
          h('button', { class: 'chip', onclick: async () => { const f = await offSearchSheet(input.value); if (f) { picked = f; s.close(); } } }, icon('search', { size: 16 }), 'Online suchen')),
        list),
      onClose: () => resolve(picked),
    });
    render();
  });
}
