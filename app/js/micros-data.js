// Mikronährstoffe in der App: Tabelle laden (nur bei Bedarf), Plan-Lebensmittel
// automatisch einem BLS-Eintrag zuordnen, Bericht für einen Tag bauen.

import * as repo from './repo.js';
import { loadBase } from './ui/food-search-ui.js';
import { microTable, microReport, canAutoMatch, autoMatch } from './lib/micros.js';

let tablePromise = null;
/** Nährstofftabelle (BLS, je 100 g) – liegt offline im App-Cache. */
export function loadMicroTable() {
  if (!tablePromise) {
    tablePromise = fetch(new URL('../data/bls-micro.json', import.meta.url))
      .then((r) => r.json())
      .then(microTable)
      .catch((err) => { tablePromise = null; throw err; });
  }
  return tablePromise;
}

/**
 * Lebensmittel aus dem Ernährungsplan („Haferflocken“) einmalig dem passenden
 * BLS-Eintrag zuordnen. Ohne Treffer: { none: true } – wird nicht ständig neu gesucht.
 */
export async function ensureAutoMatches() {
  const todo = (await repo.foods()).filter(canAutoMatch);
  if (!todo.length) return 0;
  const base = await loadBase();
  for (const f of todo) {
    const m = autoMatch(f, base);
    await repo.saveFood({ ...f, microRef: m ? { ...m, auto: true } : { none: true, auto: true } });
  }
  return todo.length;
}

/** Zuordnung von Hand setzen (b = BLS-Eintrag) oder entfernen (null = keine Daten). */
export async function setMicroRef(food, b) {
  return repo.saveFood({ ...food, microRef: b ? { code: b.code, name: b.name } : { none: true } });
}

/** Bericht für einen Tag (+ Schnitt der letzten 7 Tage) und was dafür gebraucht wurde. */
export async function buildMicroReport(day) {
  await ensureAutoMatches();
  const [table, foods, recipes, log] = await Promise.all([loadMicroTable(), repo.foods(), repo.recipes(), repo.foodLog()]);
  const ctx = { table, foods: new Map(foods.map((f) => [f.id, f])), recipes: new Map(recipes.map((r) => [r.id, r])) };
  return { report: microReport(log, ctx, { day }), foods, table, log };
}
