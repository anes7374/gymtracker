// Coach-Antwort in der App: Karte auf „Heute“ und „Coach fragen“ (sofort).

import { h, toast } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheets.js';
import { refresh } from '../router.js';
import * as repo from '../repo.js';
import { askCoachNow, coachReply, coachNotes, deleteCoachNote } from '../coach.js';
import { confirmDialog } from './sheets.js';
import { pushState, enablePush } from '../push.js';
import { dayKey, addDays } from '../lib/stats.js';
import { fmtRelativeDay, fmtTime } from '../lib/format.js';

const dayTs = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };

/** Coach sofort fragen – zeigt „denkt nach“ und dann die Antwort. */
export function askCoachFlow(day) {
  const text = h('div', { class: 'coach-text muted' }, 'Hole aktuelle Daten …');
  const sheet = openSheet({ title: 'Coach', full: true, body: h('div', { class: 'coach-sheet' }, text) });
  askCoachNow(day, { onStep: (msg) => { if (text.classList.contains('muted')) text.textContent = msg; } })
    .then((reply) => {
      text.className = 'coach-text';
      text.textContent = reply.text;
      toast('Antwort vom Coach da');
      refresh();
    })
    .catch((err) => {
      text.className = 'coach-text';
      text.textContent = '⚠️ ' + (err.message || 'Coach nicht erreichbar');
    });
  return sheet;
}

/** Merkliste des Coachs: was er sich langfristig gemerkt hat – einzeln löschbar. */
export async function coachNotesSheet() {
  const list = h('div', { class: 'coach-notes' }, h('p', { class: 'muted' }, 'Lädt …'));
  openSheet({ title: 'Merkliste des Coachs', full: true, body: h('div', null,
    h('p', { class: 'muted small' }, 'Das merkt sich der Coach über die Tage hinweg (höchstens 15 Einträge). Stimmt etwas nicht, lösch es einfach.'),
    list) });
  const render = (notes, offline) => {
    list.replaceChildren(...[...(notes.length ? notes.slice().reverse().map((n) => h('div', { class: 'coach-note' },
      h('div', { class: 'coach-note-text' }, h('span', { class: 'muted small' }, n.day.split('-').reverse().slice(0, 2).join('.') + '.'), h('span', null, n.text)),
      offline ? null : h('button', { class: 'icon-btn', 'aria-label': 'Notiz löschen', onclick: async () => {
        if (!(await confirmDialog({ title: 'Notiz löschen?', message: n.text, confirmLabel: 'Löschen', danger: true }))) return;
        try { render(await deleteCoachNote(n.id), false); toast('Notiz gelöscht'); } catch (err) { toast(err.message); }
      } }, icon('trash', { size: 20 })))) : [h('p', { class: 'muted' }, 'Noch nichts gemerkt. Der Coach schreibt hier nach seinen Berichten wichtige Dinge hinein, z. B. Beschwerden oder Muster.')]),
    offline ? h('p', { class: 'muted small' }, 'Pi gerade nicht erreichbar – zuletzt gespeicherter Stand.') : null,
    ].filter(Boolean));
  };
  const { notes, offline } = await coachNotes();
  render(notes, offline);
}

/** Kleiner Knopf „Benachrichtigung einschalten“, solange sie aus ist. */
async function pushHint() {
  if ((await pushState()) !== 'off') return null;
  const btn = h('button', { class: 'text-btn small', onclick: () => {
    enablePush().then(() => { toast('🔔 Benachrichtigungen an'); btn.remove(); }).catch((err) => toast(err.message));
  } }, '🔔 Benachrichtigung um 22:30 einschalten');
  return btn;
}

function replyCard(reply, label, day) {
  const textEl = h('p', { class: 'coach-text clamp' }, reply.text);
  const more = h('button', { class: 'text-btn small', onclick: () => {
    const open = textEl.classList.toggle('clamp');
    more.textContent = open ? 'Mehr' : 'Weniger';
  } }, 'Mehr');
  const added = Array.isArray(reply.notesAdded) && reply.notesAdded.length
    ? h('p', { class: 'muted small coach-memo' }, '📝 Gemerkt: ' + reply.notesAdded.join(' · ')) : null;
  return h('section', { class: 'card coach-card' },
    h('div', { class: 'coach-head' },
      h('span', { class: 'eyebrow' }, 'Coach'),
      h('span', { class: 'muted small' }, label),
      h('button', { class: 'icon-btn', 'aria-label': 'Merkliste des Coachs', onclick: () => coachNotesSheet() }, icon('note', { size: 20 })),
      h('button', { class: 'icon-btn', 'aria-label': 'Coach neu fragen', onclick: () => askCoachFlow(day) }, icon('restart', { size: 20 }))),
    textEl,
    added,
    more);
}

/**
 * Karte für einen Tag: Antwort des Tages; auf „Heute“ ohne Antwort die von
 * gestern Abend. Ohne Einrichtung auf dem Pi: keine Karte.
 */
export async function coachCard(day, isToday) {
  const card = await coachCardInner(day, isToday);
  if (!card || !isToday) return card;
  const hint = await pushHint();
  if (!hint) return card;
  // „Coach fragen“ ist selbst ein Knopf – kein Knopf im Knopf
  if (card.tagName === 'BUTTON') return h('div', { class: 'coach-wrap' }, card, hint);
  card.append(hint);
  return card;
}

async function coachCardInner(day, isToday) {
  const status = await repo.getMeta('coachStatus', null);
  const own = await coachReply(day);
  if (own) return replyCard(own, `${fmtRelativeDay(own.at)} ${fmtTime(own.at)}`, day);
  if (!status?.configured) return null;
  if (isToday) {
    const yesterday = await coachReply(dayKey(addDays(dayTs(day), -1)));
    if (yesterday) return replyCard(yesterday, `gestern Abend ${fmtTime(yesterday.at)}`, day);
  }
  if (dayTs(day) > Date.now()) return null; // geplante Tage: noch nichts zu bewerten
  return h('button', { class: 'card hint coach-ask', onclick: () => askCoachFlow(day) },
    icon('chat'),
    h('span', null, h('strong', null, 'Coach fragen'), h('br'),
      isToday ? 'Der Abendbericht kommt automatisch um 22:30 – oder jetzt sofort.' : 'Bericht für diesen Tag anfordern.'));
}
