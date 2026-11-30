// Rezept eintragen mit anpassbaren Zutaten: Portionen/Gramm, jede Zutat änderbar,
// entfernen, hinzufügen, Summe live, „Nur heute“ oder „Rezept dauerhaft anpassen“.

import { h, clear, toast, selectOnFocus } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheets.js';
import * as repo from '../repo.js';
import { pickFoodSheet } from './food-search-ui.js';
import {
  ingredientsFromRecipe, ingredientMacros, sumIngredients, scaleIngredients, setIngredientGrams,
  removeIngredient, addIngredient, ingredientsDiffer, recipeFactor, recipeGrams,
  entryFromIngredients, recipeFromIngredients,
} from '../lib/recipe-entry.js';
import { fmtNum, parseNumber } from '../lib/format.js';

/**
 * recipe: Rezept · amount/unit: Startmenge · ingredients: vorhandene Momentaufnahme
 * (beim Bearbeiten) oder null (= Standard aus dem Rezept).
 * Rückgabe: Promise<{ amount, unit, ingredients, persist } | null>
 *   persist = true: Nutzer will die Mengen als neue Standardmengen des Rezepts.
 */
export async function recipeEntrySheet({ recipe, amount = 1, unit = 'portion', ingredients = null, confirmLabel = 'Hinzufügen', title = null, canPersist = true }) {
  const foodsById = new Map((await repo.foods()).map((f) => [f.id, f]));
  return new Promise((resolve) => {
    let u = unit;
    let value = amount;
    const defaults = () => ingredientsFromRecipe(recipe, foodsById, value, u);
    let list = ingredients ? ingredients.map((i) => ({ ...i })) : defaults().ingredients;
    // Ausgangsstand fürs Skalieren: Portionen ändern rechnet immer von hier aus
    // (nicht Schritt für Schritt – sonst summieren sich beim Tippen Rundungsfehler).
    let base = { list, value };
    const rebase = () => { base = { list, value }; };
    const missing = defaults().missing;
    let result = null;

    const input = selectOnFocus(h('input', { class: 'input amount-input', type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': 'Menge' }));
    const unitLabel = h('span', { class: 'amount-unit' });
    const seg = h('div', { class: 'segmented small' });
    const summary = h('div', { class: 'amount-preview recipe-sum' });
    const listEl = h('div', { class: 'ingredient-list' });
    const resetBtn = h('button', { class: 'btn ghost block', onclick: () => reset() }, icon('restart', { size: 18 }), 'Auf Standard zurücksetzen');
    const foot = h('div', { class: 'recipe-foot' });

    const isModified = () => ingredientsDiffer(list, defaults().ingredients);

    function renderSummary() {
      const m = sumIngredients(list);
      clear(summary).append(
        h('strong', { class: 'amount-kcal' }, `${fmtNum(m.kcal, 0)} kcal`),
        h('span', { class: 'muted' }, `Protein ${fmtNum(m.protein, 1)} g · KH ${fmtNum(m.carbs, 1)} g · Fett ${fmtNum(m.fat, 1)} g`));
    }

    function renderList() {
      clear(listEl);
      list.forEach((ing, k) => {
        const g = selectOnFocus(h('input', {
          class: 'input grams-input', type: 'text', inputmode: 'decimal', autocomplete: 'off',
          value: fmtNum(ing.grams, ing.grams < 10 ? 1 : 0, false), 'aria-label': `${ing.name} in Gramm`,
        }));
        const macroEl = h('small', { class: 'muted' });
        const showMacros = () => { const m = ingredientMacros(list[k]); macroEl.textContent = `${fmtNum(m.kcal, 0)} kcal · P ${fmtNum(m.protein, 1)} g`; };
        showMacros();
        g.addEventListener('input', () => {
          list = setIngredientGrams(list, k, parseNumber(g.value) ?? 0);
          rebase();
          showMacros(); renderSummary(); renderFoot();
        });
        listEl.append(h('div', { class: 'ingredient-row edit' },
          h('span', { class: 'food-row-text' }, h('strong', null, ing.name), macroEl),
          g, h('span', { class: 'muted small' }, 'g'),
          h('button', {
            class: 'icon-btn danger', 'aria-label': `${ing.name} entfernen`,
            onclick: () => { list = removeIngredient(list, k); rebase(); renderAll(); },
          }, icon('close', { size: 20 }))));
      });
      if (!list.length) listEl.append(h('p', { class: 'muted small pad' }, 'Keine Zutaten – füge eine hinzu oder setze auf Standard zurück.'));
      listEl.append(h('button', { class: 'btn secondary block', onclick: addOne }, icon('plus', { size: 20 }), 'Zutat hinzufügen'));
    }

    function renderFoot() {
      // Rezept gelöscht: nur diesen Eintrag ändern, kein Standard zum Zurücksetzen
      const mod = canPersist && isModified();
      resetBtn.hidden = !mod;
      clear(foot).append(mod
        ? h('div', { class: 'recipe-foot-row' },
          h('button', { class: 'btn secondary', onclick: () => confirm(true) }, 'Rezept dauerhaft anpassen'),
          h('button', { class: 'btn primary', onclick: () => confirm(false) }, 'Nur heute'))
        : h('button', { class: 'btn primary block', onclick: () => confirm(false) }, confirmLabel));
    }

    function renderUnit() {
      unitLabel.textContent = u === 'portion' ? 'Portionen' : 'g';
      clear(seg).append(...[['portion', 'Portionen'], ['g', 'Gramm']].map(([k, label]) => h('button', {
        class: 'seg' + (u === k ? ' active' : ''),
        onclick: () => {
          if (u === k) return;
          // gleiche Menge, nur andere Einheit – Zutaten bleiben, die Zahl wird umgerechnet
          const f = recipeFactor(recipe, value, u);
          u = k;
          value = k === 'portion' ? Math.round(f * (recipe.portions > 0 ? recipe.portions : 1) * 100) / 100 : Math.round(f * recipeGrams(recipe));
          input.value = fmtNum(value, u === 'portion' ? 2 : 0, false);
          rebase();
          renderUnit();
        },
      }, label)));
    }

    function renderAll() { renderList(); renderSummary(); renderFoot(); }

    function setAmount(v) {
      if (!(v > 0) || !(base.value > 0)) return;
      // Alle Zutaten im Verhältnis mitskalieren (auch angepasste)
      list = scaleIngredients(base.list, v / base.value);
      value = v;
      renderAll();
    }

    function reset() {
      list = defaults().ingredients;
      rebase();
      renderAll();
      toast('Standardmengen wiederhergestellt');
    }

    async function addOne() {
      const f = await pickFoodSheet({ title: 'Zutat hinzufügen' });
      if (!f) return;
      foodsById.set(f.id, f);
      list = addIngredient(list, f, f.portion?.grams || 100);
      rebase();
      renderAll();
      // neue Zutat direkt zum Ändern anbieten
      requestAnimationFrame(() => [...listEl.querySelectorAll('.grams-input')].pop()?.focus());
    }

    function confirm(persist) {
      if (!list.length) { toast('Bitte mindestens eine Zutat behalten'); return; }
      result = { amount: value, unit: u, ingredients: list, persist };
      s.close();
    }

    input.value = fmtNum(value, u === 'portion' ? 2 : 0, false);
    input.addEventListener('input', () => setAmount(parseNumber(input.value)));
    input.addEventListener('blur', () => { rebase(); input.value = fmtNum(value, u === 'portion' ? 2 : 0, false); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { input.blur(); } });
    const step = (d) => { const v = Math.max(u === 'portion' ? 0.5 : 10, value + d * (u === 'portion' ? 0.5 : 50)); input.value = fmtNum(v, u === 'portion' ? 2 : 0, false); setAmount(v); rebase(); };

    const s = openSheet({
      title: title || recipe.name,
      full: true,
      body: h('div', { class: 'form amount-sheet recipe-sheet' },
        summary,
        seg,
        h('div', { class: 'amount-row' },
          h('button', { class: 'step', 'aria-label': 'Weniger', onclick: () => step(-1) }, '−'),
          input, unitLabel,
          h('button', { class: 'step', 'aria-label': 'Mehr', onclick: () => step(1) }, '+')),
        h('h3', { class: 'field-label' }, 'Zutaten'),
        missing ? h('p', { class: 'form-warn small' }, `${missing} Zutat(en) gibt es nicht mehr und fehlen hier.`) : null,
        listEl,
        resetBtn,
        h('p', { class: 'muted small', style: { margin: 0 } }, 'Änderungen gelten nur für diesen Eintrag – außer du wählst „Rezept dauerhaft anpassen“.')),
      footer: foot,
      onClose: () => resolve(result),
    });
    if (canPersist) renderUnit(); else seg.hidden = true;
    renderAll();
  });
}

/**
 * Ergebnis des Sheets speichern: EIN Eintrag mit Zutaten-Momentaufnahme. Bei
 * „Rezept dauerhaft anpassen“ werden die Mengen zusätzlich die neue Standardmenge.
 * existing: vorhandener Eintrag (Bearbeiten) – id, Tag, Zeit und Mahlzeit bleiben.
 */
export async function saveRecipeEntry(res, { recipe, meal, day, at = Date.now(), existing = null }) {
  const entry = entryFromIngredients({
    recipe, amount: res.amount, unit: res.unit, ingredients: res.ingredients,
    meal: existing?.meal ?? meal, day: existing?.day ?? day, at: existing?.at ?? at, id: existing?.id,
  });
  if (existing) entry.name = existing.name;
  const saved = await repo.saveLogEntry(entry);
  if (res.persist) {
    const { recipe: next, skipped } = recipeFromIngredients(recipe, res.ingredients, res.amount, res.unit);
    await repo.saveRecipe(next);
    toast(skipped.length
      ? `Rezept angepasst – ohne ${skipped.join(', ')} (gibt es nicht mehr)`
      : `„${recipe.name}“ hat jetzt die neuen Standardmengen`);
  }
  return saved;
}

/** Standard-Eintrag ohne Sheet (z. B. „Alles übernehmen“ im Wochenplan) – auch mit Momentaufnahme. */
export async function quickRecipeEntry({ recipe, amount, unit, meal, day, at }) {
  const foodsById = new Map((await repo.foods()).map((f) => [f.id, f]));
  const { ingredients } = ingredientsFromRecipe(recipe, foodsById, amount, unit);
  return repo.saveLogEntry(entryFromIngredients({ recipe, amount, unit, ingredients, meal, day, at }));
}
