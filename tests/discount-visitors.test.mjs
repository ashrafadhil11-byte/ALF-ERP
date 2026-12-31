// Run: node --test tests/
// Discounts on an invoice's balance, and the tracking site's visitors (without the staff).
import test from 'node:test';
import assert from 'node:assert';
import accounts from '../api/_routes/accounts.js';
import bookings from '../api/_routes/bookings.js';
import track from '../api/_routes/track.js';
import visitors from '../api/_routes/visitors.js';
import { deviceCode, readVisit } from '../api/_lib/visits.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';
const MGR = { id: 'u1', role: 'branch_manager', branch: 'ALFSLL', full_name: 'Mgr' };
function fake(employee, routes = {}) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u)), body = opts.body ? JSON.parse(opts.body) : undefined;
        calls.push({ url, body });
        const json = (b) => ({ ok: true, status: 200, json: async () => b, text: async () => JSON.stringify(b) });
        if (url.includes('/auth/v1/user')) return json({ id: 'u1', email: 'a@b.c' });
        if (url.includes('/rest/v1/employees?id=eq.u1')) return json([employee]);
        for (const [part, fn] of Object.entries(routes)) if (url.includes(part)) return json(fn(url, opts, body));
        return json([]);
    };
    return calls;
}
const res = () => ({ code: 200, headers: {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, setHeader(k, v) { this.headers[k] = v; } });
const req = (method, { query = {}, body, headers = {} } = {}) => ({ method, query, body, headers: { authorization: 'Bearer t', ...headers } });
const rpcs = (calls) => calls.filter(c => c.url.includes('/rpc/')).map(c => [c.url.split('/rpc/')[1], c.body]);

test('accounts: a discount on an invoice, and taking it back, only in the own branch', async () => {
    const routes = { 'invoices?id=eq.5': () => [{ id: 5, branch_code: 'ALFSLL' }], 'invoices?id=eq.6': () => [{ id: 6, branch_code: 'ALFMCT' }], 'invoice_discounts?id=eq.3': () => [{ id: 3, branch_code: 'ALFSLL' }],
        'rpc/invoice_discount': () => ({ id: 3, amount: 8.5 }) };
    let calls = fake(MGR, routes), r = res();
    await accounts(req('POST', { body: { action: 'discount', invoice_id: 5, amount: '8.5', reason: 'Regular customer' } }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepEqual(rpcs(calls)[0], ['invoice_discount', { p_invoice_id: 5, p_amount: 8.5, p_reason: 'Regular customer', p_user_name: 'Mgr' }]);
    calls = fake(MGR, routes); r = res();
    await accounts(req('POST', { body: { action: 'discount_void', id: 3, reason: 'Mistake' } }), r);
    assert.deepEqual(rpcs(calls)[0], ['invoice_discount_void', { p_id: 3, p_reason: 'Mistake', p_user_name: 'Mgr' }]);
    calls = fake(MGR, routes); r = res();
    await accounts(req('POST', { body: { action: 'discount', invoice_id: 6, amount: 1, reason: 'x' } }), r);
    assert.notEqual(r.code, 200);
    assert.equal(rpcs(calls).length, 0);
});

test('accounts: money now and the rest as a discount goes in one step', async () => {
    const calls = fake(MGR, { 'invoices?id=eq.5': () => [{ id: 5, branch_code: 'ALFSLL' }], 'rpc/payment_record': () => ({ id: 1, receipt_no: 'R1', discount: 5 }) }), r = res();
    await accounts(req('POST', { body: { action: 'payment', invoice_id: 5, amount: 10, method: 'cash', discount_rest: true } }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    const [name, sent] = rpcs(calls)[0];
    assert.equal(name, 'payment_record_discount');
    assert.equal(sent.p_reason, 'Agreed when paying');
    assert.ok(!('p_big' in sent));
});

test('shipment: the balance given as a discount; the money says how much of it was', async () => {
    const calls = fake(MGR, { 'bookings?': () => [{ awb: '311000001', branch_code: 'ALFSLL', booked_branch: 'ALFSLL' }],
        'invoices?': () => [{ id: 9, invoice_no: 'INV-9', currency: 'OMR', total: 18.5, paid: 18.5, discount: 8.5, balance: 0, status: 'paid' }], 'rpc/invoice_discount': () => ({ amount: 8.5 }) }), r = res();
    await bookings(req('POST', { body: { action: 'discount', awb: '311000001', amount: '', reason: 'Agreed' } }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.equal(rpcs(calls)[0][1].p_amount, null);          // no amount: everything still due
    assert.equal(r.body.money.invoice.discount, 8.5);
});

const V = { id: '11111111-2222-4333-8444-555555555555', lang: 'ml', via: 'link', device: 'iPhone', country: 'OM', ip: '10.0.0.1', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) Safari' };
test('visits: only well-formed ones, and never the address itself', () => {
    const v = readVisit(encodeURIComponent(JSON.stringify(V)));
    assert.equal(v.lang, 'ml');
    assert.ok(!JSON.stringify(v).includes('10.0.0.1') && !JSON.stringify(v).includes('Mozilla'));
    // the same phone in the ERP app: the same code. Another connection or another phone: another code
    assert.equal(v.code, deviceCode('10.0.0.1, 9.9.9.9', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit'));
    assert.notEqual(v.code, deviceCode('10.0.0.2', V.ua));
    assert.notEqual(v.code, deviceCode('10.0.0.1', 'Mozilla/5.0 (Linux; Android 15)'));
    assert.equal(readVisit('x'), null);
    assert.equal(readVisit(encodeURIComponent(JSON.stringify({ ...V, id: "1' or 1=1" }))), null);
    assert.equal(readVisit(encodeURIComponent(JSON.stringify({ ...V, device: '<b>' }))).device, null);
});

test('visits: counted only for our own site, and tracking works when counting fails', async () => {
    const old = process.env.TRACK_KEY; process.env.TRACK_KEY = 'k';
    try {
        const h = { 'x-visit': encodeURIComponent(JSON.stringify(V)) };
        let calls = fake(null), r = res();
        await track({ method: 'POST', query: {}, body: { action: 'visit' }, headers: { ...h, 'x-track-key': 'k' } }, r);
        assert.deepEqual(rpcs(calls).map(c => [c[0], c[1].p_kind]), [['track_visit_add', 'home']]);
        calls = fake(null); r = res();
        await track({ method: 'POST', query: {}, body: { action: 'visit' }, headers: { ...h, 'x-track-key': 'wrong' } }, r);
        assert.equal(rpcs(calls).length, 0);
        calls = fake(null); r = res();
        await track({ method: 'GET', query: { awb: 'NOPE1' }, headers: { ...h, 'x-track-key': 'k' } }, r);
        assert.equal(r.code, 404);
        assert.deepEqual(rpcs(calls).map(c => [c[1].p_kind, c[1].p_awb]), [['missing', 'NOPE1']]);
        const f = globalThis.fetch; globalThis.fetch = async (u, o) => { if (String(u).includes('track_visit')) throw new Error('down'); return f(u, o); };
        r = res();
        await track({ method: 'GET', query: { awb: 'NOPE1' }, headers: { ...h, 'x-track-key': 'k' } }, r);
        assert.equal(r.code, 404);
    } finally { if (old === undefined) delete process.env.TRACK_KEY; else process.env.TRACK_KEY = old; }
});

test('visitors page: head office only, at most three months', async () => {
    let r = res(); fake(MGR); await visitors(req('GET', { query: { from: '2026-12-01', to: '2026-12-30' } }), r); assert.equal(r.code, 403);
    const boss = { ...MGR, role: 'super_admin' };
    r = res(); fake(boss, { 'rpc/track_visit_stats': () => ({ visits: 4 }) }); await visitors(req('GET', { query: { from: '2026-12-01', to: '2026-12-30' } }), r); assert.equal(r.body.visits, 4);
    r = res(); fake(boss); await visitors(req('GET', { query: { from: '2025-12-01', to: '2026-12-30' } }), r); assert.equal(r.code, 400);
});

test('accounts: a shipment that is billed already does not get a second invoice by accident', async () => {
    const bill = { action: 'invoice', awb: ' a1 ', pay_method: 'credit', lines: [{ kind: 'charge', description: 'Freight', qty: 1, rate: 10 }] };
    const has = (over = {}) => ({ 'invoices?awb=eq.A1': () => [{ id: 9, invoice_no: 'INV-9', branch_code: 'ALFSLL', currency: 'OMR', total: 10, balance: 10, ...over }], 'branches?': () => [{ branch_code: 'ALFSLL', currency: 'OMR' }], 'rpc/invoice_create': () => ({ id: 10, invoice_no: 'INV-10' }) });
    const send = async (routes, body) => { const calls = fake(MGR, routes), r = res(); await accounts(req('POST', { body }), r); return [r, rpcs(calls).map(c => c[0])]; };
    let [r, made] = await send(has(), bill);
    assert.deepEqual([r.code, made, r.body.exists.id, r.body.exists.balance], [409, [], 9, 10]);
    [r, made] = await send(has({ balance: 0 }), bill);
    assert.deepEqual([r.code, made, r.body.exists.balance], [409, [], 0]);
    [r, made] = await send(has({ branch_code: 'ALFMCT' }), bill);
    assert.deepEqual([r.code, made, r.body.exists], [409, [], null]);   // another branch's invoice: nothing about it is told
    [r, made] = await send(has({ balance: 0 }), { ...bill, second: true });
    assert.deepEqual([r.code, made], [200, ['invoice_create']]);
    [r, made] = await send({ ...has(), 'invoices?awb=eq.A1': () => [] }, bill);
    assert.deepEqual([r.code, made], [200, ['invoice_create']]);
});
