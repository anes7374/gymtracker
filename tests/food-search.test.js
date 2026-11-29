// Tests: Lebensmittel-Suche mit echten BLS-Daten (app/data/bls.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { norm, scoreName, indexName, buildIndex, searchAll, portionHint, foodFromBase } from '../app/js/lib/food-search.js';

const bls = JSON.parse(readFileSync(new URL('../app/data/bls.json', import.meta.url), 'utf8'));
const base = buildIndex(bls.items);
const top = (q, n = 5) => searchAll(q, { base }).base.slice(0, n).map((b) => b.name);

test('norm: Umlaute und Schreibweisen', () => {
  assert.equal(norm('Hähnchen'), norm('Haehnchen'));
  assert.equal(norm('Weißkraut'), 'weisskraut');
  assert.equal(norm('Joghurt, 3,5 %'), 'joghurt 3 5');
});

test('BLS-Datei: Quelle, Format, Umfang', () => {
  assert.match(bls.source, /Max Rubner-Institut/);
  assert.match(bls.source, /CC BY 4\.0/);
  assert.ok(bls.items.length > 7000);
  const chicken = bls.items.find((i) => i[1] === 'Hähnchen Brustfilet, roh');
  assert.deepEqual(chicken.slice(2, 6), [109, 23.2, 0, 1.8]);
});

test('Suche findet Grundnahrungsmittel – auch mit Synonymen', () => {
  assert.ok(top('hähnchen').every((n) => /hähnchen/i.test(n)), top('hähnchen').join(' | '));
  assert.ok(top('hähnchenbrust').some((n) => /Hähnchen Brust/.test(n)), top('hähnchenbrust').join(' | '));
  assert.ok(top('hendl').some((n) => /Hähnchen/.test(n)), 'österreichisch: Hendl');
  assert.ok(top('haferflocken').some((n) => /Hafer Flocken/.test(n)), top('haferflocken').join(' | '));
  assert.ok(top('topfen').some((n) => /quark/i.test(n)), top('topfen').join(' | '));
  assert.ok(top('paradeiser').some((n) => /Tomate/.test(n)), top('paradeiser').join(' | '));
  assert.ok(top('reis gekocht').some((n) => /Reis/.test(n) && /gekocht|gegart/.test(n)), top('reis gekocht').join(' | '));
  // „ei“ nur als eigenes Wort – nicht in „Brei“ oder „Weizen“
  assert.ok(!top('ei', 20).some((n) => /^(Brei|Weizen)/.test(n)), top('ei', 20).join(' | '));
});

test('eigene Lebensmittel zuerst, häufig gegessene oben', () => {
  const own = [
    { item: { id: 'a', name: 'Hähnchen Döner' }, type: 'food', name: 'Hähnchen Döner', used: 0 },
    { item: { id: 'b', name: 'Hähnchenbrust Spar' }, type: 'food', name: 'Hähnchenbrust Spar', used: 5 },
  ];
  const r = searchAll('hähnchen', { own, base, ownIds: new Set(['bls-V416100']) });
  assert.deepEqual(r.own.map((o) => o.item.id), ['b', 'a']);
  assert.ok(!r.base.some((b) => b.code === 'V416100')); // schon gespeichert -> nicht doppelt
  assert.equal(scoreName(indexName('Banane'), 'xyz'), 0);
});

test('typische Portionen', () => {
  assert.deepEqual(portionHint('Hühnerei Vollei, roh'), { name: '1 Ei (M)', grams: 60 });
  assert.deepEqual(portionHint('Banane, roh'), { name: '1 Banane', grams: 120 });
  assert.equal(portionHint('Eiernudeln, gekocht'), null);
  const f = foodFromBase(base.find((b) => b.code === 'V416100'));
  assert.equal(f.id, 'bls-V416100');
  assert.deepEqual(f.portion, { name: '1 Brustfilet', grams: 200 });
});
