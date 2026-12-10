// Backup als JSON: erzeugen, prüfen (validieren + bereinigen), zusammenführen.
// Rein, ohne DOM – auch in Node testbar.

import { parseNumber } from './format.js';

export const BACKUP_FORMAT = 'gymtracker-backup';
export const BACKUP_VERSION = 7; // 2: Ernährung (foods, recipes, foodlog), 3: Tagesnotizen, 4: gespeicherte Mahlzeiten, 5: Wochenplan, 6: Zutaten-Momentaufnahme je Eintrag, 7: Garmin-Tageswerte

/** Erzeugt das Backup-Objekt aus allen Daten. */
export function createBackup({ exercises = [], templates = [], workouts = [], settings = {}, measurements = [], foods = [], recipes = [], foodlog = [], daynotes = [], meals = [], wochenplan = null, garmin = [] }, now = Date.now()) {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date(now).toISOString(),
    data: { exercises, templates, workouts, settings, measurements, foods, recipes, foodlog, daynotes, meals, wochenplan, garmin },
  };
}

export function serializeBackup(backup) {
  return JSON.stringify(backup);
}

export function backupFileName(now = Date.now()) {
  const d = new Date(now);
  const pad = (x) => String(x).padStart(2, '0');
  return `gymtracker-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;
}

// --- Bereinigung einzelner Einträge -----------------------------------------

const str = (v, fallback = '') => (typeof v === 'string' ? v : fallback);
const id = (v) => (typeof v === 'string' && v.trim() ? v : null);
function num(v) {
  if (v == null || v === '') return null;
  return typeof v === 'number' ? (Number.isFinite(v) ? v : null) : parseNumber(v);
}
const SET_TYPES = new Set(['warmup', 'drop', 'failure']);

function cleanSet(s) {
  if (!s || typeof s !== 'object') return null;
  const out = { weight: num(s.weight), reps: num(s.reps) };
  if (SET_TYPES.has(s.type)) out.type = s.type;
  for (const k of ['distance', 'seconds', 'rpe', 'bw']) {
    const v = num(s[k]);
    if (v != null) out[k] = v;
  }
  return out;
}

const MEASURE_KEYS = ['bodyweight', 'bodyfat', 'waist', 'chest', 'arm', 'thigh'];
function cleanMeasurement(m) {
  if (!m || typeof m !== 'object' || !id(m.id) || num(m.date) == null) return null;
  const out = { id: m.id, date: num(m.date) };
  for (const k of MEASURE_KEYS) { const v = num(m[k]); if (v != null && v > 0) out[k] = v; }
  if (Object.keys(out).length <= 2) return null;
  if (m.source === 'health') out.source = 'health';
  return out;
}

const nonNeg = (v) => { const x = num(v); return x != null && x >= 0 ? x : null; };
const MACRO_KEYS = ['kcal', 'protein', 'carbs', 'fat'];

function cleanFood(f) {
  if (!f || typeof f !== 'object' || !id(f.id) || !str(f.name).trim()) return null;
  const out = { id: f.id, name: f.name.trim(), unit: f.unit === 'ml' ? 'ml' : 'g', source: str(f.source, 'custom') || 'custom' };
  for (const k of MACRO_KEYS) out[k] = nonNeg(f[k]) ?? 0;
  if (str(f.brand).trim()) out.brand = f.brand.trim();
  if (str(f.barcode).trim()) out.barcode = f.barcode.trim();
  if (f.portion && nonNeg(f.portion.grams) > 0) out.portion = { name: str(f.portion.name, 'Portion') || 'Portion', grams: nonNeg(f.portion.grams) };
  if (f.fav) out.fav = true;
  if (str(f.blsCode).trim()) out.blsCode = f.blsCode.trim();
  // Nährstoff-Zuordnung (BLS-Eintrag oder bewusst „keine Daten“)
  if (f.microRef && typeof f.microRef === 'object') {
    const r = f.microRef;
    if (str(r.code).trim()) out.microRef = { code: r.code.trim(), name: str(r.name), ...(r.auto ? { auto: true } : {}) };
    else if (r.none) out.microRef = { none: true, ...(r.auto ? { auto: true } : {}) };
  }
  for (const k of ['createdAt', 'updatedAt']) if (num(f[k]) != null) out[k] = num(f[k]);
  return out;
}

function cleanRecipe(r) {
  if (!r || typeof r !== 'object' || !id(r.id) || !str(r.name).trim()) return null;
  const out = {
    id: r.id, name: r.name.trim(),
    portions: nonNeg(r.portions) > 0 ? nonNeg(r.portions) : 1,
    items: (Array.isArray(r.items) ? r.items : [])
      .filter((x) => x && id(x.foodId) && nonNeg(x.grams) > 0)
      .map((x) => ({ foodId: x.foodId, grams: nonNeg(x.grams) })),
  };
  if (nonNeg(r.cookedGrams) > 0) out.cookedGrams = nonNeg(r.cookedGrams);
  if (r.fav) out.fav = true;
  for (const k of ['createdAt', 'updatedAt']) if (num(r[k]) != null) out[k] = num(r[k]);
  return out;
}

const MEAL_KEYS = new Set(['breakfast', 'lunch', 'dinner', 'snack']);
function cleanLogEntry(e) {
  if (!e || typeof e !== 'object' || !id(e.id) || !/^\d{4}-\d{2}-\d{2}$/.test(str(e.day))) return null;
  const out = {
    id: e.id, day: e.day, at: num(e.at) ?? Date.parse(e.day),
    meal: MEAL_KEYS.has(e.meal) ? e.meal : 'snack',
    name: str(e.name, 'Eintrag') || 'Eintrag',
    ref: e.ref && id(e.ref.id) && ['food', 'recipe', 'quick'].includes(e.ref.type) ? { type: e.ref.type, id: e.ref.id } : { type: 'food', id: 'unbekannt' },
    amount: nonNeg(e.amount) ?? 0,
    unit: e.unit === 'portion' ? 'portion' : 'g',
  };
  for (const k of MACRO_KEYS) out[k] = nonNeg(e[k]) ?? 0;
  // Zutaten-Momentaufnahme (Rezept-Einträge, ab Backup-Version 6; ältere haben keine)
  if (Array.isArray(e.ingredients)) {
    out.ingredients = e.ingredients
      .filter((i) => i && str(i.name).trim() && nonNeg(i.grams) != null)
      .map((i) => ({
        foodId: id(i.foodId), name: i.name.trim().slice(0, 120), grams: nonNeg(i.grams),
        kcal100: nonNeg(i.kcal100) ?? 0, protein100: nonNeg(i.protein100) ?? 0, carbs100: nonNeg(i.carbs100) ?? 0, fat100: nonNeg(i.fat100) ?? 0,
      }));
  }
  return out;
}

function cleanMeal(m) {
  if (!m || typeof m !== 'object' || !id(m.id) || !str(m.name).trim()) return null;
  // Einträge wie im Tagebuch, nur ohne Tag
  const entries = (Array.isArray(m.entries) ? m.entries : [])
    .map((e, i) => cleanLogEntry({ ...e, id: 'x' + i, day: '2000-01-01' }))
    .filter(Boolean)
    .map(({ id: _i, day: _d, at: _a, meal: _m, ...rest }) => rest);
  if (!entries.length) return null;
  const out = { id: m.id, name: m.name.trim(), entries };
  for (const k of ['createdAt', 'updatedAt']) if (num(m[k]) != null) out[k] = num(m[k]);
  return out;
}

const PLAN_DAYS = ['mo', 'di', 'mi', 'do', 'fr', 'sa', 'so'];
function cleanWochenplan(p) {
  if (!p || typeof p !== 'object' || !p.days || typeof p.days !== 'object') return null;
  const days = {};
  for (const d of PLAN_DAYS) {
    days[d] = (Array.isArray(p.days[d]) ? p.days[d] : [])
      .filter((e) => e && MEAL_KEYS.has(e.meal) && (e.type === 'food' || e.type === 'recipe') && id(e.id) && nonNeg(e.amount) != null)
      .map((e) => ({
        meal: e.meal, time: /^\d{2}:\d{2}$/.test(str(e.time)) ? e.time : null, type: e.type, id: e.id,
        name: str(e.name, 'Eintrag') || 'Eintrag', amount: nonNeg(e.amount), unit: e.unit === 'portion' ? 'portion' : 'g',
      }));
  }
  return { version: 1, importedAt: num(p.importedAt) ?? 0, days };
}

// Garmin-Tageswerte: nur bekannte Felder, nur Zahlen bzw. kurze Texte
const GARMIN_GROUPS = {
  sleep: ['minutes', 'deep', 'light', 'rem', 'awake', 'score', 'hrv', 'respiration'],
  hrv: ['lastNight', 'weekly'],
  intensity: ['moderate', 'vigorous'],
  bodyBattery: ['high', 'low', 'wake'],
};
function cleanGarminDay(g) {
  if (!g || typeof g !== 'object' || !/^\d{4}-\d{2}-\d{2}$/.test(str(g.day))) return null;
  const out = { day: g.day };
  for (const k of ['restingHr', 'steps', 'stepGoal', 'activeKcal', 'stress', 'updatedAt']) { const v = nonNeg(g[k]); if (v != null) out[k] = v; }
  for (const [grp, keys] of Object.entries(GARMIN_GROUPS)) {
    if (!g[grp] || typeof g[grp] !== 'object') continue;
    const o = {};
    for (const k of keys) { const v = nonNeg(g[grp][k]); if (v != null) o[k] = v; }
    if (grp === 'sleep') {
      for (const k of ['start', 'end']) if (/^\d{2}:\d{2}$/.test(str(g.sleep[k]))) o[k] = g.sleep[k];
      if (/^[A-Z_]{2,20}$/.test(str(g.sleep.quality))) o.quality = g.sleep.quality;
    }
    if (grp === 'hrv' && /^[A-Z_]{2,20}$/.test(str(g.hrv.status))) o.status = g.hrv.status;
    if (Object.keys(o).length) out[grp] = o;
  }
  const napMin = nonNeg(g.naps?.minutes);
  if (napMin > 0) {
    const clock = (v) => (/^\d{2}:\d{2}$/.test(str(v)) ? v : null);
    const list = (Array.isArray(g.naps.list) ? g.naps.list : []).slice(0, 6)
      .map((n) => ({ minutes: nonNeg(n?.minutes), start: clock(n?.start), end: clock(n?.end) }))
      .filter((n) => n.minutes > 0)
      .map((n) => Object.fromEntries(Object.entries(n).filter(([, v]) => v != null)));
    out.naps = { minutes: napMin, list };
  }
  return Object.keys(out).length > 1 ? out : null;
}

function cleanDayNote(n) {
  if (!n || typeof n !== 'object' || !/^\d{4}-\d{2}-\d{2}$/.test(str(n.day)) || !str(n.text).trim()) return null;
  return { day: n.day, text: n.text.trim().slice(0, 2000), updatedAt: num(n.updatedAt) ?? 0 };
}

function cleanExercise(e) {
  if (!e || typeof e !== 'object' || !id(e.id) || !str(e.name).trim()) return null;
  const out = {
    id: e.id,
    name: e.name.trim(),
    category: str(e.category, 'Sonstige') || 'Sonstige',
    bodyweight: !!e.bodyweight,
    custom: e.custom !== false,
  };
  if (e.assisted) out.assisted = true;
  if (num(e.createdAt) != null) out.createdAt = num(e.createdAt);
  return out;
}

function cleanTemplate(t) {
  if (!t || typeof t !== 'object' || !id(t.id)) return null;
  const out = {
    id: t.id,
    name: str(t.name, 'Vorlage') || 'Vorlage',
    order: num(t.order) ?? 0,
    exercises: (Array.isArray(t.exercises) ? t.exercises : [])
      .filter((x) => x && id(x.exerciseId))
      .map((x) => ({
        exerciseId: x.exerciseId,
        sets: Math.min(20, Math.max(1, Math.round(num(x.sets) ?? 3))),
        ...(id(x.group) ? { group: x.group } : {}),
      })),
  };
  for (const k of ['createdAt', 'updatedAt']) if (num(t[k]) != null) out[k] = num(t[k]);
  return out;
}

function cleanWorkout(w) {
  if (!w || typeof w !== 'object' || !id(w.id)) return null;
  const startedAt = num(w.startedAt);
  if (startedAt == null) return null;
  const out = {
    id: w.id,
    name: str(w.name, 'Training') || 'Training',
    templateId: id(w.templateId),
    startedAt,
    endedAt: num(w.endedAt),
    notes: str(w.notes),
    exercises: (Array.isArray(w.exercises) ? w.exercises : [])
      .filter((x) => x && id(x.exerciseId))
      .map((x) => ({
        exerciseId: x.exerciseId,
        notes: str(x.notes),
        sets: (Array.isArray(x.sets) ? x.sets : []).map(cleanSet).filter(Boolean),
        ...(id(x.group) ? { group: x.group } : {}),
      })),
  };
  if (typeof w.source === 'string') out.source = w.source;
  return out;
}

function cleanList(list, fn) {
  const items = Array.isArray(list) ? list : [];
  const ok = [];
  let invalid = 0;
  for (const x of items) {
    const c = fn(x);
    if (c) ok.push(c); else invalid++;
  }
  return { ok, invalid };
}

/**
 * Liest und prüft eine Backup-Datei. Wirft einen Error mit deutscher Meldung,
 * wenn die Datei kein gültiges Backup ist. Ungültige Einzeleinträge werden
 * übersprungen und in `invalid` gezählt.
 */
export function parseBackup(text) {
  let obj;
  try {
    obj = JSON.parse(String(text).replace(/^﻿/, ''));
  } catch {
    throw new Error('Die Datei ist kein gültiges JSON.');
  }
  if (!obj || typeof obj !== 'object' || obj.format !== BACKUP_FORMAT || !obj.data) {
    throw new Error('Die Datei ist kein GymTracker-Backup.');
  }
  if (typeof obj.version !== 'number' || obj.version > BACKUP_VERSION) {
    throw new Error('Dieses Backup stammt von einer neueren App-Version. Bitte die App aktualisieren.');
  }
  const ex = cleanList(obj.data.exercises, cleanExercise);
  const ms = cleanList(obj.data.measurements, cleanMeasurement);
  const tp = cleanList(obj.data.templates, cleanTemplate);
  const wo = cleanList(obj.data.workouts, cleanWorkout);
  const fd = cleanList(obj.data.foods, cleanFood);
  const rc = cleanList(obj.data.recipes, cleanRecipe);
  const fl = cleanList(obj.data.foodlog, cleanLogEntry);
  const dn = cleanList(obj.data.daynotes, cleanDayNote);
  const mm = cleanList(obj.data.meals, cleanMeal);
  const wp = obj.data.wochenplan == null ? null : cleanWochenplan(obj.data.wochenplan);
  const gm = cleanList(obj.data.garmin, cleanGarminDay);
  const settings = obj.data.settings && typeof obj.data.settings === 'object' && !Array.isArray(obj.data.settings)
    ? { ...obj.data.settings } : {};
  return {
    exportedAt: Date.parse(obj.exportedAt) || null,
    exercises: ex.ok,
    templates: tp.ok,
    workouts: wo.ok,
    settings,
    measurements: ms.ok,
    foods: fd.ok,
    recipes: rc.ok,
    foodlog: fl.ok,
    daynotes: dn.ok,
    meals: mm.ok,
    wochenplan: wp,
    garmin: gm.ok,
    invalid: ex.invalid + tp.invalid + wo.invalid + ms.invalid + fd.invalid + rc.invalid + fl.invalid + dn.invalid + mm.invalid + gm.invalid,
  };
}

function mergeById(current, incoming) {
  const map = new Map(current.map((x) => [x.id, x]));
  for (const x of incoming) map.set(x.id, x);
  return [...map.values()];
}

/**
 * Berechnet den neuen Datenbestand nach dem Import.
 * mode "merge": vorhandene Daten bleiben, Einträge mit gleicher ID werden überschrieben.
 * mode "replace": nur noch die Daten aus dem Backup.
 * Eingebaute Übungen (builtinIds) werden nie aus dem Backup übernommen – sie kommen aus der App.
 */
export function planBackupImport(current, incoming, mode, builtinIds = new Set()) {
  const customOnly = (list) => list.filter((e) => !builtinIds.has(e.id));
  if (mode === 'replace') {
    return {
      exercises: customOnly(incoming.exercises),
      templates: incoming.templates,
      workouts: incoming.workouts,
      measurements: incoming.measurements || [],
      foods: incoming.foods || [],
      recipes: incoming.recipes || [],
      foodlog: incoming.foodlog || [],
      daynotes: incoming.daynotes || [],
      meals: incoming.meals || [],
      wochenplan: incoming.wochenplan ?? null,
      garmin: incoming.garmin || [],
      settings: { ...current.settings, ...incoming.settings },
    };
  }
  return {
    exercises: mergeById(customOnly(current.exercises), customOnly(incoming.exercises)),
    templates: mergeById(current.templates, incoming.templates),
    workouts: mergeById(current.workouts, incoming.workouts),
    measurements: mergeById(current.measurements || [], incoming.measurements || []),
    foods: mergeById(current.foods || [], incoming.foods || []),
    recipes: mergeById(current.recipes || [], incoming.recipes || []),
    foodlog: mergeById(current.foodlog || [], incoming.foodlog || []),
    // Notizen haben den Tag als Schlüssel
    meals: mergeById(current.meals || [], incoming.meals || []),
    // Wochenplan: der zuletzt importierte gewinnt
    wochenplan: (incoming.wochenplan?.importedAt ?? -1) > (current.wochenplan?.importedAt ?? -1) ? incoming.wochenplan : current.wochenplan ?? null,
    daynotes: [...new Map([...(current.daynotes || []), ...(incoming.daynotes || [])].map((n) => [n.day, n])).values()],
    // Garmin: je Tag der neuere Stand
    garmin: [...[...(current.garmin || []), ...(incoming.garmin || [])].reduce((map, g) => {
      const cur = map.get(g.day);
      if (!cur || (g.updatedAt || 0) >= (cur.updatedAt || 0)) map.set(g.day, g);
      return map;
    }, new Map()).values()],
    settings: current.settings,
  };
}
