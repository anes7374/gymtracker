// Tests: Rezept-Einträge mit anpassbaren Zutaten (Momentaufnahme -> Summe).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ingredientFromFood, sumIngredients, ingredientsFromRecipe, scaleIngredients, setIngredientGrams,
  removeIngredient, addIngredient, ingredientsDiffer, entryFromIngredients, ingredientsOfEntry,
  recipeFromIngredients, rescaleIngredientEntry, roundGrams, recipeFactor,
} from '../app/js/lib/recipe-entry.js';
import { makeEntry, recipeTotals } from '../app/js/lib/nutrition.js';

const hack = { id: 'hack', name: 'Rinderhack', kcal: 224, protein: 20.8, carbs: 0, fat: 15.6 };
const reis = { id: 'reis', name: 'Reis gekocht', kcal: 112, protein: 2.4, carbs: 24.3, fat: 0.3 };
const paprika = { id: 'pap', name: 'Paprika rot', kcal: 37, protein: 1.3, carbs: 6.4, fat: 0.5 };
const kaese = { id: 'kaese', name: 'Reibekäse', kcal: 380, protein: 28, carbs: 0, fat: 29 };
const foods = new Map([hack, reis, paprika, kaese].map((f) => [f.id, f]));
// Rezept für 2 Portionen
const rezept = { id: 'r1', name: 'Gefüllte Paprika mit Reis', portions: 2, items: [{ foodId: 'hack', grams: 300 }, { foodId: 'reis', grams: 400 }, { foodId: 'pap', grams: 360 }] };

test('Standardmenge = Rezeptmenge × gewählte Portionen', () => {
  const { ingredients, missing } = ingredientsFromRecipe(rezept, foods, 1, 'portion');
  assert.equal(missing, 0);
  assert.deepEqual(ingredients.map((i) => [i.name, i.grams]), [['Rinderhack', 150], ['Reis gekocht', 200], ['Paprika rot', 180]]);
  assert.deepEqual(ingredientsFromRecipe(rezept, foods, 1.5, 'portion').ingredients.map((i) => i.grams), [225, 300, 270]);
  // Summe passt zur bisherigen Rezept-Rechnung (pro Portion)
  assert.equal(sumIngredients(ingredients).kcal, recipeTotals(rezept, foods).perPortion.kcal);
  // in Gramm: 530 g von 1060 g Rohgewicht = halbes Rezept
  assert.equal(recipeFactor(rezept, 530, 'g'), 0.5);
  assert.deepEqual(ingredientsFromRecipe(rezept, foods, 530, 'g').ingredients.map((i) => i.grams), [150, 200, 180]);
});

test('Mengen ändern, entfernen, hinzufügen – Summe rechnet mit', () => {
  let list = ingredientsFromRecipe(rezept, foods, 1, 'portion').ingredients;
  const base = sumIngredients(list);
  list = setIngredientGrams(list, 1, 120);                 // weniger Reis
  assert.equal(list[1].grams, 120);
  assert.equal(sumIngredients(list).kcal, base.kcal - Math.round(80 * 1.12));
  list = setIngredientGrams(list, 0, 200);                 // mehr Hack
  list = removeIngredient(list, 2);                        // Paprika weg
  list = addIngredient(list, kaese, 30);                   // Käse dazu
  assert.deepEqual(list.map((i) => i.name), ['Rinderhack', 'Reis gekocht', 'Reibekäse']);
  const s = sumIngredients(list);
  assert.equal(s.kcal, Math.round(224 * 2 + 112 * 1.2 + 380 * 0.3)); // 448 + 134,4 + 114 = 696
  assert.equal(s.protein, Math.round((20.8 * 2 + 2.4 * 1.2 + 28 * 0.3) * 10) / 10);
  assert.equal(setIngredientGrams(list, 0, -5)[0].grams, 0);
  assert.ok(ingredientsDiffer(list, ingredientsFromRecipe(rezept, foods, 1, 'portion').ingredients));
  assert.ok(!ingredientsDiffer(ingredientsFromRecipe(rezept, foods, 1, 'portion').ingredients, ingredientsFromRecipe(rezept, foods, 1, 'portion').ingredients));
});

test('Rundung: Summe genau, Gramm sinnvoll gerundet', () => {
  assert.equal(roundGrams(2.46), 2.5);
  assert.equal(roundGrams(10.4), 10);
  // 20 Zutaten à 1,5 g mit 333 kcal/100 g: einzeln gerundet wären es 20 × 5 = 100, genau 99,9 -> 100
  const many = Array.from({ length: 20 }, (_, k) => ingredientFromFood({ id: 's' + k, name: 'Gewürz', kcal: 333, protein: 3.33, carbs: 0, fat: 0 }, 1.5));
  assert.equal(sumIngredients(many).kcal, 100);
  assert.equal(sumIngredients(many).protein, 1);
  assert.deepEqual(scaleIngredients([ingredientFromFood(hack, 150)], 1.5).map((i) => i.grams), [225]);
});

test('Eintrag: ein Eintrag mit Momentaufnahme – spätere Rezept-Änderungen wirken nicht', () => {
  let list = ingredientsFromRecipe(rezept, foods, 1, 'portion').ingredients;
  list = setIngredientGrams(list, 1, 100);
  const e = entryFromIngredients({ recipe: rezept, amount: 1, unit: 'portion', ingredients: list, meal: 'dinner', day: '2026-12-01', at: 1, id: 'e1' });
  assert.equal(e.name, 'Gefüllte Paprika mit Reis');
  assert.deepEqual(e.ref, { type: 'recipe', id: 'r1' });
  assert.equal(e.kcal, sumIngredients(list).kcal);
  assert.equal(e.ingredients.length, 3);
  // Lebensmittel ändern sich später – der Eintrag nicht
  const later = new Map(foods); later.set('reis', { ...reis, kcal: 999 });
  const again = ingredientsOfEntry(e, { ...rezept, items: [] }, later);
  assert.equal(again.derived, false);
  assert.equal(sumIngredients(again.ingredients).kcal, e.kcal);
  list[0].grams = 1; // Momentaufnahme ist eine Kopie
  assert.notEqual(e.ingredients[0].grams, 1);
});

test('alte Einträge ohne Momentaufnahme: aus dem Rezept ableiten', () => {
  const old = makeEntry({ item: rezept, type: 'recipe', totals: recipeTotals(rezept, foods), amount: 1.5, unit: 'portion', meal: 'lunch', day: 'd', id: 'o1' });
  assert.equal(old.ingredients, undefined);
  const r = ingredientsOfEntry(old, rezept, foods);
  assert.equal(r.derived, true);
  assert.deepEqual(r.ingredients.map((i) => i.grams), [225, 300, 270]);
  assert.ok(Math.abs(sumIngredients(r.ingredients).kcal - old.kcal) <= 1);
  assert.equal(ingredientsOfEntry(old, null, foods), null); // Rezept gelöscht
  // gelöschte Zutat wird gezählt
  assert.equal(ingredientsFromRecipe({ ...rezept, items: [...rezept.items, { foodId: 'weg', grams: 10 }] }, foods, 1, 'portion').missing, 1);
});

test('Rezept dauerhaft anpassen: neue Standardmengen fürs ganze Rezept', () => {
  let list = ingredientsFromRecipe(rezept, foods, 1, 'portion').ingredients; // 1 von 2 Portionen
  list = setIngredientGrams(list, 1, 150);
  list = removeIngredient(list, 2);
  list = addIngredient(list, kaese, 20);
  list = addIngredient(list, { id: null, name: 'Gelöscht', kcal: 10 }, 5);
  const { recipe, skipped } = recipeFromIngredients(rezept, list, 1, 'portion');
  assert.deepEqual(recipe.items, [{ foodId: 'hack', grams: 300 }, { foodId: 'reis', grams: 300 }, { foodId: 'kaese', grams: 40 }]);
  assert.deepEqual(skipped, ['Gelöscht']);
  assert.equal(recipe.portions, 2);
  // gekochtes Gewicht wird mitskaliert
  const cooked = recipeFromIngredients({ ...rezept, cookedGrams: 1000 }, setIngredientGrams(ingredientsFromRecipe(rezept, foods, 2, 'portion').ingredients, 1, 200), 2, 'portion');
  assert.equal(cooked.recipe.cookedGrams, Math.round(1000 * (860 / 1060)));
});

test('Menge eines Eintrags ändern skaliert die Zutaten mit', () => {
  const list = ingredientsFromRecipe(rezept, foods, 1, 'portion').ingredients;
  const e = entryFromIngredients({ recipe: rezept, amount: 1, unit: 'portion', ingredients: list, meal: 'dinner', day: 'd', id: 'e' });
  const e2 = rescaleIngredientEntry(e, 2);
  assert.deepEqual(e2.ingredients.map((i) => i.grams), [300, 400, 360]);
  assert.equal(e2.kcal, sumIngredients(e2.ingredients).kcal);
  assert.equal(rescaleIngredientEntry({ ...e, ingredients: undefined }, 2), null);
});
