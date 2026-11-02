// Drag & Drop zum Umsortieren (Pointer-Events: Finger, Maus, Stift).
// Gezogen wird am Griff; die Liste ordnet sich live um.

import { h } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheets.js';

/**
 * Macht die direkten Kinder von `container` per Griff (`handle`) verschiebbar.
 * onEnd(children) wird nach jedem Ziehen mit der neuen Reihenfolge aufgerufen.
 */
export function makeSortable(container, { handle = '.drag-handle', onEnd } = {}) {
  container.addEventListener('pointerdown', (ev) => {
    const hd = ev.target.closest(handle);
    if (!hd || !container.contains(hd) || ev.button > 0) return;
    const item = [...container.children].find((c) => c.contains(hd));
    if (!item) return;
    ev.preventDefault();
    const id = ev.pointerId;
    const scroller = container.closest('.sheet-body, .view');
    const grab = ev.clientY - item.getBoundingClientRect().top;
    let y = ev.clientY;
    let raf = 0;
    item.classList.add('dragging');
    container.classList.add('sorting');

    const place = () => {
      const others = [...container.children].filter((c) => c !== item);
      const before = others.find((c) => {
        const r = c.getBoundingClientRect();
        return y < r.top + r.height / 2;
      });
      if (before) { if (item.nextElementSibling !== before) container.insertBefore(item, before); } else if (container.lastElementChild !== item) container.append(item);
      item.style.transform = '';
      const top = item.getBoundingClientRect().top;
      item.style.transform = `translateY(${y - grab - top}px)`;
    };
    // Am Rand der Liste mitscrollen
    const autoScroll = () => {
      raf = 0;
      if (!scroller) return;
      const r = scroller.getBoundingClientRect();
      const d = y < r.top + 48 ? -8 : y > r.bottom - 48 ? 8 : 0;
      if (!d) return;
      scroller.scrollTop += d;
      place();
      raf = requestAnimationFrame(autoScroll);
    };
    // Auf Dokument-Ebene lauschen: Beim Umhängen im DOM geht die Pointer-Capture verloren.
    const move = (e) => {
      if (e.pointerId !== id) return;
      e.preventDefault();
      y = e.clientY;
      place();
      if (!raf) raf = requestAnimationFrame(autoScroll);
    };
    const end = (e) => {
      if (e.pointerId !== id) return;
      cancelAnimationFrame(raf);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', end);
      document.removeEventListener('pointercancel', end);
      item.classList.remove('dragging');
      container.classList.remove('sorting');
      item.style.transform = '';
      onEnd?.([...container.children]);
    };
    document.addEventListener('pointermove', move, { passive: false });
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
  });
}

/**
 * Sheet zum Umsortieren. items: [{ label, sub?, tag? }].
 * Rückgabe: Promise mit der neuen Reihenfolge als Indexliste – oder null, wenn unverändert.
 */
export function reorderSheet({ title = 'Reihenfolge ändern', items }) {
  return new Promise((resolve) => {
    const list = h('div', { class: 'sort-list' }, items.map((it, i) =>
      h('div', { class: 'sort-row', dataset: { i: String(i) } },
        h('span', { class: 'sort-index' }),
        h('span', { class: 'sort-text' }, h('strong', null, it.label), it.sub ? h('small', { class: 'muted' }, it.sub) : null),
        it.tag ? h('span', { class: 'superset-tag' }, it.tag) : null,
        h('span', { class: 'drag-handle', 'aria-label': 'Ziehen zum Verschieben' }, icon('grip')))));
    const number = () => [...list.children].forEach((c, k) => { c.querySelector('.sort-index').textContent = String(k + 1); });
    number();
    makeSortable(list, { onEnd: number });
    let result = null;
    const s = openSheet({
      title,
      body: [h('p', { class: 'muted small' }, 'Am Griff ⠿ halten und ziehen.'), list],
      full: items.length > 6,
      footer: h('button', {
        class: 'btn primary block',
        onclick: () => {
          const order = [...list.children].map((c) => Number(c.dataset.i));
          result = order.some((v, k) => v !== k) ? order : null;
          s.close();
        },
      }, 'Fertig'),
      onClose: () => resolve(result),
    });
  });
}
