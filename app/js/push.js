// Push-Benachrichtigungen vom Pi (z. B. Coach-Bericht um 21:45).
// iPhone: nur in der Home-Bildschirm-App (iOS 16.4+), nicht in Safari.

import * as repo from './repo.js';
import { piCall, piConfig } from './pi.js';

export function pushSupported() {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

const IS_IOS = typeof navigator !== 'undefined' &&
  (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
const IS_STANDALONE = typeof window !== 'undefined' &&
  (window.navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches);

/** 'on' | 'off' | 'denied' | 'unsupported' | 'need-homescreen' */
export async function pushState() {
  if (IS_IOS && !IS_STANDALONE) return 'need-homescreen';
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'off';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub ? 'on' : 'off';
}

function keyBytes(b64u) {
  const s = atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

const sameKey = (buf, bytes) => {
  if (!buf) return false;
  const a = new Uint8Array(buf);
  return a.length === bytes.length && a.every((x, i) => x === bytes[i]);
};

/** Einschalten – muss direkt aus einem Antippen heraus aufgerufen werden (iOS). */
export async function enablePush() {
  if (!pushSupported()) throw new Error('Dieses Gerät unterstützt keine Benachrichtigungen.');
  // Zuerst fragen (iOS verlangt, dass das direkt nach dem Antippen passiert)
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Benachrichtigungen wurden nicht erlaubt (Einstellungen → Mitteilungen → GymTracker).');
  if (!(await piConfig())) throw new Error('Zuerst den Raspberry Pi verbinden.');
  const { publicKey } = await piCall('/push/key');
  const key = keyBytes(publicKey);
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options?.applicationServerKey, key)) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await piCall('/push/subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON() }) });
  await repo.setMeta('pushRegistered', { endpoint: sub.endpoint, at: Date.now() });
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  try { await piCall('/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint }) }); } catch { /* Pi aus – egal */ }
  await sub.unsubscribe();
  await repo.setMeta('pushRegistered', null);
}

export async function testPush() {
  const r = await piCall('/push/test', { method: 'POST', body: '{}' });
  if (!r.delivered) throw new Error(r.devices ? 'Push-Dienst hat nicht angenommen' : 'Kein Gerät angemeldet');
  return r;
}

/**
 * Im Hintergrund: Abo beim Pi auffrischen (neues Abo oder einmal pro Tag),
 * damit der Pi das Gerät nicht vergisst. Fragt nie nach Erlaubnis.
 */
export async function refreshPushRegistration() {
  if (!pushSupported() || Notification.permission !== 'granted' || !(await piConfig())) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  const last = await repo.getMeta('pushRegistered', null);
  if (last?.endpoint === sub.endpoint && Date.now() - last.at < 86400000) return;
  await piCall('/push/subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON() }) });
  await repo.setMeta('pushRegistered', { endpoint: sub.endpoint, at: Date.now() });
}
