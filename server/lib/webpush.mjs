// Web-Push ohne Abhängigkeiten: Nachricht verschlüsseln (RFC 8291, aes128gcm)
// und mit VAPID (RFC 8292) an den Push-Dienst des Geräts schicken
// (bei iPhones: web.push.apple.com).

import { createECDH, createCipheriv, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(String(s), 'base64url');

// Nur bekannte Push-Dienste anschreiben (kein beliebiger Server über den Pi)
const PUSH_HOSTS = [/^web\.push\.apple\.com$/, /\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];

/** Neues VAPID-Schlüsselpaar (P-256). publicKey: 65 Byte unkomprimiert, base64url. */
export function generateVapidKeys() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
}

/** Abo aus dem Browser prüfen. Rückgabe: bereinigtes Abo oder null. */
export function cleanSubscription(sub) {
  if (!sub || typeof sub !== 'object') return null;
  let url;
  try { url = new URL(sub.endpoint); } catch { return null; }
  if (url.protocol !== 'https:' || !PUSH_HOSTS.some((re) => re.test(url.hostname))) return null;
  const p256dh = String(sub.keys?.p256dh || '');
  const auth = String(sub.keys?.auth || '');
  if (unb64u(p256dh).length !== 65 || unb64u(auth).length !== 16) return null;
  return { endpoint: url.href, keys: { p256dh, auth } };
}

/**
 * Inhalt verschlüsseln (RFC 8291). Für Tests lassen sich salt und der
 * Server-Schlüssel (asPrivateKey, base64url) vorgeben.
 */
export function encryptPayload(plaintext, { p256dh, auth }, { salt = randomBytes(16), asPrivateKey = null, recordSize = 4096 } = {}) {
  const uaPublic = unb64u(p256dh);
  const authSecret = unb64u(auth);
  const ecdh = createECDH('prime256v1');
  if (asPrivateKey) ecdh.setPrivateKey(unb64u(asPrivateKey)); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));

  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(plaintext), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(recordSize);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

/** VAPID-Kopfzeile (JWT, ES256) für den Push-Dienst. */
export function vapidHeader(endpoint, { publicKey, privateKey }, { subject, now = Date.now() }) {
  const pub = unb64u(publicKey);
  const key = createPrivateKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', d: privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) },
  });
  const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  const signature = sign('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${header}.${claims}.${b64u(signature)}, k=${publicKey}`;
}

/**
 * Eine Nachricht an ein Abo schicken.
 * Rückgabe: { ok, status, gone } – gone = Abo existiert nicht mehr (löschen).
 */
export async function sendPush(subscription, message, { vapid, subject, fetchFn = fetch, ttl = 24 * 3600, urgency = 'normal', now = Date.now() }) {
  const body = encryptPayload(JSON.stringify(message), subscription.keys);
  const res = await fetchFn(subscription.endpoint, {
    method: 'POST',
    headers: {
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttl),
      Urgency: urgency,
      Authorization: vapidHeader(subscription.endpoint, vapid, { subject, now }),
    },
    body,
  });
  return { ok: res.ok, status: res.status, gone: res.status === 404 || res.status === 410 };
}
