// File: api/_lib/webpush.js — Web Push without a package: VAPID sign-in (RFC 8292) and the encrypted message body
// (aes128gcm, RFC 8291 / 8188), with Node's own crypto.
// Keys: VAPID_PUBLIC_KEY (65-byte uncompressed P-256 point) and VAPID_PRIVATE_KEY (32 bytes), both base64url,
// set on Vercel. Make a pair with: node scripts/vapid-keys.mjs
import crypto from 'node:crypto';

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

export const vapidKeys = () => {
    const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
    return pub && priv ? { publicKey: pub, privateKey: priv } : null;
};

/** a new key pair (for scripts/vapid-keys.mjs and tests) */
export function makeVapidKeys() {
    const e = crypto.createECDH('prime256v1');
    e.generateKeys();
    return { publicKey: b64u(e.getPublicKey()), privateKey: b64u(e.getPrivateKey()) };
}

/** "vapid t=<jwt>, k=<public key>" for one push service (aud = its origin) */
export function vapidAuth(endpoint, keys, subject) {
    const pub = unb64u(keys.publicKey);
    const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: keys.privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) } });
    const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
    const body = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
    const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
    return `vapid t=${head}.${body}.${b64u(sig)}, k=${keys.publicKey}`;
}

/** the message encrypted for one browser subscription ({ keys: { p256dh, auth } }) */
export function encrypt(payload, sub) {
    const uaPub = unb64u(sub.keys.p256dh), authSecret = unb64u(sub.keys.auth);
    const ecdh = crypto.createECDH('prime256v1');
    const asPub = ecdh.generateKeys();
    const shared = ecdh.computeSecret(uaPub);
    const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]), 32));
    const salt = crypto.randomBytes(16);
    const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
    const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
    const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
    const text = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
    const head = Buffer.alloc(21);
    salt.copy(head, 0); head.writeUInt32BE(4096, 16); head.writeUInt8(asPub.length, 20);
    return Buffer.concat([head, asPub, text]);
}

/**
 * Sends one message. Returns { ok, gone, status }: gone = the subscription no longer exists (404 / 410), delete it.
 * @param sub  { endpoint, keys: { p256dh, auth } }
 * @param data object, sent as JSON (the service worker shows it)
 */
export async function sendPush(sub, data, { keys = vapidKeys(), subject = process.env.VAPID_SUBJECT || `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL || 'localhost'}`, ttl = 86400, topic } = {}) {
    if (!keys) return { ok: false, gone: false, status: 0, error: 'Push keys are not set.' };
    const r = await fetch(sub.endpoint, {
        method: 'POST',
        headers: {
            Authorization: vapidAuth(sub.endpoint, keys, subject), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
            TTL: String(ttl), Urgency: 'normal', ...(topic ? { Topic: String(topic).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) } : {})
        },
        body: encrypt(JSON.stringify(data), sub)
    });
    return { ok: r.ok, gone: r.status === 404 || r.status === 410, status: r.status };
}
