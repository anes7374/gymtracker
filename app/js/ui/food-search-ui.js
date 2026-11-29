// Ein Suchfeld für alles: eigene Lebensmittel & Rezepte, Grundnahrungsmittel (BLS)
// und Markenprodukte (Open Food Facts) – dazu Barcode-Scanner.

import { h, clear, toast } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheets.js';
import * as repo from '../repo.js';
import { foodFormSheet, searchOFF, productFood, foodForBarcode, unitOf, amountText } from './food-ui.js';
import { scanBarcode } from './scanner.js';
import { buildIndex, searchAll, foodFromBase } from '../lib/food-search.js';
import { recentItems, frequentItems, looksLikeBarcode } from '../lib/nutrition.js';
import { fmtNum } from '../lib/format.js';

// Grundnahrungsmittel einmal laden (liegt offline im App-Cache)
let basePromise = null;
export function loadBase() {
  if (!basePromise) {
    basePromise = fetch(new URL('../../data/bls.json', import.meta.url))
      .then((r) => r.json())
      .then((d) => buildIndex(d.items))
      .catch((err) => { basePromise = null; throw err; });
  }
  return basePromise;
}

/** Grundnahrungsmittel als eigenes Lebensmittel sichern (feste ID, also nie doppelt). */
async function saveBase(b) {
  const existing = (await repo.foods()).find((f) => f.id === 'bls-' + b.code);
  return existing || repo.saveFood(foodFromBase(b));
}

const kcalLine = (f) => `${fmtNum(f.kcal, 0)} kcal · P ${fmtNum(f.protein, 1)} g je 100 ${unitOf(f)}`;

/**
 * Such-Panel. onPick(item, type, preset?) wird mit einem gespeicherten
 * Lebensmittel ('food') oder Rezept ('recipe') aufgerufen.
 * withRecipes: Rezepte anbieten · tabs: Listen ohne Suchbegriff (Zuletzt, Häufig …)
 * meal: bevorzugte Mahlzeit für „Zuletzt“.
 * Rückgabe: { el, focus, refresh }
 */
export function foodSearchPanel({ onPick, withRecipes = true, tabs = true, meal = null, extra = null }) {
  const state = { tab: 'recent', off: null, offFor: '', offLoading: false };
  let foods = [], recipes = [], log = [], base = null;
  const input = h('input', { class: 'input', type: 'search', placeholder: 'Suchen – z. B. Hähnchen, Skyr, Haferflocken', enterkeyhint: 'search', autocomplete: 'off', 'aria-label': 'Lebensmittel suchen' });
  const scanBtn = h('button', { class: 'btn secondary scan-btn', 'aria-label': 'Barcode scannen', onclick: () => scan() }, icon('barcode', { size: 22 }));
  const tabsEl = h('div', { class: 'segmented small' });
  const list = h('div', { class: 'food-list' });

  const row = (title, sub, onclick, { tag = null, iconName = 'plus' } = {}) => h('button', { class: 'food-row', onclick },
    h('span', { class: 'food-row-text' }, h('strong', null, title), sub ? h('small', { class: 'muted' }, sub) : null),
    tag ? h('span', { class: 'tag new' }, tag) : null,
    icon(iconName, { size: 20, cls: 'muted' }));
  const section = (title) => h('div', { class: 'list-section' }, title);

  const pick = async (item, type, preset) => { await onPick(item, type, preset); };
  const foodRow = (f, sub = null, preset = undefined) => row((f.fav ? '★ ' : '') + f.name, sub || [f.brand, kcalLine(f)].filter(Boolean).join(' · '), () => pick(f, 'food', preset),
    { tag: f.source === 'bls' ? 'BLS' : f.source === 'off' ? 'OFF' : null });
  const recipeRow = (r, sub = null, preset = undefined) => row((r.fav ? '★ ' : '') + r.name, sub || `Rezept · ${r.items.length} Zutaten`, () => pick(r, 'recipe', preset));

  async function scan() {
    const code = await scanBarcode();
    if (!code) return;
    const f = await foodForBarcode(code);
    if (f) { await reload(); await pick(f, 'food'); }
  }

  async function runOnline() {
    const q = input.value.trim();
    if (q.length < 2) return;
    if (looksLikeBarcode(q)) {
      const f = await foodForBarcode(q.replace(/\s/g, ''));
      if (f) { await reload(); await pick(f, 'food'); }
      return;
    }
    state.offLoading = true; state.offFor = q; state.off = null;
    render();
    try {
      state.off = await searchOFF(q);
    } catch (err) {
      state.off = [];
      toast(err?.code === 'rate' ? 'Kurz warten – Open Food Facts erlaubt nur wenige Suchen pro Minute'
        : navigator.onLine === false ? 'Offline – Markenprodukte gehen nur mit Internet' : 'Online-Suche fehlgeschlagen');
    }
    state.offLoading = false;
    render();
  }

  async function pickProduct(c) {
    const existing = foods.find((f) => f.barcode === c.code);
    if (existing) { await pick(existing, 'food'); return; }
    let f;
    try {
      f = await productFood(c.code, c.name);
    } catch {
      toast('Produkt konnte nicht geladen werden');
      return;
    }
    const saved = !f || f.missing
      ? await foodFormSheet({ name: c.name, brand: c.brand, barcode: c.code, source: 'off' }, { title: 'Werte eintragen' })
      : await foodFormSheet(f, { title: 'Werte prüfen' });
    if (saved) { await reload(); await pick(saved, 'food'); }
  }

  function render() {
    const q = input.value.trim();
    clear(tabsEl);
    clear(list);
    if (q) {
      if (state.offFor && state.offFor !== q) { state.off = null; state.offFor = ''; }
      const own = [
        ...foods.map((f) => ({ item: f, type: 'food', name: f.name, used: usedCount.get('food:' + f.id) || 0 })),
        ...(withRecipes ? recipes.map((r) => ({ item: r, type: 'recipe', name: r.name, used: usedCount.get('recipe:' + r.id) || 0 })) : []),
      ];
      const res = searchAll(q, { own, base: base || [], ownIds: new Set(foods.map((f) => f.id)) });
      if (res.own.length) {
        list.append(section('Meine'), ...res.own.map((o) => (o.type === 'recipe' ? recipeRow(o.item) : foodRow(o.item))));
      }
      if (base == null) list.append(section('Grundnahrungsmittel'), h('p', { class: 'muted small pad' }, 'lädt …'));
      else if (res.base.length) {
        list.append(section('Grundnahrungsmittel'),
          ...res.base.map((b) => row(b.name, `${fmtNum(b.kcal, 0)} kcal · P ${fmtNum(b.protein, 1)} g je 100 g`, async () => pick(await saveBase(b), 'food'))));
      }
      // Markenprodukte (online)
      list.append(section('Markenprodukte'));
      if (state.offLoading) list.append(h('p', { class: 'muted small pad' }, 'Suche bei Open Food Facts …'));
      else if (state.off && state.offFor === q) {
        if (!state.off.length) list.append(h('p', { class: 'muted small pad' }, 'Keine Markenprodukte gefunden.'));
        list.append(...state.off.map((c) => row(c.name, [c.brand, c.quantity].filter(Boolean).join(' · ') || 'Open Food Facts', () => pickProduct(c), { iconName: 'chevron' })));
      } else {
        list.append(row(looksLikeBarcode(q) ? 'Barcode nachschlagen' : `„${q}“ bei Open Food Facts suchen`, 'Markenprodukte, z. B. von Spar, Billa, Hofer', runOnline, { iconName: 'search' }));
      }
      list.append(row('Neues Lebensmittel anlegen', 'Werte von der Verpackung abschreiben', async () => {
        const f = await foodFormSheet(looksLikeBarcode(q) ? { barcode: q } : { name: q });
        if (f) { await reload(); await pick(f, 'food'); }
      }, { iconName: 'edit' }));
      return;
    }
    if (!tabs) {
      list.append(...foods.slice(0, 80).map((f) => foodRow(f)));
      if (!foods.length) list.append(h('p', { class: 'muted small center' }, 'Suche oben nach einem Lebensmittel oder scanne einen Barcode.'));
      return;
    }
    const tabDefs = [['recent', 'Zuletzt'], ['frequent', 'Häufig'], ['fav', 'Favoriten'], ...(withRecipes ? [['recipes', 'Rezepte']] : []), ...(extra ? [[extra.key, extra.label]] : [])];
    tabsEl.append(...tabDefs.map(([key, label]) => h('button', { class: 'seg' + (state.tab === key ? ' active' : ''), onclick: () => { state.tab = key; render(); } }, label)));
    const byRef = (x) => (x.ref.type === 'recipe' ? recipes.find((r) => r.id === x.ref.id) : foods.find((f) => f.id === x.ref.id));
    const fromLog = (items, sub) => items.map((x) => {
      const it = byRef(x);
      if (!it) return null;
      const preset = { amount: x.amount, unit: x.unit };
      return x.ref.type === 'recipe' ? recipeRow(it, sub(x, it), preset) : foodRow(it, sub(x, it), preset);
    }).filter(Boolean);
    let rows = [];
    if (state.tab === 'recent') rows = fromLog(recentItems(log, { meal, limit: 30 }), (x, it) => `zuletzt ${amountText(x.amount, x.unit, it)}`);
    else if (state.tab === 'frequent') rows = fromLog(frequentItems(log), (x, it) => `${x.count}× in 60 Tagen · zuletzt ${amountText(x.amount, x.unit, it)}`);
    else if (state.tab === 'fav') rows = [...recipes.filter((r) => r.fav).map((r) => recipeRow(r)), ...foods.filter((f) => f.fav).map((f) => foodRow(f))];
    else if (state.tab === 'recipes') rows = recipes.map((r) => recipeRow(r));
    else if (extra && state.tab === extra.key) rows = extra.render();
    list.append(...rows);
    if (!rows.length) {
      list.append(h('p', { class: 'muted small center' }, {
        recent: 'Noch nichts gegessen. Suche oben oder scanne einen Barcode.',
        frequent: 'Noch nichts gegessen.',
        fav: 'Noch keine Favoriten. Unter „Lebensmittel“ mit ★ markieren.',
        recipes: 'Noch keine Rezepte. Unter „Lebensmittel“ → Rezepte anlegen.',
      }[state.tab] || (extra?.empty ?? '')));
    }
  }

  let usedCount = new Map();
  async function reload() {
    [foods, recipes, log] = await Promise.all([repo.foods(), repo.recipes(), repo.foodLog()]);
    usedCount = new Map();
    for (const e of log) { const k = e.ref.type + ':' + e.ref.id; usedCount.set(k, (usedCount.get(k) || 0) + 1); }
    render();
  }

  let t = null;
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(render, 120); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); runOnline(); } });
  reload();
  loadBase().then((b) => { base = b; render(); }).catch(() => { base = []; render(); });

  const el = h('div', { class: 'food-search' }, h('div', { class: 'search-row' }, input, scanBtn), tabsEl, list);
  return { el, focus: () => input.focus(), refresh: reload };
}

/** Sheet: Lebensmittel suchen und wählen (z. B. Zutat für ein Rezept). Rückgabe: Promise<Lebensmittel | null> */
export function pickFoodSheet({ title = 'Lebensmittel wählen' } = {}) {
  return new Promise((resolve) => {
    let picked = null;
    const panel = foodSearchPanel({ withRecipes: false, tabs: false, onPick: (f) => { picked = f; s.close(); } });
    const s = openSheet({ title, full: true, body: panel.el, onClose: () => resolve(picked) });
    requestAnimationFrame(() => panel.focus());
  });
}
