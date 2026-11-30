// Tests: Web-Push (Verschlüsselung nach RFC 8291, VAPID nach RFC 8292).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from 'node:crypto';
import { encryptPayload, vapidHeader, generateVapidKeys, cleanSubscription, sendPush } from '../server/lib/webpush.mjs';

const u = (s) => Buffer.from(s, 'base64url');

// Beispiel aus RFC 8291, Anhang A
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  result: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

/** Gegenstück zum Verschlüsseln (so wie es das Gerät macht). */
function decrypt(body, uaPrivate, auth) {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const data = body.subarray(21 + idlen);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(u(uaPrivate));
  const shared = ecdh.computeSecret(asPublic);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, u(auth), info, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(data.subarray(data.length - 16));
  const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2);
  return plain.subarray(0, -1).toString();
}

test('encryptPayload: ergibt genau das Beispiel aus RFC 8291', () => {
  const out = encryptPayload(RFC.plaintext, { p256dh: RFC.uaPublic, auth: RFC.auth }, { salt: u(RFC.salt), asPrivateKey: RFC.asPrivate });
  assert.equal(out.toString('base64url'), RFC.result);
  assert.equal(decrypt(out, RFC.uaPrivate, RFC.auth), RFC.plaintext);
});

test('encryptPayload: zufällige Schlüssel, Gerät kann entschlüsseln', () => {
  const ua = createECDH('prime256v1');
  ua.generateKeys();
  const auth = Buffer.alloc(16, 7).toString('base64url');
  const msg = JSON.stringify({ title: 'Coach', body: 'Dein Bericht ist da – ä ö ü 🏋️' });
  const out = encryptPayload(msg, { p256dh: ua.getPublicKey().toString('base64url'), auth });
  assert.equal(decrypt(out, ua.getPrivateKey().toString('base64url'), auth), msg);
});

test('vapidHeader: gültige ES256-Signatur, richtiges Ziel, 12 h gültig', () => {
  const keys = generateVapidKeys();
  const now = Date.UTC(2026, 11, 1, 20, 45);
  const h = vapidHeader('https://web.push.apple.com/abc', keys, { subject: 'https://anes7374.github.io/gymtracker/', now });
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h);
  assert.ok(m);
  assert.equal(m[4], keys.publicKey);
  const claims = JSON.parse(u(m[2]).toString());
  assert.deepEqual(claims, { aud: 'https://web.push.apple.com', exp: now / 1000 + 43200, sub: 'https://anes7374.github.io/gymtracker/' });
  const pub = u(keys.publicKey);
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
  assert.ok(verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: 'ieee-p1363' }, u(m[3])));
});

test('cleanSubscription: nur echte Push-Dienste und gültige Schlüssel', () => {
  const keys = { p256dh: RFC.uaPublic, auth: RFC.auth };
  assert.deepEqual(cleanSubscription({ endpoint: 'https://web.push.apple.com/QX', keys, extra: 1 }), { endpoint: 'https://web.push.apple.com/QX', keys });
  assert.ok(cleanSubscription({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys }));
  assert.equal(cleanSubscription({ endpoint: 'https://evil.example/x', keys }), null);
  assert.equal(cleanSubscription({ endpoint: 'http://web.push.apple.com/x', keys }), null);
  assert.equal(cleanSubscription({ endpoint: 'https://web.push.apple.com/x', keys: { p256dh: 'kurz', auth: RFC.auth } }), null);
  assert.equal(cleanSubscription(null), null);
});

test('sendPush: Kopfzeilen, verschlüsselter Inhalt, abgelaufenes Abo erkannt', async () => {
  const calls = [];
  const fetchFn = async (url, opts) => { calls.push({ url, opts }); return { ok: false, status: 410 }; };
  const sub = { endpoint: 'https://web.push.apple.com/QX', keys: { p256dh: RFC.uaPublic, auth: RFC.auth } };
  const r = await sendPush(sub, { title: 'T', body: 'B' }, { vapid: generateVapidKeys(), subject: 'https://x.example/', fetchFn });
  assert.deepEqual(r, { ok: false, status: 410, gone: true });
  const { opts } = calls[0];
  assert.equal(opts.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(opts.headers.TTL, '86400');
  assert.match(opts.headers.Authorization, /^vapid t=/);
  assert.equal(JSON.parse(decrypt(opts.body, RFC.uaPrivate, RFC.auth)).body, 'B');
});
