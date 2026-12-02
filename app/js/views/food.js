// Ernährung – Tagesansicht: Bilanz gegen das Ziel, Mahlzeiten, Bulk-Empfehlung,
// Tagesbericht zum Kopieren.

import { h, toast } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { actionSheet, openSheet, promptDialog } from '../ui/sheets.js';
import { navigate, refresh } from '../router.js';
import * as repo from '../repo.js';
import { bulkCard } from '../ui/bulk-card.js';
import { amountSheet, amountText, totalsFor } from '../ui/food-ui.js';
import { MEALS, daySummary, rescaleEntry, makeEntry, dailyTotals, averageLogged } from '../lib/nutrition.js';
import { bulkAdvice, dailyWeights, rollingAverage } from '../lib/bulk.js';
import { dailyReportText } from '../lib/daily-report.js';
import { recoveryFor } from '../lib/recovery.js';
import { ingredientsOfEntry, ingredientMacros, rescaleIngredientEntry } from '../lib/recipe-entry.js';
import { recipeEntrySheet, saveRecipeEntry } from '../ui/recipe-sheet.js';
import { planCard, importPlanFlow, undoPlanFlow } from '../ui/plan-ui.js';
import { coachCard, askCoachFlow } from '../ui/coach-card.js';
import { microsLine } from './micros.js';
import { buildCoachPayload } from '../coach.js';
import { dayKey, startOfWeek, addDays } from '../lib/stats.js';
import { fmtNum, fmtDate, parseNumber } from '../lib/format.js';

export const todayKey = () => dayKey(Date.now());
/** So weit im Voraus kann man eintragen (z. B. Essen vorplanen). */
export const PLAN_AHEAD_DAYS = 7;
const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };

export async function foodDayView(day = todayKey()) {
  const isToday = day === todayKey();
  const ts = fromKey(day);
  const settings = await repo.settings();
  const goals = settings.nutritionGoals;
  const entries = await repo.logForDay(day);
  const s = daySummary(entries, goals);
  const body = h('div', { class: 'page food-day' });

  // Tag wechseln
  const go = (k) => navigate(k === todayKey() ? '/food' : '/food/day/' + k, { replace: true });
  const lastDay = dayKey(addDays(fromKey(todayKey()), PLAN_AHEAD_DAYS));
  const tomorrow = dayKey(addDays(fromKey(todayKey()), 1));
  const title = isToday ? 'Heute' : day === tomorrow ? 'Morgen' : fmtDate(ts);
  body.append(h('div', { class: 'cal-head day-head' },
    h('button', { class: 'icon-btn', 'aria-label': 'Vorheriger Tag', onclick: () => go(dayKey(addDays(ts, -1))) }, icon('back')),
    h('button', { class: 'cal-title', onclick: () => go(todayKey()) }, title),
    h('button', { class: 'icon-btn', 'aria-label': 'Nächster Tag', disabled: day >= lastDay, onclick: () => go(dayKey(addDays(ts, 1))) }, icon('chevron'))));

  body.append(summaryCard(s));

  // Nährstoffe (Ø 7 Tage) – eine Zeile, lädt im Hintergrund nach, blockiert die Seite nicht
  if (day <= todayKey()) {
    const slot = h('div', { class: 'micro-slot' });
    body.append(slot);
    microsLine(day, () => navigate(isToday ? '/food/micros' : '/food/micros/' + day))
      .then((el) => { if (el) slot.replaceWith(el); else slot.remove(); })
      .catch(() => slot.remove());
  }

  // Gewicht & Bulk (nur heute) – mit „Ziel übernehmen“
  if (isToday) {
    const ms = await repo.measurements();
    const card = bulkCard(ms, settings.bulkRule, { compact: true });
    if (card) {
      body.append(card);
      const a = bulkAdvice(ms, settings.bulkRule);
      const applied = await repo.getMeta('bulkAppliedWeek', null);
      if (a.kcal && applied !== a.week.start) {
        const next = goals.kcal + a.kcal;
        body.append(h('button', {
          class: 'btn secondary block',
          onclick: async () => {
            await repo.setSetting('nutritionGoals', { ...goals, kcal: next });
            await repo.setMeta('bulkAppliedWeek', a.week.start);
            toast(`Kalorienziel: ${fmtNum(next, 0)} kcal`);
            refresh();
          },
        }, icon('check', { size: 20 }), `Kalorienziel auf ${fmtNum(next, 0)} kcal setzen`));
      } else if (a.kcal && applied === a.week.start) {
        body.append(h('p', { class: 'muted small center' }, '✓ Kalorienziel für diese Woche schon angepasst.'));
      }
    }
  }

  const plan = await planCard(day, ts, () => refresh());
  if (plan) body.append(plan);

  // KI-Coach (Antwort vom Pi)
  const coach = await coachCard(day, isToday);
  if (coach) body.append(coach);

  body.append(noteCard(day, await repo.dayNote(day)));

  // Rezepte und Lebensmittel für aufklappbare Rezept-Einträge
  const [recipesNow, foodsNow] = await Promise.all([repo.recipes(), repo.foods()]);
  const lookup = { recipes: new Map(recipesNow.map((r) => [r.id, r])), foods: new Map(foodsNow.map((f) => [f.id, f])) };

  // Mahlzeiten
  for (const m of MEALS) {
    const list = entries.filter((e) => e.meal === m.key);
    const kcal = s.byMeal[m.key].kcal;
    body.append(h('section', { class: 'card meal-card' },
      h('div', { class: 'meal-head' },
        h('h2', null, m.label),
        h('span', { class: 'muted small' }, list.length ? `${fmtNum(kcal, 0)} kcal · P ${fmtNum(s.byMeal[m.key].protein, 0)} g` : ''),
        list.length ? h('button', { class: 'icon-btn', 'aria-label': `${m.label}: Optionen`, onclick: () => mealMenu(m, list) }, icon('more', { size: 20 })) : null,
        h('button', { class: 'icon-btn add-btn', 'aria-label': `${m.label}: hinzufügen`, onclick: () => navigate(`/food/add/${day}/${m.key}`) }, icon('plus'))),
      list.length
        ? h('div', { class: 'meal-list' }, list.map((e) => entryRow(e, lookup)))
        : h('button', { class: 'meal-empty', onclick: () => navigate(`/food/add/${day}/${m.key}`) }, '+ hinzufügen')));
  }

  const actions = [
    h('button', { class: 'icon-btn', 'aria-label': 'Tagesbericht', onclick: () => reportSheet(day, ts, entries, s) }, icon('share')),
    h('button', { class: 'icon-btn', 'aria-label': 'Tag-Optionen', onclick: () => dayMenu(day, ts, entries) }, icon('more')),
  ];
  return { title: 'Ernährung', tab: 'food', actions, body };
}

function summaryCard(s) {
  // Keine roten Zahlen: Über dem Ziel ist kein Fehler, nur eine Info.
  const pct = (v, t) => Math.max(0, Math.min(100, t > 0 ? (v / t) * 100 : 0)) + '%';
  const bar = (label, key, unit) => h('div', { class: 'macro' },
    h('div', { class: 'macro-top' }, h('span', null, label), h('span', { class: 'muted' }, `${fmtNum(s.total[key], 0)} / ${fmtNum(s.target[key], 0)} ${unit}`)),
    h('div', { class: 'meter small' }, h('div', { class: 'meter-fill' + (s.total[key] >= s.target[key] * 0.95 ? ' met' : ''), style: { width: pct(s.total[key], s.target[key]) } })));
  const st = s.kcalStatus;
  const big = st === 'in'
    ? [h('span', { class: 'kcal-value in' }, '✓ Im Ziel'), h('span', { class: 'muted small' }, `Korridor ${fmtNum(s.target.kcal - s.corridor, 0)}–${fmtNum(s.target.kcal + s.corridor, 0)} kcal`)]
    : st === 'under'
      ? [h('span', { class: 'kcal-value' }, fmtNum(s.left.kcal, 0)), h('span', { class: 'muted small' }, 'kcal übrig')]
      : [h('span', { class: 'kcal-value' }, fmtNum(s.total.kcal, 0)), h('span', { class: 'muted small' }, 'kcal gegessen – einfach eintragen, morgen normal weiter')];
  return h('section', { class: 'card kcal-card' },
    h('div', { class: 'kcal-main' },
      h('div', { class: 'kcal-big' }, ...big),
      h('div', { class: 'kcal-side muted small' },
        h('span', null, `Gegessen ${fmtNum(s.total.kcal, 0)}`),
        h('span', null, `Ziel ${fmtNum(s.target.kcal, 0)} ± ${fmtNum(s.corridor, 0)}`))),
    h('div', { class: 'meter' }, h('div', { class: 'meter-fill' + (st === 'in' ? ' met' : ''), style: { width: pct(s.total.kcal, s.target.kcal) } })),
    h('div', { class: 'macro-grid' }, bar('Protein', 'protein', 'g'), bar('Kohlenhydrate', 'carbs', 'g'), bar('Fett', 'fat', 'g')));
}

/** Mahlzeit: als gespeicherte Mahlzeit sichern, auf einen anderen Tag kopieren, leeren. */
async function mealMenu(m, list) {
  const choice = await actionSheet({
    title: m.label,
    items: [
      { label: 'Als Mahlzeit speichern (mit einem Tipp wieder loggen)', value: 'save', icon: 'star' },
      { label: 'Auf heute kopieren', value: 'today', icon: 'copy' },
      { label: 'Alle Einträge löschen', value: 'clear', icon: 'trash', danger: true },
    ].filter((it) => it.value !== 'today' || list[0].day !== todayKey()),
  });
  if (choice === 'save') {
    const name = await promptDialog({ title: 'Mahlzeit speichern', label: 'Name', value: m.label === 'Frühstück' ? 'Mein Frühstück' : '', placeholder: 'z. B. Mein Frühstück' });
    if (!name) return;
    await repo.saveMeal({ name, entries: list.map(({ id, day, at, meal, ...e }) => e) });
    toast(`„${name}“ gespeichert – beim Hinzufügen unter „Mahlzeiten“`);
  } else if (choice === 'today') {
    const at = Date.now();
    await repo.saveLogEntries(list.map(({ id, ...e }, i) => ({ ...e, day: todayKey(), at: at + i })));
    toast(`${list.length} Einträge auf heute kopiert`);
  } else if (choice === 'clear') {
    for (const e of list) await repo.deleteLogEntry(e.id);
    refresh();
    toast(`${m.label} geleert`, { action: { label: 'Rückgängig', onClick: async () => { await repo.saveLogEntries(list); refresh(); } } });
  }
}

/** Tag: ganzen Tag von gestern/einem anderen Tag übernehmen. */
async function dayMenu(day, ts, entries) {
  const prev = dayKey(addDays(ts, -1));
  const choice = await actionSheet({
    title: 'Tag',
    items: [
      (await repo.getMeta('coachStatus', null))?.configured ? { label: 'Coach fragen', value: 'coach', icon: 'chat' } : null,
      { label: 'Ganzen Vortag übernehmen', value: 'prev', icon: 'restart' },
      { label: 'Von einem anderen Tag übernehmen …', value: 'other', icon: 'calendar' },
      { label: 'Wochenplan importieren …', value: 'plan', icon: 'import' },
      (await repo.planUndoInfo()) ? { label: 'Letzten Plan-Import rückgängig', value: 'planundo', icon: 'restart' } : null,
      entries.length ? { label: 'Alle Einträge dieses Tages löschen', value: 'clear', icon: 'trash', danger: true } : null,
    ],
  });
  if (!choice) return;
  if (choice === 'coach') { askCoachFlow(day); return; }
  if (choice === 'plan') { importPlanFlow(() => refresh()); return; }
  if (choice === 'planundo') { await undoPlanFlow(() => refresh()); return; }
  if (choice === 'clear') {
    for (const e of entries) await repo.deleteLogEntry(e.id);
    refresh();
    toast('Tag geleert', { action: { label: 'Rückgängig', onClick: async () => { await repo.saveLogEntries(entries); refresh(); } } });
    return;
  }
  let from = prev;
  if (choice === 'other') {
    const input = h('input', { class: 'input date-input', type: 'date', value: prev, max: day });
    from = await new Promise((resolve) => {
      let v = null;
      const sh = openSheet({
        title: 'Übernehmen von …',
        body: h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Tag'), input),
        footer: h('button', { class: 'btn primary block', onclick: () => { v = input.value; sh.close(); } }, 'Übernehmen'),
        onClose: () => resolve(v),
      });
    });
    if (!from) return;
  }
  const source = await repo.logForDay(from);
  if (!source.length) { toast('An diesem Tag ist nichts eingetragen'); return; }
  const at = day === todayKey() ? Date.now() : ts;
  const copies = await repo.saveLogEntries(source.map(({ id, ...e }, i) => ({ ...e, day, at: at + i })));
  refresh();
  toast(`${copies.length} Einträge übernommen`, { action: { label: 'Rückgängig', onClick: async () => { for (const c of copies) await repo.deleteLogEntry(c.id); refresh(); } } });
}

/** Freitext-Notiz zum Tag (z. B. Heißhunger, Kaffee um 16 Uhr) – geht in den Bericht. */
function noteCard(day, text) {
  const ta = h('textarea', {
    class: 'input notes', rows: 2, maxlength: 2000,
    placeholder: 'Notiz zum Tag (optional) – z. B. Heißhunger, Kaffee um 16 Uhr, Stress, wenig geschlafen',
    'aria-label': 'Notiz zum Tag',
  });
  ta.value = text;
  let t = null;
  const save = () => { clearTimeout(t); return repo.saveDayNote(day, ta.value); };
  ta.addEventListener('input', () => { clearTimeout(t); t = setTimeout(save, 600); });
  ta.addEventListener('blur', save);
  return h('section', { class: 'card note-card' }, ta);
}

/**
 * Eintrag in der Mahlzeit. Rezept-Einträge lassen sich aufklappen und zeigen die
 * Zutaten (Momentaufnahme; bei alten Einträgen aus dem Rezept abgeleitet).
 */
function entryRow(e, lookup) {
  const main = h('button', { class: 'entry-row', onclick: () => entryMenu(e) },
    h('span', { class: 'entry-text' }, h('strong', null, e.name), h('small', { class: 'muted' }, amountText(e.amount, e.unit))),
    h('span', { class: 'entry-kcal' }, `${fmtNum(e.kcal, 0)} kcal`, h('small', { class: 'muted' }, `P ${fmtNum(e.protein, 0)} g`)));
  if (e.ref.type !== 'recipe') return main;
  const ing = ingredientsOfEntry(e, lookup.recipes.get(e.ref.id), lookup.foods);
  if (!ing || !ing.ingredients.length) return main;
  const details = h('div', { class: 'entry-ingredients', hidden: true },
    ing.ingredients.map((i) => {
      const m = ingredientMacros(i);
      return h('div', { class: 'ing-line' }, h('span', null, `${fmtNum(i.grams, i.grams < 10 ? 1 : 0)} g ${i.name}`), h('span', { class: 'muted' }, `${fmtNum(m.kcal, 0)} kcal · P ${fmtNum(m.protein, 0)}`));
    }),
    ing.derived ? h('p', { class: 'muted small', style: { margin: '2px 0 0' } }, 'Aus dem Rezept abgeleitet (älterer Eintrag).') : null,
    h('button', { class: 'btn ghost block', onclick: () => editRecipeEntry(e) }, icon('edit', { size: 18 }), 'Zutaten anpassen'));
  const toggle = h('button', {
    class: 'icon-btn ing-toggle', 'aria-label': `Zutaten von ${e.name} zeigen`, 'aria-expanded': 'false',
    onclick: () => {
      details.hidden = !details.hidden;
      toggle.setAttribute('aria-expanded', String(!details.hidden));
      toggle.classList.toggle('open', !details.hidden);
    },
  }, icon('down', { size: 20 }));
  return h('div', { class: 'entry-wrap' }, h('div', { class: 'entry-line' }, main, toggle), details);
}

/** Rezept-Eintrag bearbeiten: dieselben Zutaten wie beim Eintragen, mit Momentaufnahme. */
async function editRecipeEntry(e) {
  const recipe = (await repo.recipes()).find((r) => r.id === e.ref.id);
  const foodsById = new Map((await repo.foods()).map((f) => [f.id, f]));
  const ing = ingredientsOfEntry(e, recipe, foodsById);
  if (!ing) { await editAmount(e); return; } // Rezept gelöscht, keine Zutaten gespeichert
  const res = await recipeEntrySheet({
    // Rezept gelöscht: Ersatz nur zum Bearbeiten dieses Eintrags
    recipe: recipe || { id: e.ref.id, name: e.name, portions: 1, items: [] },
    canPersist: !!recipe,
    amount: e.amount, unit: e.unit, ingredients: ing.ingredients, confirmLabel: 'Speichern', title: e.name,
  });
  if (!res) return;
  await saveRecipeEntry(res, { recipe: recipe || { id: e.ref.id, name: e.name, portions: 1, items: [] }, existing: e });
  refresh();
}

async function entryMenu(e) {
  const isRecipe = e.ref.type === 'recipe';
  const choice = await actionSheet({
    title: e.name,
    message: `${amountText(e.amount, e.unit)} · ${fmtNum(e.kcal, 0)} kcal · P ${fmtNum(e.protein, 1)} g · KH ${fmtNum(e.carbs, 1)} g · F ${fmtNum(e.fat, 1)} g`,
    items: [
      isRecipe ? { label: 'Zutaten & Menge anpassen', value: 'recipe', icon: 'edit' } : { label: 'Menge ändern', value: 'amount', icon: 'edit' },
      { label: 'Andere Mahlzeit', value: 'meal', icon: 'list' },
      { label: 'Löschen', value: 'delete', icon: 'trash', danger: true },
    ],
  });
  if (choice === 'amount') {
    await editAmount(e);
  } else if (choice === 'recipe') {
    await editRecipeEntry(e);
  } else if (choice === 'meal') {
    const meal = await actionSheet({ title: 'Verschieben nach …', items: MEALS.filter((m) => m.key !== e.meal).map((m) => ({ label: m.label, value: m.key })) });
    if (meal) { await repo.saveLogEntry({ ...e, meal }); refresh(); }
  } else if (choice === 'delete') {
    await repo.deleteLogEntry(e.id);
    refresh();
    toast(`${e.name} gelöscht`, { action: { label: 'Rückgängig', onClick: async () => { await repo.saveLogEntry(e); refresh(); } } });
  }
}

/**
 * Menge ändern. Gleiche Einheit: Nährwerte skalieren mit (der Schnappschuss
 * bleibt). Neue Einheit: neu aus dem Lebensmittel/Rezept berechnen.
 * Gibt es das Lebensmittel nicht mehr, nur eine Zahl abfragen.
 */
async function editAmount(e) {
  const item = e.ref.type === 'recipe'
    ? (await repo.recipes()).find((r) => r.id === e.ref.id)
    : (await repo.foods()).find((f) => f.id === e.ref.id);
  let res;
  let totals = null;
  if (item) {
    totals = e.ref.type === 'recipe' ? await totalsFor(item) : null;
    res = await amountSheet({ item, type: e.ref.type, totals, amount: e.amount, unit: e.unit, confirmLabel: 'Speichern' });
  } else {
    const v = parseNumber(await promptDialog({ title: 'Menge ändern', label: e.unit === 'portion' ? 'Portionen' : 'Gramm', value: String(e.amount).replace('.', ',') }));
    res = v > 0 ? { amount: v, unit: e.unit } : null;
  }
  if (!res || (res.amount === e.amount && res.unit === e.unit)) return;
  const next = res.unit === e.unit
    ? rescaleIngredientEntry(e, res.amount) || rescaleEntry(e, res.amount)
    : { ...makeEntry({ item, type: e.ref.type, totals, amount: res.amount, unit: res.unit, meal: e.meal, day: e.day, at: e.at, id: e.id }), name: e.name };
  await repo.saveLogEntry(next);
  refresh();
}

/** Tagesbericht: Text anzeigen, kopieren oder teilen. */
async function reportSheet(day, ts, entries, summary) {
  const settings = await repo.settings();
  const ms = await repo.measurements();
  const daily = dailyWeights(ms);
  const todayW = daily.find((p) => dayKey(p.x) === day);
  const avg = rollingAverage(daily).filter((p) => dayKey(p.x) <= day).pop();
  const workouts = (await repo.workouts()).filter((w) => dayKey(w.startedAt) === day).reverse();
  const prInfo = await repo.prInfo();
  const weekStart = startOfWeek(ts);
  const weekFood = averageLogged(dailyTotals(await repo.foodLog(), weekStart, ts));
  const trainings = (await repo.workouts()).filter((w) => w.startedAt >= weekStart && w.startedAt < addDays(weekStart, 7)).length;
  const garmin = await repo.garminDays();
  const text = dailyReportText({
    recovery: recoveryFor(garmin, day),
    day: ts, summary, entries,
    weight: { today: todayW?.y ?? null, avg7: avg?.y ?? null },
    note: await repo.dayNote(day),
    advice: ms.length ? bulkAdvice(ms, settings.bulkRule, ts) : null,
    workouts, nameOf: (id) => repo.exerciseName(id), prCount: (w) => prInfo.get(w.id)?.count || 0,
    week: { trainings, loggedDays: weekFood.days, kcal: weekFood.kcal, protein: weekFood.protein },
  });
  const copyText = async (value, msg) => {
    try { await navigator.clipboard.writeText(value); toast(msg); } catch { toast('Kopieren nicht möglich – Text markieren und kopieren'); }
  };
  const copy = () => copyText(text, 'Kopiert – jetzt im Coach-Chat einfügen');
  // Strukturierte Daten (wie sie später der Pi an Claude schickt)
  const copyData = async () => copyText(JSON.stringify(await buildCoachPayload(day), null, 1), 'Daten kopiert');
  const coachStatus = await repo.getMeta('coachStatus', null);
  const share = async () => {
    if (!navigator.share) return copy();
    try { await navigator.share({ text }); } catch (err) { if (err?.name !== 'AbortError') toast('Teilen fehlgeschlagen'); }
  };
  const sheet = openSheet({
    title: 'Tagesbericht',
    full: true,
    body: h('div', null,
      coachStatus?.configured ? h('button', { class: 'btn secondary block', onclick: () => { sheet.close?.(); askCoachFlow(day); } }, icon('chat', { size: 20 }), 'Coach jetzt fragen') : null,
      h('pre', { class: 'report-text' }, text)),
    footer: [
      h('button', { class: 'btn secondary', onclick: copyData, title: 'Alle Werte als Daten (JSON) – das bekommt später der KI-Coach' }, 'Daten'),
      h('button', { class: 'btn secondary', onclick: share }, icon('share', { size: 20 }), 'Teilen'),
      h('button', { class: 'btn primary', onclick: copy }, icon('copy', { size: 20 }), 'Kopieren'),
    ],
  });
}
