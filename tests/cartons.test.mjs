// Cartons sold with an Al-Farha Online order. Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { cartonLines, cleanCartons } from '../api/_lib/cartons.js';
import bookings from '../api/_routes/bookings.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';
const names = { 5: 'JUMBO', 2: 'SMALL' };

test('cartons: bad rows are refused, empty rows dropped', () => {
    assert.deepEqual(cleanCartons([{ product_id: '5', qty: '2', rate: '2.2' }, { product_id: '', qty: 1 }]), [{ product_id: 5, qty: 2, rate: 2.2 }]);
    assert.deepEqual(cleanCartons(undefined), []);
    for (const c of [{ product_id: 5, qty: 0, rate: 1 }, { product_id: 5, qty: 1.5, rate: 1 }, { product_id: 5, qty: 1, rate: 0 }, { product_id: 'x', qty: 1, rate: 1 }]) assert.throws(() => cleanCartons([c]));
});
test('cartons: inside the total, freight is the rest; extra adds to it', () => {
    const cartons = [{ product_id: 5, qty: 2, rate: 2.2 }];
    const a = cartonLines({ amount: 58.4, cartons, names, freight: 'Freight' });
    assert.equal(a.total, 58.4);
    assert.deepEqual(a.lines.map(l => [l.kind, l.qty, l.rate]), [['freight', 1, 54], ['material', 2, 2.2]]);
    const b = cartonLines({ amount: 58.4, cartons, extra: true, names, freight: 'Freight' });
    assert.equal(b.total, 62.8);
    assert.equal(b.lines[0].rate, 58.4);
    assert.throws(() => cartonLines({ amount: 4.4, cartons, names, freight: 'F' }), /less than/);
    assert.throws(() => cartonLines({ amount: null, cartons, names, freight: 'F' }), /invoice total/);
    assert.throws(() => cartonLines({ amount: 50, cartons: [{ product_id: 9, qty: 1, rate: 1 }], names, freight: 'F' }), /does not sell/);
});

const STAFF = { id: 'u1', role: 'staff', branch: 'ALFSLL', full_name: 'Aisha' };
function fake(over = {}) {
    const calls = [];
    const routes = { '/auth/v1/user': { id: 'u1', email: 'a@b.c' }, '/rest/v1/employees?id=eq.u1': [STAFF],
        'bookings?or=(awb.eq.31216416': [{ id: 'b1', awb: '31216416', source: 'alfarhaonline', branch_code: 'ALFSLL' }],
        'invoices?awb=eq.31216416': [{ id: 381, invoice_no: 'INV-1', branch_code: 'ALFSLL', currency: 'OMR', lines: [] }],
        'rpc/invoice_set_cartons': { cartons: 4.4, changed: true }, ...over };
    globalThis.fetch = async (u, o = {}) => {
        const url = decodeURIComponent(String(u));
        calls.push({ url, body: o.body ? JSON.parse(o.body) : undefined });
        const hit = Object.entries(routes).find(([k]) => url.includes(k));
        return { ok: true, status: 200, json: async () => (hit ? hit[1] : []), text: async () => '' };
    };
    return calls;
}
const post = async (body) => {
    const r = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, setHeader() {} };
    await bookings({ method: 'POST', query: {}, body, headers: { authorization: 'Bearer t' } }, r); return r;
};
const ONE = { action: 'cartons', awb: '31216416', cartons: [{ product_id: 5, qty: 2, rate: 2.2 }] };

test('cartons route: sets them on the order\'s own invoice', async () => {
    const calls = fake();
    const r = await post(ONE);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepEqual(calls.find(c => c.url.includes('invoice_set_cartons')).body, { p_invoice_id: 381, p_lines: ONE.cartons, p_user_name: 'Aisha' });
});
test('cartons route: refused for another branch\'s invoice, a counter booking, or no invoice', async () => {
    for (const [over, code] of [[{ 'invoices?awb=eq.31216416': [{ id: 1, branch_code: 'ALFSNY', lines: [] }] }, 403],
        [{ 'bookings?or=(awb.eq.31216416': [{ id: 'b1', awb: '31216416', source: 'manual', branch_code: 'ALFSLL' }] }, 400], [{ 'invoices?awb=eq.31216416': [] }, 400]]) {
        const calls = fake(over);
        assert.equal((await post(ONE)).code, code);
        assert.ok(!calls.some(c => c.url.includes('invoice_set_cartons')));
    }
});
