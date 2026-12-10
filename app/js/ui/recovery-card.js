// Karte „Erholung“ (Garmin über den Pi): Schlaf, HRV, Ruhepuls, Body Battery,
// Schritte – mit Vergleich zu den 7 Tagen davor. Keine Daten -> keine Karte.

import { h } from './dom.js';
import { icon } from './icons.js';
import { navigate } from '../router.js';
import * as repo from '../repo.js';
import { recoveryFor, latestDay, fmtSleep, napText, HRV_STATUS, SLEEP_QUALITY } from '../lib/recovery.js';
import { dayKey } from '../lib/stats.js';
import { fmtRelativeDay, fmtNum } from '../lib/format.js';

const dayTs = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };
const signed = (v, unit = '') => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v)}${unit}`;

function tile(label, value, sub, tone = '') {
  return h('div', { class: 'rec-tile' + (tone ? ' ' + tone : '') },
    h('span', { class: 'stat-label' }, label),
    h('span', { class: 'rec-value' }, value),
    sub ? h('span', { class: 'rec-sub' }, sub) : null);
}

/** Hinweis, wenn das Abholen auf dem Pi hakt (z. B. Garmin-Anmeldung abgelaufen). */
export async function garminProblemHint() {
  const st = await repo.getMeta('piGarminStatus', null);
  if (!st || st.ok || st.kind === 'rate' || st.kind === 'network') return null;
  return h('button', { class: 'card hint warn', onclick: () => navigate('/settings') },
    icon('restart'),
    h('span', null, h('strong', null, 'Garmin: keine neuen Daten'), h('br'), st.message || 'Abholen auf dem Pi fehlgeschlagen'));
}

export async function recoveryCard() {
  const days = await repo.garminDays();
  if (!days.length) return null;
  const today = dayKey(Date.now());
  const hasToday = days.some((d) => d.day === today && (d.sleep || d.restingHr));
  const day = hasToday ? today : latestDay(days);
  if (!day) return null;
  const rec = recoveryFor(days, day);
  const t = rec.today;
  const s = t.sleep;

  const tiles = [
    tile('Schlaf', s ? fmtSleep(s.minutes) : '–',
      s ? [s.score ? `Score ${s.score}` : null, SLEEP_QUALITY[s.quality]].filter(Boolean).join(' · ') || null : 'nicht erfasst',
      s?.score >= 80 ? 'good' : s?.score && s.score < 60 ? 'low' : ''),
    tile('HRV', t.hrv?.lastNight ? `${t.hrv.lastNight} ms` : '–',
      HRV_STATUS[t.hrv?.status] || (rec.diff.hrvPercent != null ? `${signed(rec.diff.hrvPercent, ' %')} zum Ø` : null),
      t.hrv?.status === 'BALANCED' ? 'good' : ['LOW', 'POOR'].includes(t.hrv?.status) ? 'low' : ''),
    tile('Ruhepuls', t.restingHr ? String(t.restingHr) : '–',
      rec.diff.restingHr != null ? (rec.diff.restingHr === 0 ? 'wie sonst' : `${signed(rec.diff.restingHr)} zum Ø`) : null,
      rec.diff.restingHr >= 5 ? 'low' : ''),
    tile('Body Battery', t.bodyBattery?.wake ?? t.bodyBattery?.high ?? '–', t.bodyBattery?.wake != null ? 'beim Aufwachen' : t.bodyBattery?.high != null ? 'Höchstwert' : null,
      (t.bodyBattery?.wake ?? t.bodyBattery?.high) >= 70 ? 'good' : (t.bodyBattery?.wake ?? t.bodyBattery?.high) < 35 ? 'low' : ''),
  ];

  const todayRec = days.find((d) => d.day === today);
  const foot = [];
  if (!hasToday) foot.push(`Stand: ${fmtRelativeDay(dayTs(day))} – heute noch nichts von der Uhr`);
  if (todayRec?.steps != null) foot.push(`${fmtNum(todayRec.steps, 0)} Schritte heute` + (todayRec.stepGoal ? ` (Ziel ${fmtNum(todayRec.stepGoal, 0)})` : ''));
  if (s?.start && s?.end) foot.push(`geschlafen ${s.start}–${s.end}`);
  if (napText(todayRec?.naps)) foot.push(napText(todayRec.naps));

  return h('div', { class: 'card recovery-card' },
    h('div', { class: 'rec-head' }, h('span', { class: 'eyebrow' }, 'Erholung'), h('span', { class: 'muted small' }, 'Garmin')),
    h('div', { class: 'rec-grid' }, tiles),
    foot.length ? h('p', { class: 'muted small rec-foot' }, foot.join(' · ')) : null);
}
