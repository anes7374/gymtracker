// Bausteine für die Ernährung: Menge wählen, Lebensmittel anlegen/prüfen,
// Open Food Facts durchsuchen.

import { h, clear, toast, selectOnFocus } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheets.js';
import * as repo from '../repo.js';
import { macrosFor, recipeTotals, OFF_SEARCH, OFF_PRODUCT, foodFromOFF, offCandidate } from '../lib/nutrition.js';
import { fmtNum, parseNumber } from '../lib/format.js';

/** „540 kcal · P 32 g · KH 60 g · F 18 g“ */
export function macroText(m, { short = false } = {}) {
  const parts = [`${fmtNum(m.kcal, 0)} kcal`, `P ${fmtNum(m.protein, 0)} g`];
  if (!short) parts.push(`KH ${fmtNum(m.carbs, 0)} g`, `F ${fmtNum(m.fat, 0)} g`);
  return parts.join(' · ');
}

/** Einheit eines Lebensmittels für Anzeigen. */
export const unitOf = (food) => (food?.unit === 'ml' ? 'ml' : 'g');

/** Menge eines Eintrags lesbar: „80 g“, „1,5 Portionen“. */
export function amountText(amount, unit, food = null) {
  if (unit === 'portion') return `${fmtNum(amount, 2)} ${amount === 1 ? 'Portion' : 'Portionen'}`;
  return `${fmtNum(amount, 0)} ${unitOf(food)}`;
}

/** Rezept-Nährwerte mit den aktuellen Lebensmitteln. */
export async function totalsFor(recipe) {
  const foods = new Map((await repo.foods()).map((f) => [f.id, f]));
  return recipeTotals(recipe, foods);
}

/**
 * Sheet: Menge für ein Lebensmittel oder Rezept wählen.
 * type 'food' | 'recipe'; für Rezepte `totals` mitgeben.
 * Rückgabe: Promise<{ amount, unit } | null>
 */
export function amountSheet({ item, type, totals = null, amount = null, unit = null, title = null, confirmLabel = 'Hinzufügen' }) {
  return new Promise((resolve) => {
    const canPortion = type === 'recipe' || !!item.portion;
    const canGrams = type === 'food' || !!totals?.per100;
    let u = unit || (type === 'recipe' ? (canGrams && !totals?.perPortion ? 'g' : 'portion') : 'g');
    if (u === 'portion' && !canPortion) u = 'g';
    if (u === 'g' && !canGrams) u = 'portion';
    const defaults = { g: type === 'food' ? (item.portion?.grams || 100) : 300, portion: 1 };
    let value = amount ?? defaults[u];
    let result = null;

    const input = selectOnFocus(h('input', { class: 'input amount-input', type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': 'Menge' }));
    const unitLabel = h('span', { class: 'amount-unit' });
    const preview = h('div', { class: 'amount-preview' });
    const chips = h('div', { class: 'chips wrap' });
    const seg = h('div', { class: 'segmented small' });

    const macros = () => {
      const v = parseNumber(input.value) ?? 0;
      if (type === 'recipe') {
        const base = u === 'portion' ? totals.perPortion : totals.per100;
        const f = u === 'portion' ? v : v / 100;
        return { kcal: Math.round(base.kcal * f), protein: base.protein * f, carbs: base.carbs * f, fat: base.fat * f };
      }
      return macrosFor(item, u === 'portion' ? item.portion.grams * v : v);
    };
    const update = () => {
      const m = macros();
      clear(preview).append(
        h('strong', { class: 'amount-kcal' }, `${fmtNum(m.kcal, 0)} kcal`),
        h('span', { class: 'muted' }, `Protein ${fmtNum(m.protein, 1)} g · KH ${fmtNum(m.carbs, 1)} g · Fett ${fmtNum(m.fat, 1)} g`));
    };
    const step = () => (u === 'portion' ? 0.5 : 10);
    const setValue = (v) => { value = Math.max(0, Math.round(v * 100) / 100); input.value = fmtNum(value, u === 'portion' ? 2 : 0, false); update(); };
    const render = () => {
      unitLabel.textContent = u === 'portion' ? (item.portion?.name && type === 'food' ? `× ${item.portion.name}` : 'Portionen') : unitOf(type === 'food' ? item : null);
      const presets = u === 'portion' ? [0.5, 1, 1.5, 2] : type === 'food' && item.portion ? [50, 100, item.portion.grams, 200] : [50, 100, 150, 200, 250];
      clear(chips).append(...[...new Set(presets)].map((p) => h('button', { class: 'chip', onclick: () => setValue(p) }, u === 'portion' ? fmtNum(p, 1) : `${fmtNum(p, 0)} ${unitOf(item)}`)));
      clear(seg);
      if (canPortion && canGrams) {
        for (const [key, label] of [['g', type === 'food' ? (unitOf(item) === 'ml' ? 'Milliliter' : 'Gramm') : 'Gramm'], ['portion', 'Portionen']]) {
          seg.append(h('button', {
            class: 'seg' + (u === key ? ' active' : ''),
            onclick: () => { if (u === key) return; u = key; render(); setValue(defaults[u]); },
          }, label));
        }
      }
      update();
    };
    input.addEventListener('input', update);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') confirm(); });
    const confirm = () => {
      const v = parseNumber(input.value);
      if (!(v > 0)) { toast('Bitte eine Menge eingeben'); input.focus(); return; }
      result = { amount: v, unit: u };
      s.close();
    };

    const sub = type === 'recipe'
      ? `Rezept · ${totals.perPortion.kcal} kcal pro Portion${totals.missing ? ` · ${totals.missing} Zutat(en) fehlen` : ''}`
      : `${fmtNum(item.kcal, 0)} kcal je 100 ${unitOf(item)}` + (item.portion ? ` · ${item.portion.name} = ${fmtNum(item.portion.grams, 0)} ${unitOf(item)}` : '');
    const s = openSheet({
      title: title || item.name,
      body: h('div', { class: 'form amount-sheet' },
        h('p', { class: 'muted small', style: { margin: 0 } }, [item.brand, sub].filter(Boolean).join(' · ')),
        seg,
        h('div', { class: 'amount-row' },
          h('button', { class: 'step', 'aria-label': 'Weniger', onclick: () => setValue((parseNumber(input.value) ?? 0) - step()) }, '−'),
          input, unitLabel,
          h('button', { class: 'step', 'aria-label': 'Mehr', onclick: () => setValue((parseNumber(input.value) ?? 0) + step()) }, '+')),
        chips, preview),
      footer: h('button', { class: 'btn primary block', onclick: confirm }, confirmLabel),
      onClose: () => resolve(result),
    });
    render();
    setValue(value);
    requestAnimationFrame(() => input.focus());
  });
}

/**
 * Sheet: Lebensmittel anlegen oder bearbeiten (Werte je 100 g/ml). Auch zum
 * Prüfen von Open-Food-Facts-Daten vor dem Speichern.
 * Rückgabe: Promise<gespeichertes Lebensmittel | null>
 */
export function foodFormSheet(food = null, { title = null } = {}) {
  return new Promise((resolve) => {
    const f = food || {};
    let saved = null;
    const field = (label, value, { inputmode = 'decimal', placeholder = '' } = {}) => {
      const el = h('input', { class: 'input', type: 'text', inputmode, autocomplete: 'off', placeholder, value: value == null ? '' : String(value).replace('.', ',') });
      return [h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), el), el];
    };
    const [nameF, name] = field('Name', f.name, { inputmode: 'text', placeholder: 'z. B. Skyr Natur' });
    const [brandF, brand] = field('Marke (optional)', f.brand, { inputmode: 'text' });
    const [kcalF, kcal] = field('Kalorien (kcal)', f.kcal);
    const [protF, prot] = field('Protein (g)', f.protein);
    const [carbF, carb] = field('Kohlenhydrate (g)', f.carbs);
    const [fatF, fat] = field('Fett (g)', f.fat);
    const [porNameF, porName] = field('Portion – Name', f.portion?.name, { inputmode: 'text', placeholder: 'z. B. 1 Becher' });
    const [porGramsF, porGrams] = field('Portion – Menge', f.portion?.grams, { inputmode: 'decimal', placeholder: 'g / ml' });
    const [codeF, code] = field('Barcode (optional)', f.barcode, { inputmode: 'numeric' });
    let unit = f.unit === 'ml' ? 'ml' : 'g';
    const unitSeg = h('div', { class: 'segmented small' });
    const per = h('span');
    const renderUnit = () => {
      clear(unitSeg).append(...[['g', 'je 100 g'], ['ml', 'je 100 ml']].map(([k, label]) =>
        h('button', { class: 'seg' + (unit === k ? ' active' : ''), onclick: () => { unit = k; renderUnit(); } }, label)));
      per.textContent = `Nährwerte ${unit === 'ml' ? 'je 100 ml' : 'je 100 g'}`;
    };
    renderUnit();
    const warn = h('p', { class: 'form-warn small', hidden: !f.suspicious },
      'Die Werte passen nicht ganz zusammen (Kalorien vs. Protein/KH/Fett). Bitte mit der Verpackung vergleichen.');

    const save = async () => {
      const n = name.value.trim();
      const k = parseNumber(kcal.value);
      if (!n) { toast('Bitte einen Namen eingeben'); name.focus(); return; }
      if (k == null || k < 0) { toast('Bitte die Kalorien eingeben'); kcal.focus(); return; }
      const pg = parseNumber(porGrams.value);
      const item = {
        ...(f.id ? f : {}),
        name: n, kcal: Math.round(k),
        protein: parseNumber(prot.value) ?? 0, carbs: parseNumber(carb.value) ?? 0, fat: parseNumber(fat.value) ?? 0,
        unit, source: f.source || 'custom',
      };
      if (brand.value.trim()) item.brand = brand.value.trim(); else delete item.brand;
      if (code.value.trim()) item.barcode = code.value.trim(); else delete item.barcode;
      if (pg > 0) item.portion = { name: porName.value.trim() || 'Portion', grams: pg }; else delete item.portion;
      saved = await repo.saveFood(item);
      s.close();
    };

    const s = openSheet({
      title: title || (f.id ? 'Lebensmittel bearbeiten' : 'Neues Lebensmittel'),
      full: true,
      body: h('div', { class: 'form' },
        f.source === 'off' ? h('p', { class: 'muted small', style: { margin: 0 } }, 'Aus Open Food Facts – von Nutzern gepflegt. Kurz mit der Verpackung vergleichen und bei Bedarf korrigieren.') : null,
        warn, nameF, brandF,
        h('div', { class: 'field-head' }, h('span', { class: 'field-label' }, per), unitSeg),
        h('div', { class: 'grid2 form-grid' }, kcalF, protF, carbF, fatF),
        h('div', { class: 'grid2 form-grid' }, porNameF, porGramsF),
        codeF),
      footer: h('button', { class: 'btn primary block', onclick: save }, 'Speichern'),
      onClose: () => resolve(saved),
    });
    if (!f.name) requestAnimationFrame(() => name.focus());
  });
}

// --- Open Food Facts ---------------------------------------------------------------

// Open Food Facts erlaubt 10 Suchen pro Minute – darüber droht eine Sperre.
const searchTimes = [];
export function offSearchAllowed(now = Date.now()) {
  while (searchTimes.length && searchTimes[0] < now - 60000) searchTimes.shift();
  return searchTimes.length < 8;
}

async function fetchJSON(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

/**
 * Sucht Markenprodukte (Name). Rückgabe: [{ code, name, brand, quantity }] –
 * Nährwerte lädt erst productFood() beim Antippen. Erst Österreich/Deutschland,
 * ohne Treffer weltweit.
 */
export async function searchOFF(query) {
  const q = query.trim();
  if (!offSearchAllowed()) throw Object.assign(new Error('Zu viele Suchen'), { code: 'rate' });
  searchTimes.push(Date.now());
  let data = await fetchJSON(OFF_SEARCH(q));
  let list = (data?.hits || []).map(offCandidate).filter(Boolean);
  if (!list.length && offSearchAllowed()) {
    searchTimes.push(Date.now());
    data = await fetchJSON(OFF_SEARCH(q, { local: false }));
    list = (data?.hits || []).map(offCandidate).filter(Boolean);
  }
  return list;
}

/** Produkt mit Nährwerten laden (Barcode). Rückgabe: Lebensmittel-Vorschlag, { missing: true, ... } ohne Werte, oder null. */
export async function productFood(code, fallbackName = '') {
  const data = await fetchJSON(OFF_PRODUCT(code));
  if (!data?.product) return null;
  const f = foodFromOFF({ code, ...data.product });
  if (f) return f;
  const name = String(data.product.product_name_de || data.product.product_name || fallbackName || '').trim();
  return { missing: true, name, barcode: code, source: 'off' };
}

/**
 * Barcode -> gespeichertes Lebensmittel. Schon vorhanden? Dann direkt. Sonst bei
 * Open Food Facts nachschlagen, Werte prüfen lassen, speichern. Ohne Werte: selbst eintragen.
 */
export async function foodForBarcode(code) {
  const existing = (await repo.foods()).find((x) => x.barcode === code);
  if (existing) return existing;
  let f;
  try {
    f = await productFood(code);
  } catch {
    toast(navigator.onLine === false ? 'Offline – Produkt kann nicht nachgeschlagen werden' : 'Nachschlagen fehlgeschlagen');
    return foodFormSheet({ barcode: code }, { title: 'Neues Lebensmittel' });
  }
  if (!f) {
    toast('Produkt unbekannt – bitte Werte von der Verpackung eintragen');
    return foodFormSheet({ barcode: code }, { title: 'Neues Lebensmittel' });
  }
  if (f.missing) {
    toast('Für dieses Produkt fehlen die Nährwerte – bitte von der Verpackung eintragen');
    return foodFormSheet({ name: f.name, barcode: code, source: 'off' }, { title: 'Werte eintragen' });
  }
  return foodFormSheet(f, { title: 'Werte prüfen' });
}
