// Customer portal: WhatsApp sign-in (api/wa-hook.js) and what a signed-in customer may see (api/_routes/portal.js).
// Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert';
import { createHmac } from 'node:crypto';
import portal, { firstName } from '../api/_routes/portal.js';
import router from '../api/router.js';
import { GET, POST } from '../api/wa-hook.js';
import { incomingTexts, readSignIn, signInText } from '../api/_lib/portalAuth.js';
import CONNECTORS from '../api/_lib/integrations/connectors.js';
import { portalDb } from './mock/portal-db.mjs';

process.env.SUPABASE_URL = 'https://x.supabase.co';
process.env.TRACK_KEY = 'k'.repeat(40);
const setup = (o) => { const db = portalDb(o); globalThis.fetch = db.fetch; return db; };
const ask = async (body, key = process.env.TRACK_KEY, method = 'POST') => {
    const r = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await portal({ method, body, headers: { 'x-track-key': key } }, r);
    return r;
};
const message = (from, body, type = 'text') => JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { messages: [{ from, id: 'wamid.1', type, text: { body } }] } }] }] });
const meta = (raw, { secret = 'app-secret', signature } = {}) => POST(new Request('https://x/api/wa-hook', { method: 'POST', body: raw,
    headers: { 'content-type': 'application/json', ...(signature === null ? {} : { 'x-hub-signature-256': signature || `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}` }) } }));
const textOf = (link) => new URL(link).searchParams.get('text');
async function signIn(phone = '96891234567') {
    const s = (await ask({ action: 'start', visitor: '1.2.3.4' })).body;
    await meta(message(phone, textOf(s.link)));
    return (await ask({ action: 'claim', ref: s.ref, secret: s.secret })).body.token;
}

test('webhook: Meta\'s check answers the challenge only for our token', async () => {
    setup();
    const url = (t) => new Request(`https://x/api/wa-hook?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=12345`);
    const ok = await GET(url('verify-me'));
    assert.equal(ok.status, 200); assert.equal(await ok.text(), '12345');
    assert.equal((await GET(url('wrong'))).status, 403);
    setup({ active: false });
    assert.equal((await GET(url('verify-me'))).status, 404);
});

test('webhook: unsigned, wrongly signed and changed messages are refused before anything is saved', async () => {
    const db = setup();
    const raw = message('96891234567', 'VERIFY ABCDEF 123456');
    assert.equal((await meta(raw, { signature: null })).status, 403);
    assert.equal((await meta(raw, { secret: 'other' })).status, 403);
    const good = `sha256=${createHmac('sha256', 'app-secret').update(raw).digest('hex')}`;
    assert.equal((await meta(raw.replace('96891234567', '96899999999'), { signature: good })).status, 403);
    assert.ok(!db.calls.some(c => c.url.includes('portal_verify')));
    assert.equal((await meta(raw)).status, 200);
    assert.ok(db.calls.some(c => c.url.includes('portal_verify')));
});

test('webhook: the signature is over the exact bytes (Meta writes letters as \\u escapes)', async () => {
    setup();
    assert.equal((await meta('{"entry":[{"changes":[{"field":"messages","value":{"messages":[{"from":"96891234567","type":"text","text":{"body":"\\u0645\\u0631\\u062d\\u0628\\u0627 \\/"}}]}}]}]}')).status, 200);
});

test('webhook: other messages are ignored; a database failure asks Meta to send again', async () => {
    const db = setup();
    assert.equal((await meta(message('96891234567', 'Hello, where is my parcel?'))).status, 200);
    assert.equal((await meta(message('96891234567', 'x', 'image'))).status, 200);
    assert.equal((await meta('{"entry":null}')).status, 200);
    assert.ok(!db.calls.some(c => c.url.includes('portal_verify')));
    const f = db.fetch; globalThis.fetch = async (u, o) => String(u).includes('portal_verify') ? { ok: false, status: 500, json: async () => ({}) } : f(u, o);
    assert.equal((await meta(message('96891234567', 'VERIFY ABCDEF 123456'))).status, 500);
});

test('the message is read back from the link, and says what it does', () => {
    const t = signInText('K7Q2MX', '048291');
    assert.deepEqual(readSignIn(t), { ref: 'K7Q2MX', code: '048291' });
    assert.match(t, /Only send this if you opened the sign-in page yourself/);
    assert.equal(readSignIn('please VERIFY K7Q2MX 048291'), null);
    assert.deepEqual(incomingTexts({}), []);
});

test('sign-in: pending, then once the message arrives, once and only for the browser that asked', async () => {
    setup();
    const s = (await ask({ action: 'start' })).body;
    assert.match(s.link, /^https:\/\/wa\.me\/96890000000\?text=VERIFY%20/);
    assert.equal(s.code, undefined);
    assert.equal((await ask({ action: 'claim', ref: s.ref, secret: s.secret })).body.state, 'pending');
    await meta(message('96891234567', textOf(s.link)));
    assert.equal((await ask({ action: 'claim', ref: s.ref, secret: 'f'.repeat(64) })).body.state, 'expired');
    const ok = (await ask({ action: 'claim', ref: s.ref, secret: s.secret })).body;
    assert.equal(ok.state, 'ok'); assert.match(ok.token, /^[a-f0-9]{64}$/);
    assert.equal((await ask({ action: 'claim', ref: s.ref, secret: s.secret })).body.state, 'expired');
});

test('sign-in: a wrong code never signs in, and nothing secret is stored as it is', async () => {
    const db = setup();
    const s = (await ask({ action: 'start' })).body;
    const code = readSignIn(textOf(s.link)).code;
    await meta(message('96891234567', `VERIFY ${s.ref} ${code === '000000' ? '000001' : '000000'}`));
    assert.equal((await ask({ action: 'claim', ref: s.ref, secret: s.secret })).body.state, 'pending');
    const saved = JSON.stringify(db.calls.find(c => c.url.includes('portal_start')).body);
    assert.ok(!saved.includes(s.secret) && !saved.includes(`"${code}"`));
});

test('home: only their own shipments, with nothing private in the answer', async () => {
    setup();
    const r = await ask({ action: 'home', token: await signIn() });
    assert.equal(r.code, 200);
    assert.equal(r.body.name, 'Mohammed');
    assert.deepEqual(r.body.active.map(s => s.awb), ['3220201', '3220202']);
    assert.deepEqual(r.body.delivered.map(s => s.awb), ['3220150', '3220149']);          // a cancelled one is not "on the way"
    assert.equal(r.body.active[0].receiver, 'Fathima');
    assert.equal(r.body.active[1].attention, true);
    assert.equal(r.body.points.to_next, 580);
    assert.equal(r.body.branch, 'b1');
    assert.ok(!/SALIM|HARTHY|9876543210|Secret House|SMSA|DTDC|ALFSLL|91234567|3229999|Private/i.test(JSON.stringify(r.body)));
});

test('an unknown number signs in to an empty page and cannot book a pickup', async () => {
    const db = setup();
    const token = await signIn('919876500000');
    const r = await ask({ action: 'home', token });
    assert.deepEqual([r.body.active, r.body.delivered, r.body.can_book], [[], [], false]);
    assert.equal((await ask({ action: 'pickup', token, branch: 'b1', address: 'Street 12', date: r.body.today })).code, 403);
    assert.equal(db.pickups.length, 0);
});

test('pickup: saved for the signed-in customer; bad input and a fourth open one are refused', async () => {
    const db = setup();
    const token = await signIn(), today = (await ask({ action: 'home', token })).body.today;
    const good = { action: 'pickup', token, branch: 'b1', address: 'Street 12, Salalah', date: today, slot: 'evening', pieces: 2, customer_id: 2, phone: '1' };
    for (const bad of [{ branch: 'nope' }, { address: '' }, { date: '2020-01-01' }, { date: '2099-01-01' }, { date: '2026-13-45' }]) assert.equal((await ask({ ...good, ...bad })).code, 400);
    assert.equal(db.pickups.length, 0);
    assert.equal((await ask(good)).code, 200);
    const p = db.pickups[0];
    assert.deepEqual([p.customer_id, p.phone, p.branch_code, p.source, p.slot, p.pieces], [1, '+96891234567', 'ALFSLL', 'portal', 'evening', 2]);
    await ask(good); await ask(good);
    assert.match((await ask(good)).body.error, /already have 3 pickups/);
});

test('signing out ends the session; made-up tokens never work', async () => {
    setup();
    const token = await signIn();
    assert.equal((await ask({ action: 'signout', token })).code, 200);
    assert.equal((await ask({ action: 'home', token })).code, 401);
    assert.equal((await ask({ action: 'home', token: 'a'.repeat(64) })).code, 401);
    assert.equal((await ask({ action: 'home', token: "x' or 1=1" })).code, 401);
});

test('closed to everyone but the tracking site, and closed when there is no key at all', async () => {
    setup();
    assert.equal((await ask({ action: 'start' }, 'wrong')).code, 404);
    const key = process.env.TRACK_KEY; delete process.env.TRACK_KEY;
    try { assert.equal((await ask({ action: 'start' }, '')).code, 404); } finally { process.env.TRACK_KEY = key; }
});

test('switched off: sign-in says so and makes no code', async () => {
    const db = setup({ active: false });
    assert.equal((await ask({ action: 'start' })).code, 503);
    assert.ok(!db.calls.some(c => c.url.includes('portal_start')));
});

test('portal requests never reach the staff activity log', async () => {
    const db = setup();
    const r = { setHeader() {}, status() { return this; }, json(b) { this.body = b; return this; } };
    await router({ method: 'POST', query: { __route: 'portal' }, body: { action: 'start' }, headers: { 'x-track-key': process.env.TRACK_KEY } }, r);
    assert.ok(r.body.link);
    assert.ok(!db.calls.some(c => c.url.includes('audit_log')));
});

test('first names and the Integrations test button', async () => {
    assert.equal(firstName('MR. FATHIMA SALIM'), 'Fathima');
    assert.equal(firstName(null), '');
    const t = CONNECTORS.whatsapp_cloud.test;
    assert.equal((await t({ row: { secret: {}, config: {} } })).ok, false);
    assert.equal((await t({ row: { secret: { app_secret: 'a', verify_token: 'b' }, config: { business_number: '96890000000' } } })).ok, true);
});
