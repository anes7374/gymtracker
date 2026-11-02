// Bilder zum Teilen: Canvas-Helfer + Teilen über das iOS-Teilen-Menü.

import { h, toast } from './dom.js';

/** Teilt ein Canvas als PNG (iOS-Teilen-Menü); ohne Share-API als Download. */
export async function shareCanvas(canvas, filename, title) {
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  const file = new File([blob], filename, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
    } catch (err) {
      if (err?.name !== 'AbortError') toast('Teilen fehlgeschlagen');
    }
    return;
  }
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: file.name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export const canvasFont = (size, weight = 600) => `${weight} ${size}px -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif`;

export function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Text auf Breite kürzen (mit …). */
export function clip(g, text, max) {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && g.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}

/** Dunkler Verlaufshintergrund wie in der App. */
export function paintBackground(g, W, H) {
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#16233d');
  bg.addColorStop(1, '#0e1013');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
}
