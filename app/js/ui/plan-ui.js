// Wochenplan: Datei wählen, Vorschau, Übernehmen, Rückgängig – und die Karte
// „Plan für heute“ auf der Tagesansicht.

import { h, toast } from './dom.js';
import { icon } from './icons.js';
import { openSheet, confirmDialog } from './sheets.js';
import * as repo from '../repo.js';
import { amountText } from './food-ui.js';
import { recipeEntrySheet, saveRecipeEntry, quickRecipeEntry } from './recipe-sheet.js';
import { zusammenfassung, planFuerTag, WEEKDAYS, WEEKDAY_LABEL } from '../lib/plan-import.js';
import { makeEntry } from '../lib/nutrition.js';
import { dayKey } from '../lib/stats.js';
import { fmtNum, fmtDate, count } from '../lib/format.js';

const MEAL_LABEL = { breakfast: 'Frühstück', lunch: 'Mittag', dinner: 'Abend', snack: 'Snack' };

/** Datei auswählen (Dateien-App/iCloud), Vorschau zeigen, erst nach „Übernehmen“ schreiben. */
export function importPlanFlow(onDone = () => {}) {
  const input = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    if (file.size > 1024 * 1024) { toast('Die Datei ist zu groß (höchstens 1 MB).'); return; }
    const text = await file.text();
    await previewSheet(text, file.name, onDone);
  });
  document.body.append(input);
  input.click();
}

async function previewSheet(text, fileName, onDone) {
  const r = await repo.planVorschau(text);
  if (!r.ok) {
    openSheet({
      title: 'Wochenplan prüfen',
      body: h('div', { class: 'form' },
        h('p', { class: 'sheet-message' }, `„${fileName}“ kann so nicht übernommen werden:`),
        h('ul', { class: 'error-list' }, r.fehler.slice(0, 30).map((f) => h('li', null, f))),
        r.fehler.length > 30 ? h('p', { class: 'muted small' }, `… und ${r.fehler.length - 30} weitere.`) : null,
        h('p', { class: 'muted small' }, 'Es wurde nichts geändert.')),
    });
    return;
  }
  const s = zusammenfassung(r.aenderungen);
  const z = r.aenderungen.ziele;
  const oldPlan = r.bestand.wochenplan;
  const bulkWeek = await repo.getMeta('bulkAppliedWeek', null);
  const goalsBox = h('input', { type: 'checkbox', class: 'check' });
  const line = (label, value) => h('div', { class: 'info-row' }, h('span', null, label), h('strong', null, value));
  const parts = (x) => [x.neu ? `${x.neu} neu` : null, x.aktualisiert ? `${x.aktualisiert} geändert` : null, x.unveraendert ? `${x.unveraendert} gleich` : null].filter(Boolean).join(' · ') || '–';
  const changed = (list) => list.filter((x) => x.art !== 'unveraendert' || x.hinweis);

  const body = h('div', { class: 'form plan-preview' },
    h('p', { class: 'muted small', style: { margin: 0 } }, `Datei: ${fileName}`),
    h('section', { class: 'card list-card' },
      line('Lebensmittel', parts(s.lebensmittel)),
      line('Rezepte', parts(s.rezepte)),
      r.schreiben.wochenplan ? line('Wochenplan', `${count(s.eintraege, 'Eintrag', 'Einträge')}`) : null),
    r.schreiben.wochenplan ? h('p', { class: 'muted small', style: { margin: 0 } },
      WEEKDAYS.map((t) => `${WEEKDAY_LABEL[t]} ${r.aenderungen.tage[t]}`).join(' · ') +
      (oldPlan ? ` – ersetzt den Plan vom ${fmtDate(oldPlan.importedAt)}.` : '')) : null,
    changed([...r.aenderungen.lebensmittel, ...r.aenderungen.rezepte]).length
      ? h('details', { class: 'data-details' }, h('summary', null, 'Einzelheiten'),
        h('ul', { class: 'change-list small' }, changed([...r.aenderungen.lebensmittel, ...r.aenderungen.rezepte]).map((x) =>
          h('li', null, `${x.name}: ${{ neu: 'neu', aktualisiert: 'geändert', unveraendert: 'bleibt' }[x.art]}${x.hinweis ? ` (${x.hinweis})` : ''}`))))
      : null,
    z?.geaendert ? h('section', { class: 'card setting-block' },
      h('label', { class: 'check-row' }, goalsBox,
        h('span', null, h('strong', null, 'Ziele übernehmen'), h('br'),
          h('span', { class: 'small' }, [
            z.alt.kcal !== z.neu.kcal ? `Kalorien ${fmtNum(z.alt.kcal, 0)} → ${fmtNum(z.neu.kcal, 0)}` : null,
            z.alt.protein !== z.neu.protein ? `Protein ${z.alt.protein} → ${z.neu.protein} g` : null,
            z.alt.fat !== z.neu.fat ? `Fett ${z.alt.fat} → ${z.neu.fat} g` : null,
          ].filter(Boolean).join(' · ')))),
      bulkWeek ? h('p', { class: 'form-warn small' }, `Die Bulk-Regel hat dein Kalorienziel zuletzt in der Woche ab ${fmtDate(bulkWeek)} angepasst. Mit dem Haken überschreibst du das.`) : null)
      : z ? h('p', { class: 'muted small', style: { margin: 0 } }, 'Ziele: unverändert.') : null,
    r.warnungen.length ? h('details', { class: 'data-details' }, h('summary', null, `Hinweise (${r.warnungen.length})`),
      h('ul', { class: 'change-list small' }, r.warnungen.map((w) => h('li', null, w)))) : null,
    h('p', { class: 'muted small', style: { margin: 0 } }, 'Dein Ernährungsprotokoll und vergangene Tage bleiben unverändert. Gelöscht wird nichts.'));

  const apply = async () => {
    const res = await repo.planImportieren(text, { zieleUebernehmen: goalsBox.checked });
    sh.close();
    if (!res.ok) { toast('Import fehlgeschlagen: ' + (res.fehler?.[0] || '')); return; }
    onDone();
    toast('Wochenplan übernommen ✓', { action: { label: 'Rückgängig', onClick: () => undoPlanFlow(onDone, { ask: false }) } });
  };
  const sh = openSheet({
    title: 'Wochenplan übernehmen?',
    full: true,
    body,
    footer: [
      h('button', { class: 'btn secondary', onclick: () => sh.close() }, 'Abbrechen'),
      h('button', { class: 'btn primary', onclick: apply }, 'Übernehmen'),
    ],
  });
}

/** Letzten Import rückgängig machen (einmalig). */
export async function undoPlanFlow(onDone = () => {}, { ask = true } = {}) {
  const info = await repo.planUndoInfo();
  if (!info) { toast('Es gibt keinen Import zum Rückgängigmachen.'); return; }
  if (ask && !(await confirmDialog({
    title: 'Letzten Import rückgängig machen?',
    message: `Import vom ${fmtDate(info.at)}: neu angelegte Lebensmittel und Rezepte werden entfernt, geänderte bekommen ihre alten Werte, der vorherige Wochenplan${info.goals ? ' und die alten Ziele' : ''} kommen zurück. Das Protokoll bleibt unverändert.`,
    confirmLabel: 'Rückgängig machen',
  }))) return;
  await repo.planRueckgaengig();
  onDone();
  toast('Import rückgängig gemacht');
}

/**
 * Karte „Plan für …“: Einträge des Wochentags mit Uhrzeit und Makros. Antippen
 * loggt in die passende Mahlzeit, „Alles übernehmen“ loggt den Rest.
 */
export async function planCard(day, ts, onChange) {
  const plan = await repo.wochenplan();
  if (!plan) return null;
  const [foods, recipes, log] = await Promise.all([repo.foods(), repo.recipes(), repo.logForDay(day)]);
  const list = planFuerTag(plan, ts, { foods, recipes, log });
  if (!list.length) return null;
  const isToday = day === dayKey(Date.now());
  const at = () => (isToday ? Date.now() : ts);

  const logOne = async (e, i = 0) => {
    // Rezepte mit Zutaten-Momentaufnahme – so lassen sie sich später aufklappen und anpassen
    if (e.type === 'recipe') return quickRecipeEntry({ recipe: e.item, amount: e.amount, unit: e.unit, meal: e.meal, day, at: at() + i });
    return repo.saveLogEntry(makeEntry({ item: e.item, type: e.type, amount: e.amount, unit: e.unit, meal: e.meal, day, at: at() + i }));
  };
  // Rezept vor dem Eintragen anpassen (andere Mengen, Zutat weg oder dazu)
  const adjust = async (e) => {
    const res = await recipeEntrySheet({ recipe: e.item, amount: e.amount, unit: e.unit, confirmLabel: 'Eintragen' });
    if (!res) return;
    const entry = await saveRecipeEntry(res, { recipe: e.item, meal: e.meal, day, at: at() });
    onChange();
    toast(`${e.name} eingetragen ✓`, { action: { label: 'Rückgängig', onClick: async () => { await repo.deleteLogEntry(entry.id); onChange(); } } });
  };
  const open = list.filter((e) => !e.logged && !e.missing);
  const total = list.reduce((s, e) => s + (e.macros?.kcal || 0), 0);

  return h('section', { class: 'card plan-card' },
    h('div', { class: 'meal-head' },
      h('h2', null, `Plan für ${['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][new Date(ts).getDay()]}`),
      h('span', { class: 'muted small' }, `${fmtNum(total, 0)} kcal`)),
    h('div', { class: 'meal-list' }, list.map((e) => planLine(e, h('button', {
      class: 'entry-row plan-row' + (e.logged ? ' logged' : '') + (e.missing ? ' missing' : ''),
      'aria-label': `${e.name}${e.logged ? ', eingetragen' : ', eintragen'}`,
      onclick: async () => {
        if (e.missing) { toast('Dieses Lebensmittel/Rezept gibt es nicht mehr.'); return; }
        if (e.logged) { toast('Schon eingetragen – unten in der Mahlzeit bearbeiten.'); return; }
        const entry = await logOne(e);
        onChange();
        toast(`${e.name} eingetragen ✓`, { action: { label: 'Rückgängig', onClick: async () => { await repo.deleteLogEntry(entry.id); onChange(); } } });
      },
    },
    h('span', { class: 'plan-check' + (e.logged ? ' on' : '') }, e.logged ? icon('check', { size: 16 }) : null),
    h('span', { class: 'plan-time' }, e.time || '–'),
    h('span', { class: 'entry-text' }, h('strong', null, e.name),
      h('small', { class: 'muted' }, `${MEAL_LABEL[e.meal]} · ${amountText(e.amount, e.unit)}${e.missing ? ' · fehlt' : ''}`),
      e.zutaten?.length ? h('small', { class: 'plan-ingredients' }, e.zutaten.map((z) => `${fmtNum(z.gramm, 0)} g ${z.name}`).join(' · ')) : null),
    h('span', { class: 'entry-kcal' }, e.macros ? `${fmtNum(e.macros.kcal, 0)} kcal` : '–',
      h('small', { class: 'muted' }, e.macros ? `P ${fmtNum(e.macros.protein, 0)} g` : '')))))),
    open.length ? h('button', {
      class: 'btn secondary block',
      onclick: async () => {
        const created = [];
        for (const [i, e] of open.entries()) created.push(await logOne(e, i));
        onChange();
        toast(`${count(created.length, 'Eintrag', 'Einträge')} übernommen ✓`, { action: { label: 'Rückgängig', onClick: async () => { for (const c of created) await repo.deleteLogEntry(c.id); onChange(); } } });
      },
    }, icon('check', { size: 20 }), open.length === list.length ? 'Alles übernehmen' : `Rest übernehmen (${open.length})`) : null);

  // Rezept-Zeilen (noch nicht eingetragen) bekommen „Anpassen“ daneben
  function planLine(e, row) {
    if (e.type !== 'recipe' || e.logged || e.missing) return row;
    return h('div', { class: 'entry-line' }, row,
      h('button', { class: 'icon-btn ing-toggle', 'aria-label': `${e.name} anpassen und eintragen`, onclick: () => adjust(e) }, icon('edit', { size: 20 })));
  }
}
