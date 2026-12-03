// Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert';
import scanner from '../api/_routes/scanner.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';
const PID = '11111111-2222-4333-8444-555555555555';
const soon = new Date(Date.now() + 3600e3).toISOString();

function fake(routes = {}) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u));
        const body = opts.body ? JSON.parse(opts.body) : undefined;
        calls.push({ url, method: opts.method || 'GET', body });
        const json = (b) => ({ ok: true, status: 200, json: async () => b, text: async () => JSON.stringify(b) });
        if (url.includes('/auth/v1/user')) return json({ id: 'u1', email: 'a@b.c' });
        if (url.includes('/rest/v1/employees?id=eq.u1&select')) return json([{ id: 'u1', role: 'staff', branch: 'ALFSLL', full_name: 'Ali' }]);
        for (const [part, fn] of Object.entries(routes)) if (url.includes(part)) return json(fn(url, opts.method || 'GET', body));
        return json([]);
    };
    return calls;
}
const res = () => ({ code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
const req = (method, { query = {}, body } = {}) => ({ method, query, body, headers: { authorization: 'Bearer t' } });
const PAIR = (over = {}) => ({ id: PID, user_id: 'u1', label: 'Loads · AWB', closed_at: null, expires_at: soon, desktop_seen_at: new Date().toISOString(), phone_joined_at: null, phone_seen_at: null, ...over });

test('scanner: the computer opens a link for its own user and branch', async () => {
    const calls = fake({ 'rest/v1/scan_pairs': (u, m, b) => m === 'POST' ? [{ id: PID, label: b.label, expires_at: soon }] : [] });
    const r = res();
    await scanner(req('POST', { body: { action: 'open', label: 'Loads · AWB' } }), r);
    assert.equal(r.body.id, PID);
    const ins = calls.find(c => c.method === 'POST' && c.url.endsWith('/scan_pairs'));
    assert.deepEqual([ins.body.user_id, ins.body.branch_code, ins.body.label], ['u1', 'ALFSLL', 'Loads · AWB']);
});

test("scanner: another user's link, a bad id or a closed link is refused", async () => {
    let calls = fake({ 'scan_pairs?id=eq.': () => [] });
    let r = res();
    await scanner(req('POST', { body: { action: 'scan', id: PID, code: 'A1' } }), r);
    assert.equal(r.code, 404);
    assert.ok(calls.some(c => c.url.includes(`scan_pairs?id=eq.${PID}&user_id=eq.u1`)));

    fake();
    r = res();
    await scanner(req('GET', { query: { view: 'pull', id: 'nope' } }), r);
    assert.equal(r.code, 404);

    calls = fake({ 'scan_pairs?id=eq.': (u, m) => m === 'GET' ? [PAIR({ closed_at: new Date().toISOString() })] : [] });
    r = res();
    await scanner(req('POST', { body: { action: 'scan', id: PID, code: 'A1' } }), r);
    assert.equal(r.code, 410);
    assert.ok(!calls.some(c => c.url.includes('scan_relay')));
});

test('scanner: phone scan → computer pull → answer → phone sees the result', async () => {
    const relay = [];
    const routes = {
        'scan_pairs?id=eq.': (u, m) => m === 'GET' ? [PAIR({ phone_joined_at: new Date().toISOString(), phone_seen_at: new Date().toISOString() })] : [],
        'rest/v1/scan_relay': (u, m, b) => {
            if (m === 'POST') { const x = { id: relay.length + 1, code: b.code, ok: null, msg: null }; relay.push(x); return [x]; }
            if (m === 'PATCH') { const id = +/id=eq\.(\d+)/.exec(u)[1]; Object.assign(relay.find(x => x.id === id), { ok: b.ok, msg: b.msg }); return []; }
            if (u.includes('ok=is.null')) { const after = +/id=gt\.(\d+)/.exec(u)[1]; return relay.filter(x => x.ok === null && x.id > after); }
            if (u.includes('ok=is.true')) return relay.filter(x => x.ok);
            return [...relay].reverse().slice(0, 5);
        }
    };
    fake(routes);
    let r = res();
    await scanner(req('POST', { body: { action: 'scan', id: PID, code: '  311000045 ' } }), r);
    assert.equal(r.body.scan_id, 1);
    await scanner(req('POST', { body: { action: 'scan', id: PID, code: '' } }), res());
    assert.equal(relay.length, 1);

    r = res();
    await scanner(req('GET', { query: { view: 'pull', id: PID, after: '0' } }), r);
    assert.deepEqual([r.body.open, r.body.phone, r.body.scans.map(x => [x.id, x.code])], [true, true, [[1, '311000045']]]);

    await scanner(req('POST', { body: { action: 'answer', id: PID, scan_id: 1, ok: false, msg: 'Not in this load' } }), res());
    r = res();
    await scanner(req('GET', { query: { view: 'results', id: PID } }), r);
    assert.equal(r.body.open, true);
    assert.equal(r.body.count, 0);
    assert.deepEqual(r.body.recent.map(x => [x.code, x.ok, x.msg]), [['311000045', false, 'Not in this load']]);
});

test('scanner: the phone only lists computers seen recently; a computer that went quiet ends the link', async () => {
    const calls = fake({ 'scan_pairs?user_id=eq.u1': () => [{ id: PID, label: 'Update status · AWB', branch_code: 'ALFSLL', created_at: soon, phone_joined_at: null }] });
    let r = res();
    await scanner(req('GET', { query: { view: 'waiting' } }), r);
    assert.deepEqual(r.body.items.map(i => [i.label, i.joined]), [['Update status · AWB', false]]);
    const q = calls.find(c => c.url.includes('scan_pairs?user_id')).url;
    assert.match(q, /closed_at=is\.null/); assert.match(q, /desktop_seen_at=gt\./); assert.match(q, /expires_at=gt\./);

    fake({ 'scan_pairs?id=eq.': (u, m) => m === 'GET' ? [PAIR({ desktop_seen_at: new Date(Date.now() - 5 * 60e3).toISOString() })] : [] });
    r = res();
    await scanner(req('GET', { query: { view: 'results', id: PID } }), r);
    assert.equal(r.body.open, false);
});
