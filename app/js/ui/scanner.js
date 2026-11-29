// Barcode-Scanner mit der Kamera (EAN/UPC auf Lebensmitteln). Die Erkennung
// macht zxing-wasm (lokal unter vendor/zxing, MIT-Lizenz) – funktioniert offline.

import { h, toast } from './dom.js';
import { openSheet } from './sheets.js';
import { looksLikeBarcode } from '../lib/nutrition.js';

const BASE = new URL('../../vendor/zxing/', import.meta.url).href;
let zxingPromise = null;

/** Lädt die Scanner-Bibliothek einmalig (Skript + WebAssembly). */
function loadZXing() {
  if (!zxingPromise) {
    zxingPromise = new Promise((resolve, reject) => {
      if (globalThis.ZXingWASM) { resolve(globalThis.ZXingWASM); return; }
      const s = document.createElement('script');
      s.src = BASE + 'zxing-reader.js';
      s.onload = () => {
        const Z = globalThis.ZXingWASM;
        // .wasm aus dem eigenen Ordner statt vom CDN laden
        Z.prepareZXingModule({ overrides: { locateFile: (path) => BASE + path }, fireImmediately: true });
        resolve(Z);
      };
      s.onerror = () => { zxingPromise = null; reject(new Error('Scanner konnte nicht geladen werden')); };
      document.head.append(s);
    });
  }
  return zxingPromise;
}

/**
 * Öffnet die Kamera und liefert den ersten erkannten Barcode.
 * Ohne Kamera(erlaubnis) kann die Nummer eingetippt werden.
 * Rückgabe: Promise<string | null>
 */
export function scanBarcode() {
  return new Promise((resolve) => {
    let result = null;
    let stream = null;
    let timer = null;
    let busy = false;
    const video = h('video', { class: 'scan-video', playsinline: '', muted: '', autoplay: '' });
    video.setAttribute('playsinline', ''); // iOS: nicht im Vollbild öffnen
    video.muted = true;
    const status = h('p', { class: 'muted small center', style: { margin: 0 } }, 'Kamera wird gestartet …');
    const manual = h('input', { class: 'input', type: 'text', inputmode: 'numeric', placeholder: 'oder Nummer eintippen', autocomplete: 'off' });
    const canvas = document.createElement('canvas');

    const stop = () => {
      clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
    };
    const done = (code) => {
      result = code;
      if (navigator.vibrate) navigator.vibrate(40);
      s.close();
    };
    const submitManual = () => {
      const v = manual.value.replace(/\s/g, '');
      if (looksLikeBarcode(v)) done(v); else toast('Bitte 8–14 Ziffern eingeben');
    };
    manual.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitManual(); });

    const s = openSheet({
      title: 'Barcode scannen',
      full: true,
      body: h('div', { class: 'form scan-sheet' },
        h('div', { class: 'scan-frame' }, video, h('div', { class: 'scan-target', 'aria-hidden': 'true' })),
        status,
        h('div', { class: 'search-row' }, manual, h('button', { class: 'btn secondary', onclick: submitManual }, 'OK'))),
      onClose: () => { stop(); resolve(result); },
    });

    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Keine Kamera verfügbar');
        const [Z, media] = await Promise.all([
          loadZXing(),
          navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }),
        ]);
        stream = media;
        if (!s.el.isConnected) { stop(); return; } // inzwischen geschlossen
        video.srcObject = stream;
        await video.play().catch(() => {});
        status.textContent = 'Barcode in den Rahmen halten';
        const g = canvas.getContext('2d', { willReadFrequently: true });
        timer = setInterval(async () => {
          if (busy || !video.videoWidth) return;
          busy = true;
          try {
            // Mittleren Streifen auswerten – schneller und robuster als das ganze Bild
            const w = video.videoWidth, hgt = video.videoHeight;
            const cw = Math.round(w * 0.9), ch = Math.round(hgt * 0.5);
            canvas.width = cw; canvas.height = ch;
            g.drawImage(video, (w - cw) / 2, (hgt - ch) / 2, cw, ch, 0, 0, cw, ch);
            const found = await Z.readBarcodes(g.getImageData(0, 0, cw, ch), {
              formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE'], tryHarder: true, maxNumberOfSymbols: 1,
            });
            const hit = found.find((r) => r.isValid && looksLikeBarcode(r.text));
            if (hit) { stop(); done(hit.text); }
          } catch { /* einzelnes Bild nicht lesbar – weiter versuchen */ } finally { busy = false; }
        }, 220);
      } catch (err) {
        stop();
        status.textContent = err?.name === 'NotAllowedError'
          ? 'Kein Kamerazugriff. In den iPhone-Einstellungen erlauben – oder die Nummer eintippen.'
          : 'Kamera nicht verfügbar – Nummer unter dem Barcode eintippen.';
      }
    })();
  });
}
