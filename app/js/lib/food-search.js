// Lebensmittel-Suche: eigene Lebensmittel/Rezepte + Grundnahrungsmittel (BLS) in
// einem Feld. Synonyme (auch österreichisch), Umlaute egal, Treffer bewertet.
// Rein, ohne DOM – auch in Node testbar.

/** Kleinbuchstaben, ohne Akzente; ä/ae, ö/oe, ü/ue, ß/ss gelten als gleich. */
export function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Gruppen gleichbedeutender Begriffe (DE / AT / CH / EN). Die erste Form ist die,
// unter der die Grunddaten (BLS) meist stehen.
const SYNONYM_GROUPS = [
  ['hähnchen', 'hühnchen', 'huhn', 'hendl', 'henderl', 'poulet', 'chicken', 'broiler'],
  ['pute', 'puten', 'truthahn', 'turkey'],
  ['hackfleisch', 'faschiertes', 'faschierte', 'gehacktes', 'hack', 'mince'],
  ['rind', 'rindfleisch', 'beef', 'rinder'],
  ['schwein', 'schweinefleisch', 'pork'],
  ['kartoffel', 'kartoffeln', 'erdapfel', 'erdäpfel', 'grumbeere', 'potato'],
  ['tomate', 'tomaten', 'paradeiser', 'tomato'],
  ['quark', 'topfen', 'speisequark'],
  ['magerquark', 'magertopfen', 'speisequark magerstufe'],
  ['hüttenkäse', 'körniger frischkäse', 'cottage cheese'],
  ['brot', 'mischbrot', 'roggenmischbrot', 'weizenmischbrot', 'vollkornbrot', 'roggenvollkornbrot', 'schwarzbrot', 'bread'],
  ['sahne', 'obers', 'schlagobers', 'rahm', 'schlagsahne', 'cream'],
  ['aprikose', 'marille', 'marillen'],
  ['blumenkohl', 'karfiol'],
  ['grüne bohnen', 'fisolen', 'brechbohnen'],
  ['brötchen', 'semmel', 'semmeln', 'weckerl', 'weckle', 'schrippe', 'bun'],
  ['meerrettich', 'kren'],
  ['mais', 'kukuruz', 'corn'],
  ['aubergine', 'melanzani'],
  ['pfifferling', 'eierschwammerl'],
  ['champignon', 'pilz', 'pilze', 'schwammerl'],
  ['johannisbeere', 'ribisel'],
  ['hefe', 'germ'],
  ['karotte', 'karotten', 'möhre', 'möhren', 'mohrrübe', 'gelbe rübe', 'carrot'],
  ['rote bete', 'rote rübe', 'rande', 'randen'],
  ['porree', 'lauch'],
  ['weißkohl', 'weißkraut', 'kraut'],
  ['rotkohl', 'rotkraut', 'blaukraut'],
  ['gurke', 'gurkerl', 'cucumber'],
  ['joghurt', 'jogurt', 'yoghurt', 'yogurt'],
  ['haferflocken', 'hafer flocken', 'oats'],
  ['reis', 'rice'],
  ['nudeln', 'teigwaren', 'pasta'],
  ['ei', 'eier', 'hühnerei', 'egg'],
  ['erdnussbutter', 'erdnussmus', 'peanut butter'],
  ['haferdrink', 'hafermilch'],
  ['pommes frites', 'pommes', 'fritten'],
  ['frikadelle', 'fleischlaberl', 'laberl', 'bulette'],
  ['eierkuchen', 'pfannkuchen', 'palatschinke', 'palatschinken'],
  ['zwetschge', 'zwetschke', 'pflaume'],
  ['preiselbeere', 'preiselbeeren', 'cranberry'],
  ['banane', 'bananen', 'banana'],
  ['apfel', 'äpfel', 'apple'],
];
const SYN = new Map();
for (const group of SYNONYM_GROUPS) {
  const n = group.map(norm);
  for (const w of n) SYN.set(w, n);
}

/** Alle Schreibweisen eines Suchworts (inkl. Synonyme). */
export function variants(token) {
  return SYN.get(token) || [token];
}

/** Bereitet einen Namen für die Suche vor (einmal pro Lebensmittel). */
export function indexName(name) {
  const n = norm(name);
  return { n, words: n.split(' '), compact: n.replace(/ /g, '') };
}

/**
 * Passt ein Suchwort zu einem Namen? Kurze Wörter (< 3 Zeichen, z. B. „ei“)
 * nur am Wortanfang, sonst irgendwo – auch über Wortgrenzen („haferflocken“
 * findet „Hafer Flocken“). Rückgabe: Punkte (0 = kein Treffer).
 */
function tokenScore(idx, token) {
  let best = 0;
  for (const v of variants(token)) {
    const vc = v.replace(/ /g, '');
    const own = v === token ? 0.5 : 0; // die getippte Form zählt etwas mehr als ein Synonym
    if (idx.words.includes(v)) best = Math.max(best, 3.5 + own);
    else if (idx.words.some((w) => w.startsWith(vc)) || idx.compact.startsWith(vc)) best = Math.max(best, 2.5 + own);
    else if (vc.length >= 3 && idx.compact.includes(vc)) best = Math.max(best, 1 + own);
  }
  return best;
}

// Selten gemeint, wenn man nur „Hähnchen“ oder „Rind“ sucht
const RARELY_MEANT = new Set(['herz', 'leber', 'magen', 'niere', 'nieren', 'zunge', 'innereien', 'hirn', 'lunge', 'bries', 'kutteln']);

/**
 * Bewertet einen Namen für eine Suche. 0 = passt nicht. Höher = besser.
 * Bonus, wenn der Name mit dem Suchwort beginnt; kurze Namen leicht bevorzugt.
 */
export function scoreName(idx, query) {
  const tokens = norm(query).split(' ').filter(Boolean);
  if (!tokens.length) return 0;
  // „grüne bohnen“ als Ganzes zuerst prüfen (mehrteilige Synonyme)
  const whole = tokens.join(' ');
  if (tokens.length > 1 && SYN.has(whole)) {
    const s = tokenScore(idx, whole);
    if (s) return s + 4 - idx.n.length / 60;
  }
  let score = 0;
  for (const t of tokens) {
    const s = tokenScore(idx, t);
    if (!s) return 0;
    score += s;
  }
  const first = variants(tokens[0]);
  // „Milch …“ vor „Milchreis …“; auch mehrteilig („Hafer Flocken“)
  if (first.includes(idx.words[0]) || first.some((v) => v.includes(' ') && (idx.n + ' ').startsWith(v + ' '))) score += 3;
  else if (first.some((v) => idx.compact.startsWith(v.replace(/ /g, '')))) score += 1.5;
  // Grundform („roh“) leicht bevorzugen, wenn nicht nach einer Zubereitung gesucht wird
  // Name ist genau das Gesuchte („Olivenöl“, „Hafer Flocken“)
  if (variants(whole).some((v) => v.replace(/ /g, '') === idx.compact)) score += 2;
  if (idx.words.includes('roh') && !tokens.some((t) => /gebraten|gekocht|gegrillt|gedunstet|paniert/.test(t))) score += 0.8;
  if (idx.words.some((w) => RARELY_MEANT.has(w)) && !tokens.some((t) => RARELY_MEANT.has(t))) score -= 3;
  return score - idx.n.length / 30;
}

/**
 * BLS-Liste ([code, name, kcal, protein, carbs, fat, fiber, sugar]) -> Suchindex.
 */
export function buildIndex(items) {
  return items.map(([code, name, kcal, protein, carbs, fat, fiber, sugar]) => ({
    code, name, kcal, protein, carbs, fat, fiber, sugar, idx: indexName(name),
  }));
}

/**
 * Sucht in eigenen Lebensmitteln/Rezepten und den Grunddaten.
 * own: [{ item, type: 'food'|'recipe', name, used: Anzahl Verwendungen }]
 * Rückgabe: { own: [...], base: [...] } jeweils bewertet und sortiert.
 */
export function searchAll(query, { own = [], base = [], limitOwn = 20, limitBase = 40, ownIds = new Set() } = {}) {
  const ranked = (list, getIdx, bonus = () => 0) => list
    .map((x) => ({ x, s: scoreName(getIdx(x), query) }))
    .filter((r) => r.s > 0)
    .map((r) => ({ ...r, s: r.s + bonus(r.x) }))
    .sort((a, b) => b.s - a.s)
    .map((r) => r.x);
  const ownHits = ranked(own, (o) => (o.idx ||= indexName(o.name + ' ' + (o.item.brand || ''))), (o) => Math.min(6, (o.used || 0) * 1.5)).slice(0, limitOwn);
  // Grunddaten, die schon als eigenes Lebensmittel gespeichert sind, nicht doppelt zeigen
  // BLS-Code: Y = fertige Gerichte, X = Suppen/Saucen, D = Kuchen/Kekse – seltener gemeint als Zutaten
  const dish = (b) => ({ Y: -2.5, X: -2.5, D: -1.5 }[b.code[0]] || 0);
  const baseHits = ranked(base.filter((b) => !ownIds.has('bls-' + b.code)), (b) => b.idx, dish).slice(0, limitBase);
  return { own: ownHits, base: baseHits };
}

// --- Typische Portionen ------------------------------------------------------------

const PORTIONS = [
  [/\b(huhnerei|ei)\b(?!.*(pulver|nudel|likor|salat))/, { name: '1 Ei (M)', grams: 60 }],
  [/^banane/, { name: '1 Banane', grams: 120 }],
  [/^apfel\b/, { name: '1 Apfel', grams: 150 }],
  [/^(orange|apfelsine)/, { name: '1 Orange', grams: 160 }],
  [/^kiwi/, { name: '1 Kiwi', grams: 75 }],
  [/^birne/, { name: '1 Birne', grams: 150 }],
  [/brotchen|semmel|weckerl/, { name: '1 Semmel', grams: 60 }],
  [/toast/, { name: '1 Scheibe', grams: 25 }],
  [/\bbrot\b|vollkornbrot|mischbrot|roggenbrot/, { name: '1 Scheibe', grams: 50 }],
  [/\b(ol|olivenol|rapsol|sonnenblumenol)\b/, { name: '1 EL', grams: 10 }],
  [/^butter\b/, { name: '1 Portion', grams: 10 }],
  [/^honig/, { name: '1 EL', grams: 20 }],
  [/^(kuhmilch|milch)\b/, { name: '1 Glas', grams: 200 }],
  [/joghurt|skyr/, { name: '1 Becher', grams: 150 }],
  [/hafer flocken|haferflocken/, { name: '1 Portion', grams: 50 }],
  [/hahnchen brust|hahnchenbrust|puten brust|putenbrust/, { name: '1 Brustfilet', grams: 200 }],
  [/^kartoffel/, { name: '1 Kartoffel', grams: 80 }],
  [/^tomate/, { name: '1 Tomate', grams: 80 }],
  [/^(erdnussbutter|erdnussmus|nussmus)/, { name: '1 EL', grams: 15 }],
];

/** Typische Portion für einen Lebensmittelnamen oder null. */
export function portionHint(name) {
  const n = norm(name);
  for (const [re, p] of PORTIONS) if (re.test(n)) return { ...p };
  return null;
}

/** Grunddaten-Eintrag -> Lebensmittel zum Speichern (feste ID, damit nichts doppelt entsteht). */
export function foodFromBase(b) {
  const food = {
    id: 'bls-' + b.code, name: b.name, kcal: b.kcal, protein: b.protein, carbs: b.carbs, fat: b.fat,
    unit: 'g', source: 'bls', blsCode: b.code,
  };
  const p = portionHint(b.name);
  if (p) food.portion = p;
  return food;
}
