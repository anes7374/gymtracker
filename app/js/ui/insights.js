// Hinweiskarten aus den eigenen Daten (z. B. Ermüdung / Deload).

import { h } from './dom.js';
import { icon } from './icons.js';
import { navigate } from '../router.js';
import * as repo from '../repo.js';
import { fatigueSignal } from '../lib/analysis.js';
import { fmtNum } from '../lib/format.js';

const SNOOZE = 14 * 86400000; // „Ausblenden“ gilt 2 Wochen

/**
 * Karte „Mögliche Ermüdung“, wenn mehrere Übungen gleichzeitig schwächer werden.
 * `compact`: kurze Fassung für die Startseite (antippen = Fortschritt).
 * Rückgabe: Element oder null.
 */
export async function fatigueCard(workouts, { compact = false } = {}) {
  const until = await repo.getMeta('fatigueSnoozedUntil', 0);
  if (Date.now() < until) return null;
  const f = await repo.memoized('fatigue', (list) => fatigueSignal(list));
  if (!f.active) return null;
  const pct = (v) => `−${fmtNum(Math.abs(v) * 100, 0)} %`;
  const title = `Mögliche Ermüdung: ${f.dropped.length} von ${f.evaluated} Übungen schwächer`;

  const snooze = async (el) => {
    await repo.setMeta('fatigueSnoozedUntil', Date.now() + SNOOZE);
    el.remove();
  };

  if (compact) {
    const el = h('div', { class: 'card hint plateau fatigue' },
      icon('flame'),
      h('button', { class: 'hint-text', onclick: () => navigate('/progress') },
        h('strong', null, title), h('br'),
        `Ø ${pct(f.avgChange)} in den letzten 2 Wochen – vielleicht Zeit für eine Deload-Woche?`),
      h('button', { class: 'icon-btn', 'aria-label': 'Hinweis 2 Wochen ausblenden', onclick: () => snooze(el) }, icon('close')));
    return el;
  }

  const el = h('section', { class: 'card insight-card' },
    h('div', { class: 'insight-head' },
      h('span', { class: 'insight-icon' }, icon('flame', { size: 22 })),
      h('strong', null, title)),
    h('p', { class: 'small' },
      `Dein geschätztes 1RM liegt in den letzten 2 Wochen bei mehreren Übungen gleichzeitig unter dem Schnitt deiner Trainings davor (Ø ${pct(f.avgChange)}). Das spricht eher für Ermüdung als für einen schlechten Tag.`),
    h('ul', { class: 'insight-list small' }, f.dropped.slice(0, 6).map((d) =>
      h('li', null, h('button', { class: 'link', onclick: () => navigate('/exercises/' + d.exerciseId) }, repo.exerciseName(d.exerciseId)), ` ${pct(d.change)}`))),
    h('p', { class: 'muted small' },
      'Vorschlag: eine Deload-Woche – gleiche Übungen, ca. 10 % weniger Gewicht und etwa halb so viele Sätze. Auch Schlaf, Essen und Stress anschauen.'),
    h('button', { class: 'btn ghost block', onclick: () => snooze(el) }, 'Für 2 Wochen ausblenden'));
  return el;
}
