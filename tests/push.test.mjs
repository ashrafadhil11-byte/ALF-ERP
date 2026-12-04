// Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import { encrypt, vapidAuth, makeVapidKeys, sendPush } from '../api/_lib/webpush.js';
import { alertsFor, appUrl, runPush } from '../api/_lib/push.js';
import push from '../api/_routes/push.js';
import carrierSync from '../api/_routes/carrier-sync.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';
const b64u = (b) => Buffer.from(b).toString('base64url');

function fake(employee, routes = {}) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u));
        let body; try { body = opts.body && typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body; } catch { body = opts.body; }
        calls.push({ url, opts, body });
        const json = (b, ok = true, status = ok ? 200 : 400) => ({ ok, status, json: async () => b, text: async () => JSON.stringify(b) });
        if (url.includes('/auth/v1/user')) return json({ id: 'u1', email: 'a@b.c' });
        if (url.includes('/rest/v1/employees?id=eq.u1&select=*')) return json([employee]);
        for (const [part, fn] of Object.entries(routes)) if (url.includes(part)) { const out = fn(url, opts, body); return out?.__status ? json({}, out.__status < 300, out.__status) : json(out); }
        return json([]);
    };
    return calls;
}
const res = () => ({ code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
const STAFF = { id: 'u1', role: 'staff', branch: 'ALFSLL', full_name: 'Ali' };

// a browser's side, to read what the server sent (RFC 8291)
function browser() {
    const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
    const auth = crypto.randomBytes(16);
    return { sub: { endpoint: 'https://push.example.com/abc', keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } },
        read(body) {
            const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), text = body.subarray(21 + idlen);
            const ikm = Buffer.from(crypto.hkdfSync('sha256', ecdh.computeSecret(asPub), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPub]), 32));
            const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
            const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
            const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
            d.setAuthTag(text.subarray(text.length - 16));
            const plain = Buffer.concat([d.update(text.subarray(0, text.length - 16)), d.final()]);
            assert.equal(plain[plain.length - 1], 2);
            return JSON.parse(plain.subarray(0, -1).toString());
        } };
}

test('web push: the message decrypts on the browser side, and the VAPID token verifies', () => {
    const b = browser();
    assert.deepEqual(b.read(encrypt(JSON.stringify({ title: 'Cash on the way', url: '/app/accounts' }), b.sub)), { title: 'Cash on the way', url: '/app/accounts' });
    const keys = makeVapidKeys();
    const h = vapidAuth('https://fcm.googleapis.com/fcm/send/x', keys, 'https://erp.example.com');
    const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(h);
    assert.equal(k, keys.publicKey);
    const [head, claims, sig] = jwt.split('.');
    assert.deepEqual(JSON.parse(Buffer.from(claims, 'base64url')), { ...JSON.parse(Buffer.from(claims, 'base64url')), aud: 'https://fcm.googleapis.com', sub: 'https://erp.example.com' });
    const pub = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'), Buffer.from(keys.publicKey, 'base64url')]), format: 'der', type: 'spki' });
    assert.ok(crypto.verify('sha256', Buffer.from(`${head}.${claims}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
});

test('web push: a gone device is reported (410)', async () => {
    const b = browser();
    fake(STAFF, { 'push.example.com': () => ({ __status: 410 }) });
    const r = await sendPush(b.sub, { title: 'x' }, { keys: makeVapidKeys(), subject: 'https://e.x' });
    assert.deepEqual([r.ok, r.gone], [false, true]);
});

test('alerts: only what is new, page links for the app, more than 3 become one summary', () => {
    assert.equal(appUrl('accounts.html?tab=money'), '/app/accounts?tab=money');
    assert.equal(appUrl('main-office.html?tab=approvals'), '/app/main-office?tab=approvals');
    const at = (m) => new Date(Date.UTC(2026, 11, 4, 10, m)).toISOString();
    const items = [1, 2, 3, 4, 5].map(m => ({ id: `cs-${m}`, title: `T${m}`, body: 'b', href: 'accounts.html?tab=money', at: at(m) }));
    const few = alertsFor(items, at(3));
    assert.deepEqual(few.alerts.map(a => a.title), ['T5', 'T4']);
    assert.equal(few.last, at(5));
    assert.equal(few.alerts[0].url, '/app/accounts?tab=money');
    const many = alertsFor(items, at(0));
    assert.deepEqual(many.alerts.map(a => a.title), ['T5', 'T4', '3 more notifications']);
    assert.equal(alertsFor(items, at(9)).alerts.length, 0);
});

test('push route: saves this device; a bad subscription is refused; the key is given out', async () => {
    process.env.VAPID_PUBLIC_KEY = 'BPub'; process.env.VAPID_PRIVATE_KEY = 'priv';
    const b = browser();
    const calls = fake(STAFF, { 'push_subscriptions?on_conflict': () => [] });
    let r = res();
    await push({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { action: 'subscribe', subscription: b.sub } }, r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    const saved = calls.find(c => c.url.includes('push_subscriptions?on_conflict')).body;
    assert.deepEqual([saved.employee_id, saved.endpoint], ['u1', b.sub.endpoint]);
    assert.ok(calls.some(c => c.url.includes('employees?id=eq.u1&push_sent_at=is.null') && c.opts.method === 'PATCH'));
    r = res();
    await push({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { action: 'subscribe', subscription: { endpoint: 'http://x', keys: {} } } }, r);
    assert.equal(r.code, 400);
    r = res();
    await push({ method: 'GET', headers: { authorization: 'Bearer t' }, query: {} }, r);
    assert.equal(r.body.public_key, 'BPub');
    delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
});

test('push run: only with the cron secret; without keys it does nothing', async () => {
    process.env.CRON_SECRET = 'cs';
    fake(STAFF);
    const r = res();
    await push({ method: 'GET', headers: { authorization: 'Bearer cs' }, query: {} }, r);
    assert.deepEqual(r.body, { skipped: 'Push keys are not set.' });
    assert.deepEqual(await runPush(), { skipped: 'Push keys are not set.' });
    delete process.env.CRON_SECRET;
});

test('push run: sends what is new to each device, moves the mark, removes a gone device', async () => {
    const keys = makeVapidKeys();
    process.env.VAPID_PUBLIC_KEY = keys.publicKey; process.env.VAPID_PRIVATE_KEY = keys.privateKey;
    const good = browser(), gone = browser();
    gone.sub.endpoint = 'https://gone.example.com/x';
    const got = [];
    const now = Date.now(), t = (min) => new Date(now - min * 60e3).toISOString();
    const calls = fake(STAFF, {
        'push_subscriptions?select': () => [{ id: 1, employee_id: 'u1', endpoint: good.sub.endpoint, ...good.sub.keys }, { id: 2, employee_id: 'u1', endpoint: gone.sub.endpoint, ...gone.sub.keys }],
        'employees?id=in.(u1)': () => [{ id: 'u1', push_sent_at: t(10) }],
        'cash_transfers?status=eq.sent': () => [{ id: 7, transfer_no: 'TRF-ALFSNY-1', from_branch: 'ALFSNY', to_branch: 'ALFSLL', currency: 'OMR', amount: 85, sent_at: t(1), sent_by_name: 'Salim' },
            { id: 6, transfer_no: 'TRF-ALFSNY-0', from_branch: 'ALFSNY', to_branch: 'ALFSLL', currency: 'OMR', amount: 5, sent_at: t(30), sent_by_name: 'Salim' }],
        'push.example.com': (u, o) => { got.push(good.read(o.body)); return {}; },
        'gone.example.com': () => ({ __status: 410 })
    });
    const out = await runPush();
    assert.deepEqual([out.sent, out.removed], [1, 1]);
    assert.equal(got.length, 1);
    assert.match(got[0].title, /Cash on the way · OMR 85\.000 from ALFSNY/);
    assert.equal(got[0].url, '/app/accounts?tab=money');
    assert.ok(calls.some(c => c.url.includes('push_subscriptions?id=eq.2') && c.opts.method === 'DELETE'));
    assert.equal(calls.find(c => c.url.includes('employees?id=eq.u1') && c.opts.method === 'PATCH').body.push_sent_at, t(1));
    delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
});

test('carrier cycle: ?only=carriers syncs carriers without the morning reports', async () => {
    process.env.CRON_SECRET = 'cs';
    const calls = fake(STAFF);
    const r = res();
    await carrierSync({ method: 'GET', headers: { authorization: 'Bearer cs' }, query: { only: 'carriers' } }, r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.ok('checked' in r.body && !('reports' in r.body));
    assert.ok(!calls.some(c => c.url.includes('ai_reports')));
    delete process.env.CRON_SECRET;
});
