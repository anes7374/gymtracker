// Coach-Antwort in der App: Karte auf „Heute“ und „Coach fragen“ (sofort).

import { h, toast } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheets.js';
import { refresh } from '../router.js';
import * as repo from '../repo.js';
import { askCoachNow, coachReply } from '../coach.js';
import { pushState, enablePush } from '../push.js';
import { dayKey, addDays } from '../lib/stats.js';
import { fmtRelativeDay, fmtTime } from '../lib/format.js';

const dayTs = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };

/** Coach sofort fragen – zeigt „denkt nach“ und dann die Antwort. */
export function askCoachFlow(day) {
  const text = h('div', { class: 'coach-text muted' }, 'Coach denkt nach … das kann bis zu einer Minute dauern.');
  const sheet = openSheet({ title: 'Coach', full: true, body: h('div', { class: 'coach-sheet' }, text) });
  askCoachNow(day)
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

/** Kleiner Knopf „Benachrichtigung einschalten“, solange sie aus ist. */
async function pushHint() {
  if ((await pushState()) !== 'off') return null;
  const btn = h('button', { class: 'text-btn small', onclick: () => {
    enablePush().then(() => { toast('🔔 Benachrichtigungen an'); btn.remove(); }).catch((err) => toast(err.message));
  } }, '🔔 Benachrichtigung um 21:45 einschalten');
  return btn;
}

function replyCard(reply, label, day) {
  const textEl = h('p', { class: 'coach-text clamp' }, reply.text);
  const more = h('button', { class: 'text-btn small', onclick: () => {
    const open = textEl.classList.toggle('clamp');
    more.textContent = open ? 'Mehr' : 'Weniger';
  } }, 'Mehr');
  return h('section', { class: 'card coach-card' },
    h('div', { class: 'coach-head' },
      h('span', { class: 'eyebrow' }, 'Coach'),
      h('span', { class: 'muted small' }, label),
      h('button', { class: 'icon-btn', 'aria-label': 'Coach neu fragen', onclick: () => askCoachFlow(day) }, icon('restart', { size: 20 }))),
    textEl,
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
      isToday ? 'Der Abendbericht kommt automatisch um 21:45 – oder jetzt sofort.' : 'Bericht für diesen Tag anfordern.'));
}
