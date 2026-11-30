// Rezept-Einträge mit anpassbaren Zutaten: Ein Eintrag im Protokoll speichert die
// Zutaten als Momentaufnahme (Name, Gramm und Nährwerte je 100 g). So rechnet er
// immer gleich, auch wenn sich Rezept oder Lebensmittel später ändern.
// Rein, ohne DOM – auch in Node testbar.
//
// Zutat (Momentaufnahme): { foodId | null, name, grams, kcal100, protein100, carbs100, fat100 }

import { macrosFor } from './nutrition.js';

const r1 = (v) => Math.round(v * 10) / 10;

/** Gramm runden: ab 10 g ganze Gramm, darunter eine Nachkommastelle (z. B. 2,5 g Salz). */
export const roundGrams = (g) => (g >= 10 ? Math.round(g) : r1(g));

/** Lebensmittel -> Zutat mit Momentaufnahme der Werte je 100 g. */
export function ingredientFromFood(food, grams) {
  return {
    foodId: food.id ?? null, name: food.name, grams: roundGrams(Math.max(0, grams)),
    kcal100: food.kcal || 0, protein100: food.protein || 0, carbs100: food.carbs || 0, fat100: food.fat || 0,
  };
}

/** Nährwerte einer Zutat. */
export function ingredientMacros(ing) {
  return macrosFor({ kcal: ing.kcal100, protein: ing.protein100, carbs: ing.carbs100, fat: ing.fat100 }, ing.grams);
}

/**
 * Summe aller Zutaten – genau gerechnet und erst am Ende gerundet (sonst addieren
 * sich Rundungsfehler bei vielen kleinen Zutaten).
 */
export function sumIngredients(list) {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  for (const i of list) {
    const f = (i.grams || 0) / 100;
    t.kcal += i.kcal100 * f; t.protein += i.protein100 * f; t.carbs += i.carbs100 * f; t.fat += i.fat100 * f;
  }
  return { kcal: Math.round(t.kcal), protein: r1(t.protein), carbs: r1(t.carbs), fat: r1(t.fat) };
}

/** Gesamtgewicht des Rezepts für „in Gramm loggen“ (gekocht, sonst roh). */
export function recipeGrams(recipe) {
  if (recipe.cookedGrams > 0) return recipe.cookedGrams;
  return (recipe.items || []).reduce((s, i) => s + (i.grams || 0), 0);
}

/**
 * Faktor gegenüber dem ganzen Rezept: Portionen / Rezept-Portionen bzw.
 * Gramm / Gesamtgewicht.
 */
export function recipeFactor(recipe, amount, unit) {
  if (unit === 'portion') return amount / (recipe.portions > 0 ? recipe.portions : 1);
  const g = recipeGrams(recipe);
  return g > 0 ? amount / g : 0;
}

/**
 * Standard-Zutaten für eine Menge: Rezeptmenge × Faktor. Fehlende Lebensmittel
 * (gelöscht) werden übersprungen und in `missing` gezählt.
 */
export function ingredientsFromRecipe(recipe, foodsById, amount, unit) {
  const f = recipeFactor(recipe, amount, unit);
  const list = [];
  let missing = 0;
  for (const it of recipe.items || []) {
    const food = foodsById.get(it.foodId);
    if (!food) { missing++; continue; }
    list.push(ingredientFromFood(food, it.grams * f));
  }
  return { ingredients: list, missing };
}

/** Alle Mengen mit einem Faktor skalieren (z. B. andere Portionenzahl). */
export function scaleIngredients(list, factor) {
  return list.map((i) => ({ ...i, grams: roundGrams(i.grams * factor) }));
}

/** Menge einer Zutat ändern (Index), negative Werte werden 0. */
export function setIngredientGrams(list, index, grams) {
  return list.map((i, k) => (k === index ? { ...i, grams: roundGrams(Math.max(0, grams || 0)) } : i));
}

export const removeIngredient = (list, index) => list.filter((_, k) => k !== index);
export const addIngredient = (list, food, grams) => [...list, ingredientFromFood(food, grams)];

/** Weicht die Liste von der Standardliste ab (andere Zutaten oder Mengen)? */
export function ingredientsDiffer(a, b) {
  if (a.length !== b.length) return true;
  return a.some((x, k) => x.foodId !== b[k].foodId || x.name !== b[k].name || Math.abs(x.grams - b[k].grams) > 1e-9);
}

/**
 * Protokoll-Eintrag aus Zutaten: Name = Rezeptname, Nährwerte = Summe der Zutaten,
 * Zutaten als Momentaufnahme.
 */
export function entryFromIngredients({ recipe, amount, unit, ingredients, meal, day, at = Date.now(), id }) {
  return {
    id, day, at, meal, name: recipe.name, ref: { type: 'recipe', id: recipe.id }, amount, unit,
    ...sumIngredients(ingredients),
    ingredients: ingredients.map((i) => ({ ...i })),
  };
}

/**
 * Zutaten eines vorhandenen Eintrags: die gespeicherte Momentaufnahme, bei alten
 * Einträgen ohne Momentaufnahme aus dem (aktuellen) Rezept abgeleitet.
 * Rückgabe: { ingredients, derived: bool, missing } – oder null, wenn nichts ableitbar ist.
 */
export function ingredientsOfEntry(entry, recipe, foodsById) {
  if (Array.isArray(entry.ingredients)) return { ingredients: entry.ingredients.map((i) => ({ ...i })), derived: false, missing: 0 };
  if (!recipe) return null;
  return { ...ingredientsFromRecipe(recipe, foodsById, entry.amount, entry.unit), derived: true };
}

/**
 * „Rezept dauerhaft anpassen“: aus den angepassten Zutaten (für `amount`/`unit`)
 * werden die neuen Standardmengen des ganzen Rezepts. Zutaten ohne Lebensmittel
 * in der App (gelöscht) lassen sich nicht übernehmen und landen in `skipped`.
 * Gekochtes Gewicht: wird mit dem Rohgewicht mitskaliert, damit Gramm-Logs stimmen.
 */
export function recipeFromIngredients(recipe, ingredients, amount, unit) {
  const f = recipeFactor(recipe, amount, unit);
  if (!(f > 0)) return { recipe, skipped: [] };
  const skipped = [];
  const items = [];
  for (const i of ingredients) {
    if (!i.foodId) { skipped.push(i.name); continue; }
    if (!(i.grams > 0)) continue;
    items.push({ foodId: i.foodId, grams: roundGrams(i.grams / f) });
  }
  const next = { ...recipe, items };
  if (recipe.cookedGrams > 0) {
    const oldRaw = (recipe.items || []).reduce((s, i) => s + i.grams, 0);
    const newRaw = items.reduce((s, i) => s + i.grams, 0);
    if (oldRaw > 0) next.cookedGrams = Math.round(recipe.cookedGrams * (newRaw / oldRaw));
  }
  return { recipe: next, skipped };
}

/** Eintrag auf eine neue Menge (gleiche Einheit) umrechnen – Zutaten skalieren mit. */
export function rescaleIngredientEntry(entry, amount) {
  if (!(entry.amount > 0) || !Array.isArray(entry.ingredients)) return null;
  const ingredients = scaleIngredients(entry.ingredients, amount / entry.amount);
  return { ...entry, amount, ingredients, ...sumIngredients(ingredients) };
}

/** Kurztext: „175 g Hähnchenbrust · 120 g Penne“. */
export function ingredientsText(list, fmt = (g) => String(g).replace('.', ',')) {
  return list.map((i) => `${fmt(i.grams)} g ${i.name}`).join(' · ');
}

