// Mehr: Pausentimer, Darstellung, Backup (Export/Import), Strong-Import, Speicher, Version.

import { h, clear, toast } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet, actionSheet, confirmDialog, alertDialog } from '../ui/sheets.js';
import { pickExercises } from '../ui/picker.js';
import { navigate, refresh } from '../router.js';
import * as repo from '../repo.js';
import * as active from '../active.js';
import * as timer from '../timer.js';
import { applyTheme } from '../theme.js';
import { checkForUpdate } from '../pwa.js';
import { APP_VERSION } from '../version.js';
import { createBackup, serializeBackup, parseBackup, backupFileName } from '../lib/backup.js';
import { parseStrongCSV, planStrongImport } from '../lib/strong-csv.js';
import { fmtClock, fmtNum, fmtDateShort, fmtRelativeDay, count, parseNumber } from '../lib/format.js';
import { DEFAULT_BULK_RULE } from '../lib/bulk.js';
import { DEFAULT_PI_URL } from '../lib/pi-sync.js';
import { savePiConfig, piStatus, syncWeights, syncGarmin, backupToPi } from '../pi.js';
import { pushState, enablePush, disablePush, testPush } from '../push.js';
import { DEFAULT_GOALS, carbsGoal } from '../lib/nutrition.js';
import { dayKey } from '../lib/stats.js';

const REST_PRESETS = [60, 90, 120, 150, 180, 240];

export async function settingsView() {
  const s = await repo.settings();
  const lastBackupAt = await repo.getMeta('lastBackupAt', null);
  const [workouts, templates, exercises] = await Promise.all([repo.workouts(), repo.templates(), repo.exercises()]);
  const body = h('div', { class: 'page settings' });

  // --- Pausentimer -------------------------------------------------------------
  const restVal = h('span', { class: 'step-val big' }, fmtClock(s.restSeconds));
  const presetRow = h('div', { class: 'chips compact' });
  const setRest = async (sec) => {
    sec = Math.max(15, Math.min(600, sec));
    await repo.setSetting('restSeconds', sec);
    restVal.textContent = fmtClock(sec);
    renderPresets(sec);
  };
  const renderPresets = (cur) => {
    clear(presetRow);
    for (const p of REST_PRESETS) {
      presetRow.append(h('button', { class: 'chip' + (p === cur ? ' active' : ''), onclick: () => setRest(p) }, fmtClock(p)));
    }
  };
  renderPresets(s.restSeconds);

  body.append(section('Pausentimer',
    h('div', { class: 'setting-block' },
      h('div', { class: 'stepper wide' },
        h('button', { class: 'step', 'aria-label': '15 Sekunden weniger', onclick: async () => setRest((await repo.settings()).restSeconds - 15) }, '−15'),
        restVal,
        h('button', { class: 'step', 'aria-label': '15 Sekunden mehr', onclick: async () => setRest((await repo.settings()).restSeconds + 15) }, '+15')),
      presetRow),
    toggle('Automatisch starten', 'Nach jedem abgehakten Satz', s.restAuto, (v) => repo.setSetting('restAuto', v)),
    toggle('Ton am Ende', 'Nur hörbar, wenn die App geöffnet und das iPhone nicht stumm ist', s.restSound, (v) => repo.setSetting('restSound', v)),
    h('button', { class: 'row-btn', onclick: () => timer.start(10) }, icon('timer'), h('span', null, 'Timer testen (10 s)')),
    h('p', { class: 'muted small pad' }, 'Eigene Pausenzeit je Übung: im Training auf die Uhr neben der Übung tippen.')));

  body.append(section('Im Training',
    toggle('Bildschirm anlassen', 'Das iPhone sperrt sich während des Trainings nicht', s.keepAwake, (v) => repo.setSetting('keepAwake', v))));

  // --- Wochenziel -------------------------------------------------------------------
  const goalVal = h('span', { class: 'step-val big' }, String(s.weeklyGoal));
  const setGoal = async (delta) => {
    const g = Math.max(1, Math.min(7, (await repo.settings()).weeklyGoal + delta));
    await repo.setSetting('weeklyGoal', g);
    goalVal.textContent = String(g);
  };
  body.append(section('Wochenziel',
    h('div', { class: 'setting-block' },
      h('div', { class: 'stepper wide' },
        h('button', { class: 'step', 'aria-label': 'Ein Training weniger', onclick: () => setGoal(-1) }, '−'),
        h('div', { class: 'goal-val' }, goalVal, h('span', { class: 'muted small' }, 'Trainings pro Woche')),
        h('button', { class: 'step', 'aria-label': 'Ein Training mehr', onclick: () => setGoal(1) }, '+')),
      h('p', { class: 'muted small', style: { margin: 0 } }, 'Für Wochen-Serie, Kalender und Startseite.'))));

  // --- Körper ------------------------------------------------------------------------
  const bw = repo.currentBodyweight();
  body.append(section('Körper',
    h('button', { class: 'row-btn', onclick: () => navigate('/body') }, icon('chart'),
      h('span', null, 'Körpergewicht & Maße', h('small', { class: 'muted' }, bw ? `aktuell ${fmtNum(bw, 1)} kg` : 'noch nichts eingetragen')),
      icon('chevron', { size: 20, cls: 'muted' })),
    h('p', { class: 'muted small pad' }, 'Das Körpergewicht nutzt die App auch für unterstützte Übungen (effektive Last = Körpergewicht − Hilfe) – jeweils mit dem Gewicht zum Zeitpunkt des Trainings.')));

  // --- Ernährungsziele --------------------------------------------------------------
  const carbsInfo = h('p', { class: 'muted small', style: { margin: 0 } });
  const showCarbs = (g) => { carbsInfo.textContent = `Kohlenhydrate ergeben sich aus dem Rest: ${carbsGoal(g)} g pro Tag.`; };
  const goalRow = (key, label, step, lo, hi, unit) => {
    const val = h('span', { class: 'step-val' }, `${key === 'corridor' ? '± ' : ''}${{ ...DEFAULT_GOALS, ...s.nutritionGoals }[key]} ${unit}`);
    const set = async (dir) => {
      const g = { ...DEFAULT_GOALS, ...(await repo.settings()).nutritionGoals };
      const v = g[key] + dir * step;
      if (v < lo || v > hi) return;
      g[key] = v;
      await repo.setSetting('nutritionGoals', g);
      val.textContent = `${key === 'corridor' ? '± ' : ''}${v} ${unit}`;
      showCarbs(g);
    };
    return h('div', { class: 'rule-row' },
      h('span', { class: 'rule-label' }, label),
      h('div', { class: 'stepper' },
        h('button', { class: 'step', 'aria-label': `${label} verringern`, onclick: () => set(-1) }, '−'),
        val,
        h('button', { class: 'step', 'aria-label': `${label} erhöhen`, onclick: () => set(1) }, '+')));
  };
  showCarbs({ ...DEFAULT_GOALS, ...s.nutritionGoals });
  body.append(section('Ernährungsziele',
    h('div', { class: 'setting-block' },
      goalRow('kcal', 'Kalorien', 50, 1000, 6000, 'kcal'),
      goalRow('corridor', 'Korridor', 25, 0, 500, 'kcal'),
      goalRow('protein', 'Protein', 5, 30, 400, 'g'),
      goalRow('fat', 'Fett', 5, 20, 300, 'g'),
      carbsInfo)));

  // --- Bulk-Regel -------------------------------------------------------------------
  const rule = { ...DEFAULT_BULK_RULE, ...s.bulkRule };
  const ruleRow = (key, label, step, lo, hi, fmt) => {
    const val = h('span', { class: 'step-val' }, fmt(rule[key]));
    const set = async (dir) => {
      const next = { ...DEFAULT_BULK_RULE, ...(await repo.settings()).bulkRule };
      const v = Math.round((next[key] + dir * step) * 100) / 100;
      if (v < lo || v > hi) return;
      // Untergrenze bleibt unter der Obergrenze
      if (key === 'min' && v >= next.max) return;
      if (key === 'max' && v <= next.min) return;
      next[key] = v;
      await repo.setSetting('bulkRule', next);
      val.textContent = fmt(v);
    };
    return h('div', { class: 'rule-row' },
      h('span', { class: 'rule-label' }, label),
      h('div', { class: 'stepper' },
        h('button', { class: 'step', 'aria-label': `${label} verringern`, onclick: () => set(-1) }, '−'),
        val,
        h('button', { class: 'step', 'aria-label': `${label} erhöhen`, onclick: () => set(1) }, '+')));
  };
  const kg = (v) => `${fmtNum(v, 2)} kg`;
  const kcal = (v) => `${v} kcal`;
  body.append(section('Bulk-Regel',
    h('div', { class: 'setting-block' },
      h('p', { class: 'muted small', style: { margin: 0 } }, 'Vergleicht den Gewichts-Wochenschnitt mit der Vorwoche und empfiehlt, wie viel du am Tag mehr oder weniger essen solltest.'),
      ruleRow('min', 'Mindestens pro Woche', 0.05, 0, 1, kg),
      ruleRow('max', 'Höchstens pro Woche', 0.05, 0.05, 1.5, kg),
      ruleRow('up', 'Darunter: mehr essen', 25, 25, 500, (v) => '+' + kcal(v)),
      ruleRow('down', 'Darüber: weniger essen', 25, 25, 500, (v) => '−' + kcal(v)),
      ruleRow('stopWeight', 'Hinweis ab (Ø 7 Tage)', 0.5, 50, 200, (v) => `${fmtNum(v, 1)} kg`),
      h('label', { class: 'rule-row' },
        h('span', { class: 'rule-label' }, 'Bulk-Start', h('br'), h('small', { class: 'muted' }, 'danach 2 Wochen Eingewöhnung')),
        h('input', {
          class: 'input date-input', type: 'date', value: rule.start || '',
          onchange: async (e) => {
            const next = { ...DEFAULT_BULK_RULE, ...(await repo.settings()).bulkRule, start: e.target.value || null };
            await repo.setSetting('bulkRule', next);
            toast(next.start ? 'Bulk-Start gespeichert' : 'Bulk-Start entfernt');
          },
        })))));

  // --- Darstellung ------------------------------------------------------------------
  const seg = h('div', { class: 'segmented' });
  const renderSeg = (cur) => {
    clear(seg);
    for (const [val, label] of [['dark', 'Dunkel'], ['light', 'Hell'], ['system', 'System']]) {
      seg.append(h('button', {
        class: 'seg' + (val === cur ? ' active' : ''),
        onclick: async () => { await repo.setSetting('theme', val); applyTheme(val); renderSeg(val); },
      }, label));
    }
  };
  renderSeg(s.theme);
  body.append(section('Darstellung', h('div', { class: 'setting-block' }, seg)));

  // --- Daten ------------------------------------------------------------------------
  const backupInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => handleBackupFile(backupInput) });
  const strongInput = h('input', { type: 'file', accept: '.csv,text/csv,text/comma-separated-values,text/plain', hidden: true, onchange: () => handleStrongFile(strongInput) });

  body.append(await piSection());

  body.append(section('Backup',
    h('p', { class: 'muted small pad' },
      lastBackupAt ? `Letztes Backup: ${fmtRelativeDay(lastBackupAt)} (${fmtDateShort(lastBackupAt)})` : 'Noch kein Backup erstellt.',
      ' Speichere die Datei z. B. in iCloud Drive („In Dateien sichern“).'),
    h('button', { class: 'row-btn', onclick: exportBackup }, icon('share'), h('span', null, 'Backup exportieren'), icon('chevron', { size: 20, cls: 'muted' })),
    h('button', { class: 'row-btn', onclick: () => backupInput.click() }, icon('import'), h('span', null, 'Backup importieren'), icon('chevron', { size: 20, cls: 'muted' })),
    backupInput));

  body.append(section('Trainingsplan',
    h('button', { class: 'row-btn', onclick: () => navigate('/split') }, icon('share'), h('span', null, 'Split teilen (z. B. mit Coach)'), icon('chevron', { size: 20, cls: 'muted' }))));

  body.append(section('Aus Strong übernehmen',
    h('p', { class: 'muted small pad' }, 'In Strong: Profil → Einstellungen → „Export Strong Data“ → Datei in „Dateien“ sichern. Dann hier die CSV-Datei auswählen.'),
    h('button', { class: 'row-btn', onclick: () => strongInput.click() }, icon('import'), h('span', null, 'Strong-CSV importieren'), icon('chevron', { size: 20, cls: 'muted' })),
    strongInput));

  // --- Speicher & App ---------------------------------------------------------------
  const persistEl = h('span', { class: 'muted' }, '…');
  const usageEl = h('span', { class: 'muted' }, '…');
  (async () => {
    try {
      const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : null;
      persistEl.textContent = persisted == null ? 'nicht verfügbar' : persisted ? 'aktiv ✓' : 'nicht bestätigt';
      if (navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        usageEl.textContent = fmtNum((est.usage || 0) / 1024 / 1024, 1) + ' MB';
      } else usageEl.textContent = '–';
    } catch { persistEl.textContent = '–'; usageEl.textContent = '–'; }
  })();

  body.append(section('Speicher',
    infoRow('Trainings', String(workouts.length)),
    infoRow('Vorlagen', String(templates.length)),
    infoRow('Eigene Übungen', String(exercises.filter((e) => e.custom).length)),
    infoRow('Dauerhafter Speicher', persistEl),
    infoRow('Belegt', usageEl),
    h('p', { class: 'muted small pad' }, 'Alle Daten liegen nur auf diesem Gerät (IndexedDB). Wichtig: Die Homescreen-App hat einen eigenen Speicher, getrennt von Safari.')));

  body.append(section('App',
    infoRow('Version', APP_VERSION.startsWith('__') ? 'Entwicklung' : APP_VERSION),
    h('button', { class: 'row-btn', onclick: checkForUpdate }, icon('restart'), h('span', null, 'Nach Updates suchen')),
    h('button', { class: 'row-btn danger', onclick: deleteAll }, icon('trash'), h('span', null, 'Alle Daten löschen'))));

  return { title: 'Mehr', tab: 'settings', body };
}

/** Raspberry Pi: Adresse + Schlüssel, Verbindung testen, Gewichte holen, Backup senden. */
async function piSection() {
  const url = h('input', { class: 'input', type: 'url', inputmode: 'url', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', value: await repo.getMeta('piUrl', DEFAULT_PI_URL) });
  const hasToken = !!(await repo.getMeta('piToken', ''));
  const token = h('input', { class: 'input', type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: hasToken ? '•••••• (gespeichert – leer lassen zum Behalten)' : 'Schlüssel vom Pi einfügen' });
  const status = h('p', { class: 'muted small pad', 'aria-live': 'polite' });
  const lastSync = await repo.getMeta('piLastSync', 0);
  const lastBackup = await repo.getMeta('piLastBackup', 0);
  const showTimes = (ls, lb) => [
    ls ? `Gewichte zuletzt geholt: ${fmtRelativeDay(ls)}` : 'Gewichte noch nie geholt',
    lb ? `Letztes Backup auf dem Pi: ${fmtRelativeDay(lb)}` : 'Noch kein Backup auf dem Pi',
  ].join(' · ');
  status.textContent = hasToken ? showTimes(lastSync, lastBackup) : 'Noch nicht eingerichtet.';
  const run = async (label, fn) => {
    status.textContent = label + ' …';
    try { status.textContent = await fn(); } catch (err) { status.textContent = '⚠️ ' + err.message; }
  };
  const saveAndTest = () => run('Verbinde', async () => {
    await savePiConfig({ url: url.value, token: token.value.trim() || null });
    token.value = '';
    const st = await piStatus();
    const garmin = st.garmin ? (st.garmin.ok ? ` · Garmin ✓ (${st.garminDays} Tage)` : ` · Garmin ⚠️ ${st.garmin.message || 'Problem'}`) : '';
    const coach = st.coach ? (st.coach.configured ? ` · Coach ✓${st.coach.telegram ? ' (Telegram)' : ''}${st.coach.lastRun && !st.coach.lastRun.ok ? ` ⚠️ ${st.coach.lastRun.error}` : ''}` : ' · Coach noch nicht eingerichtet') : '';
    return `✓ Verbunden (Dienst ${st.version}) · ${st.weights} Gewichte auf dem Pi · ${st.backups.length ? 'Backups vorhanden' : 'noch kein Backup'}${garmin}${coach}`;
  });
  return section('Raspberry Pi',
    h('div', { class: 'setting-block' },
      h('p', { class: 'muted small', style: { margin: 0 } }, 'Holt dein Gewicht aus Apple Health (über den iOS-Kurzbefehl) und Schlaf, HRV, Ruhepuls und Schritte von Garmin, schickt deine Tagesdaten an den KI-Coach (Abendbericht um 22:30 als Mitteilung) und speichert automatisch ein Backup auf deinem Pi. Der Schlüssel bleibt nur auf diesem Gerät.'),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Adresse'), url),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Schlüssel'), token),
      h('button', { class: 'btn primary block', onclick: saveAndTest }, 'Speichern & Verbindung testen'),
      h('div', { class: 'quick-actions' },
        h('button', { class: 'chip', onclick: () => run('Hole Gewichte', async () => { const n = await syncWeights(); return n ? `✓ ${n} neue Gewichte übernommen` : '✓ Keine neuen Gewichte'; }) }, icon('import', { size: 16 }), 'Gewichte holen'),
        h('button', { class: 'chip', onclick: () => run('Frage bei Garmin nach (bis zu 45 s)', async () => {
          const g = await syncGarmin({ refresh: true, wait: true });
          const problem = g.status && !g.status.ok ? ` · ⚠️ ${g.status.message || 'Abholen auf dem Pi fehlgeschlagen'}` : '';
          const today = (await repo.garminDays()).find((d) => d.day === dayKey(Date.now()));
          const steps = today?.steps != null ? ` · heute ${fmtNum(today.steps, 0)} Schritte` : '';
          // Garmin rechnet nach dem Sync der Uhr ein paar Minuten nach – der Pi fragt von selbst nochmal
          const later = g.count ? '' : ' · Garmin rechnet oft ein paar Minuten nach, der Pi fragt in 4 Min. von selbst nochmal.';
          return (g.count ? `✓ ${g.count} Garmin-Tage übernommen` : '✓ Keine neuen Garmin-Daten') + steps + problem + later;
        }) }, icon('import', { size: 16 }), 'Garmin holen'),
        h('button', { class: 'chip', onclick: () => run('Sende Backup', async () => { const r = await backupToPi(); return `✓ Backup gespeichert (${Math.round(r.size / 1024)} KB)`; }) }, icon('share', { size: 16 }), 'Backup senden'))),
    status,
    await pushBlock());
}

/** Benachrichtigungen (Coach-Bericht am Abend) ein-/ausschalten und testen. */
async function pushBlock() {
  const info = h('p', { class: 'muted small', style: { margin: 0 } });
  const actions = h('div', { class: 'quick-actions' });
  const TEXT = {
    on: '🔔 An – der Coach-Bericht kommt um 22:30 als Mitteilung.',
    off: 'Aus. Schalte sie ein, um um 22:30 über den Coach-Bericht benachrichtigt zu werden.',
    denied: 'Blockiert. Erlauben unter iPhone-Einstellungen → Mitteilungen → GymTracker.',
    unsupported: 'Dieses Gerät/dieser Browser unterstützt keine Benachrichtigungen.',
    'need-homescreen': 'Geht auf dem iPhone nur in der Home-Bildschirm-App, nicht in Safari.',
  };
  const render = async (msg) => {
    const st = await pushState();
    info.textContent = msg || TEXT[st];
    actions.replaceChildren(...[
      st === 'off' ? h('button', { class: 'btn primary small', onclick: () => run(enablePush, '✓ Benachrichtigungen an') }, 'Einschalten') : null,
      st === 'on' ? h('button', { class: 'chip', onclick: () => run(testPush, '✓ Test geschickt – kommt gleich an') }, 'Test senden') : null,
      st === 'on' ? h('button', { class: 'chip', onclick: () => run(disablePush, 'Benachrichtigungen aus') }, 'Ausschalten') : null,
    ].filter(Boolean));
  };
  // fn direkt im Antippen starten (iOS verlangt das für die Erlaubnis-Abfrage)
  const run = (fn, ok) => {
    info.textContent = '…';
    fn().then(() => render(ok)).catch((err) => render('⚠️ ' + err.message));
  };
  await render();
  return h('div', { class: 'setting-block' }, h('span', { class: 'field-label' }, 'Benachrichtigungen'), info, actions);
}

function section(title, ...children) {
  return h('section', { class: 'settings-section' }, h('h2', { class: 'section-title' }, title), h('div', { class: 'card list-card' }, children));
}

function infoRow(label, value) {
  return h('div', { class: 'info-row' }, h('span', null, label), value instanceof Node ? value : h('span', { class: 'muted' }, value));
}

function toggle(label, hint, value, onChange) {
  const input = h('input', { type: 'checkbox', checked: !!value, onchange: () => onChange(input.checked) });
  return h('label', { class: 'switch-row' }, h('span', null, label, hint ? h('small', null, hint) : null), input);
}

// --- Backup-Export -------------------------------------------------------------------

async function exportBackup() {
  const data = await repo.exportAll();
  const json = serializeBackup(createBackup(data));
  const name = backupFileName();
  const file = new File([json], name, { type: 'application/json' });
  const canShare = !!navigator.canShare?.({ files: [file] });
  const markDone = async () => { await repo.setMeta('lastBackupAt', Date.now()); };

  // Teilen muss direkt in einem Tipp passieren (iOS verlangt eine frische
  // Nutzergeste) – darum erst die Datei vorbereiten, dann eigener Knopf.
  const s = openSheet({
    title: 'Backup bereit',
    body: h('div', { class: 'form' },
      h('p', { class: 'sheet-message' },
        `${count(data.workouts.length, 'Training', 'Trainings')}, ${count(data.templates.length, 'Vorlage', 'Vorlagen')}, ${count(data.exercises.filter((e) => e.custom).length, 'eigene Übung', 'eigene Übungen')} · ${fmtNum(json.length / 1024, 0)} KB`),
      h('p', { class: 'muted small' }, name),
      canShare ? h('p', { class: 'muted small' }, 'Tipp: Im Teilen-Menü „In Dateien sichern“ wählen und z. B. iCloud Drive als Ziel nehmen.') : null),
    footer: [
      h('button', {
        class: 'btn secondary', onclick: () => {
          const url = URL.createObjectURL(file);
          const a = h('a', { href: url, download: name });
          document.body.append(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 60000);
          markDone(); s.close();
        },
      }, 'Herunterladen'),
      canShare ? h('button', {
        class: 'btn primary', onclick: async () => {
          try {
            await navigator.share({ files: [file], title: 'GymTracker-Backup' });
            await markDone();
            toast('Backup gesichert ✓');
            s.close();
            refresh();
          } catch (err) {
            if (err?.name !== 'AbortError') toast('Teilen fehlgeschlagen: ' + err.message);
          }
        },
      }, icon('share'), 'Teilen / Sichern') : null,
    ],
  });
}

// --- Backup-Import ------------------------------------------------------------------

async function handleBackupFile(input) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  let parsed;
  try {
    parsed = parseBackup(await file.text());
  } catch (err) {
    await alertDialog({ title: 'Import nicht möglich', message: err.message });
    return;
  }
  const customCount = parsed.exercises.filter((e) => !repo.BUILTIN_IDS.has(e.id)).length;
  const mode = await actionSheet({
    title: 'Backup importieren',
    message: `${parsed.exportedAt ? 'Backup vom ' + fmtDateShort(parsed.exportedAt) + ': ' : ''}${count(parsed.workouts.length, 'Training', 'Trainings')}, ${count(parsed.templates.length, 'Vorlage', 'Vorlagen')}, ${count(customCount, 'eigene Übung', 'eigene Übungen')}.` +
      (parsed.invalid ? ` ${parsed.invalid} fehlerhafte Einträge werden übersprungen.` : ''),
    items: [
      { label: 'Zusammenführen (vorhandene Daten behalten)', value: 'merge', icon: 'copy' },
      { label: 'Ersetzen (aktuelle Daten löschen)', value: 'replace', icon: 'trash', danger: true },
    ],
  });
  if (!mode) return;
  if (mode === 'replace' && !(await confirmDialog({
    title: 'Alle aktuellen Daten ersetzen?',
    message: 'Dein aktueller Verlauf, deine Vorlagen und eigenen Übungen werden durch das Backup ersetzt.',
    confirmLabel: 'Ersetzen', danger: true,
  }))) return;
  await repo.importBackup(parsed, mode);
  applyTheme((await repo.settings()).theme);
  toast(`Backup importiert: ${count(parsed.workouts.length, 'Training', 'Trainings')}`);
  refresh();
}

// --- Strong-Import ------------------------------------------------------------------

const MAP_STATUS = { existing: 'vorhanden', mapped: 'automatisch', manual: 'manuell', new: 'neu' };

async function handleStrongFile(input) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  let parsed;
  try {
    parsed = parseStrongCSV(await file.text());
  } catch (err) {
    await alertDialog({ title: 'Import nicht möglich', message: err.message });
    return;
  }

  const st = parsed.stats;
  const overrides = {}; // manuelle Zuordnungen aus der Vorschau
  let plan;
  let importing = false;
  const content = h('div', { class: 'form' });
  const importBtn = h('button', { class: 'btn primary', onclick: doImport });

  async function replan() {
    plan = planStrongImport(parsed, { exercises: await repo.exercises(), workouts: await repo.workouts() }, { overrides });
    render();
  }

  function render() {
    const counts = { existing: 0, mapped: 0, manual: 0, new: 0 };
    for (const m of plan.mapping) counts[m.status]++;
    const skipped = [
      st.skippedRest ? `${fmtNum(st.skippedRest, 0)} Pausen-Zeilen` : null,
      st.skippedEmpty ? `${fmtNum(st.skippedEmpty, 0)} leere Zeilen` : null,
      st.skippedInvalid ? `${fmtNum(st.skippedInvalid, 0)} unlesbare Zeilen` : null,
    ].filter(Boolean);

    clear(content).append(
      h('div', { class: 'stat-row wrap' },
        statBox('Trainings', plan.workouts.length),
        statBox('Sätze', plan.setCount),
        statBox('Übungen', plan.mapping.length)),
      h('ul', { class: 'import-facts' },
        h('li', null, `${count(parsed.workouts.length, 'Training', 'Trainings')} erkannt` + (st.from ? ` (${fmtDateShort(st.from)} – ${fmtDateShort(st.to)})` : '')),
        plan.duplicates ? h('li', null, `${plan.duplicates} bereits vorhanden – werden übersprungen`) : null,
        h('li', null, `Übungen: ${counts.existing + counts.mapped + counts.manual} zugeordnet, ${counts.new} werden neu angelegt`),
        st.convertedLbs ? h('li', null, 'Gewichte in lbs wurden in kg umgerechnet') : null,
        !st.unitKnown ? h('li', null, 'Die Datei nennt keine Gewichtseinheit – Werte werden als kg übernommen.') : null,
        skipped.length ? h('li', { class: 'muted' }, 'Übersprungen: ' + skipped.join(', ')) : null),
      h('h3', { class: 'section-title' }, 'Zuordnung der Übungen'),
      h('p', { class: 'muted small' }, 'Tippe auf eine Übung, um die Zuordnung zu ändern. „Neu“ wird als eigene Übung mit dem Strong-Namen angelegt.'),
      h('div', { class: 'map-list' }, plan.mapping.map((m) =>
        h('button', { class: 'map-row', onclick: () => editMapping(m) },
          h('div', { class: 'map-names' },
            h('span', null, m.from),
            m.from !== m.to ? h('span', { class: 'muted small' }, '→ ' + m.to) : null,
            h('span', { class: 'muted small' }, count(m.sets, 'Satz', 'Sätze'))),
          h('span', { class: 'tag ' + m.status }, MAP_STATUS[m.status]),
          icon('chevron', { size: 18, cls: 'muted' })))));

    importBtn.disabled = importing || !plan.workouts.length;
    importBtn.textContent = plan.workouts.length ? `Importieren (${fmtNum(plan.workouts.length, 0)})` : 'Nichts Neues';
  }

  async function editMapping(m) {
    const choice = await actionSheet({
      title: m.from,
      message: `Wird importiert als: ${m.to}`,
      items: [
        { label: 'Andere Übung wählen …', value: 'pick', icon: 'search' },
        m.status === 'mapped' || m.status === 'manual'
          ? { label: `Als eigene Übung „${m.from}“ anlegen`, value: 'new', icon: 'plus' } : null,
        overrides[m.from] ? { label: 'Automatische Zuordnung', value: 'auto', icon: 'restart' } : null,
      ],
    });
    if (choice === 'pick') {
      const [id] = await pickExercises({ title: `„${m.from}“ zuordnen`, multi: false });
      if (!id) return;
      overrides[m.from] = id;
    } else if (choice === 'new') {
      overrides[m.from] = 'new';
    } else if (choice === 'auto') {
      delete overrides[m.from];
    } else return;
    await replan();
  }

  async function doImport() {
    importing = true;
    importBtn.disabled = true;
    await repo.importStrong(plan);
    s.close();
    toast(`${count(plan.workouts.length, 'Training', 'Trainings')} importiert ✓`);
    navigate('/history');
  }

  await replan();
  const s = openSheet({
    title: 'Strong-Import',
    full: true,
    body: content,
    footer: [h('button', { class: 'btn secondary', onclick: () => s.close() }, 'Abbrechen'), importBtn],
  });
}

function statBox(label, value) {
  return h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, label), h('span', { class: 'stat-value' }, fmtNum(value, 0)));
}

// --- Alles löschen ------------------------------------------------------------------

async function deleteAll() {
  if (!(await confirmDialog({
    title: 'Alle Daten löschen?',
    message: 'Verlauf, Vorlagen, eigene Übungen und Einstellungen werden von diesem Gerät gelöscht. Mach vorher ein Backup!',
    confirmLabel: 'Weiter', danger: true,
  }))) return;
  if (!(await confirmDialog({
    title: 'Wirklich endgültig löschen?', message: 'Das kann nicht rückgängig gemacht werden.', confirmLabel: 'Endgültig löschen', danger: true,
  }))) return;
  timer.stop();
  await active.clear();
  await repo.clearAll();
  applyTheme((await repo.settings()).theme);
  toast('Alle Daten gelöscht');
  navigate('/');
}
