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

// ---------- counter sale to an Al-Farha order ----------
const { default: accounts } = await import('../api/_routes/accounts.js');
const MGR = { ...STAFF, role: 'branch_manager' };
const sale = async (body) => {
    const r = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, setHeader() {} };
    await accounts({ method: 'POST', query: {}, headers: { authorization: 'Bearer t' }, body: { action: 'carton_sale', lines: [{ kind: 'material', product_id: '5', qty: '2', rate: '2.2' }], ...body } }, r); return r;
};
const BASE = { '/rest/v1/employees?id=eq.u1': [MGR], 'branches?branch_code=eq.ALFSLL': [{ branch_code: 'ALFSLL', currency: 'OMR' }], 'rpc/carton_total_sale': { sale_no: 'CTN-1', total: 4.4 }, 'rpc/invoice_add_cartons': {} };
const rpcs = (calls) => calls.map(c => c.url.split('/rpc/')[1]).filter(Boolean);

test('counter sale, Al-Farha order: no AWB comes out of the branch total', async () => {
    const calls = fake(BASE);
    const r = await sale({});
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.equal(r.body.sale_no, 'CTN-1');
    assert.deepEqual(rpcs(calls), ['carton_total_sale']);
});
test('counter sale, Al-Farha order: with an AWB it goes on that invoice', async () => {
    const calls = fake(BASE);
    const r = await sale({ awb: ' 31216416 ' });
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.equal(r.body.total, 4.4);
    assert.deepEqual(calls.find(c => c.url.includes('invoice_add_cartons')).body, { p_invoice_id: 381, p_lines: [{ product_id: 5, qty: 2, rate: 2.2 }], p_user_name: 'Aisha' });
    assert.deepEqual(rpcs(calls), ['invoice_add_cartons']);
});
test('counter sale, Al-Farha order: a wrong AWB saves nothing', async () => {
    for (const over of [{ 'bookings?or=(awb.eq.31216416': [] }, { 'bookings?or=(awb.eq.31216416': [{ awb: '31216416', source: 'manual' }] },
        { 'invoices?awb=eq.31216416': [] }, { 'invoices?awb=eq.31216416': [{ id: 1, branch_code: 'ALFSNY' }] }]) {
        const calls = fake({ ...BASE, ...over });
        assert.equal((await sale({ awb: '31216416' })).code, 400);
        assert.deepEqual(rpcs(calls), []);
    }
    const calls = fake(BASE);
    assert.equal((await sale({ awb: '///' })).code, 400);
    assert.equal((await sale({ lines: [] })).code, 400);
    assert.deepEqual(rpcs(calls), []);
});

// ---------- counter staff: only the counter sale ----------
const SOLD = { ...BASE, '/rest/v1/employees?id=eq.u1': [STAFF], 'branch_products?branch_code=eq.ALFSLL': [{ product_id: 5, sell_price: 2.2, qty: 9, products: { name: 'JUMBO', unit: 'pcs', track_stock: true } }], 'rpc/invoice_create': { id: 9, invoice_no: 'INV-9', total: 4.4 } };
const call = async (method, query, body) => {
    const r = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, setHeader() {} };
    await accounts({ method, query, headers: { authorization: 'Bearer t' }, body }, r); return r;
};
test('counter staff: a sale uses the branch price, not the one sent, and carries nothing else', async () => {
    const calls = fake(SOLD);
    const r = await sale({ action: 'invoice', pay_method: 'cash', awb: '311', notes: 'x', branch: 'ALFSNY', lines: [{ kind: 'material', product_id: '5', qty: '2', rate: '0.001' }] });
    assert.equal(r.code, 200, JSON.stringify(r.body));
    const b = calls.find(c => c.url.includes('invoice_create')).body;
    assert.deepEqual([b.p_branch, b.p_awb, b.p_notes], ['ALFSLL', null, null]);
    assert.deepEqual(b.p_lines.map(l => [l.kind, l.product_id, l.qty, l.rate]), [['material', 5, 2, 2.2]]);
    const c2 = fake(SOLD);
    assert.equal((await sale({ lines: [{ kind: 'material', product_id: 5, qty: 1, rate: 99 }] })).code, 200);
    assert.equal(c2.find(c => c.url.includes('carton_total_sale')).body.p_lines[0].rate, 2.2);
});
test('counter staff: no other lines, no other Accounts action or page', async () => {
    const calls = fake(SOLD);
    assert.equal((await sale({ action: 'invoice', lines: [{ kind: 'charge', description: 'x', qty: 1, rate: 5 }] })).code, 400);
    assert.equal((await sale({ lines: [{ kind: 'material', product_id: 77, qty: 1, rate: 5 }] })).code, 400);
    for (const action of ['carton_void', 'invoice_void', 'payment_void', 'expense', 'cash_close', 'product_save', 'stock_count', 'payment']) assert.equal((await call('POST', {}, { action, id: 1 })).code, 403, action);
    for (const view of ['overview', 'materials', 'invoices', 'cash', 'ledger']) assert.equal((await call('GET', { view })).code, 403, view);
    assert.deepEqual(rpcs(calls), []);
    const form = await call('GET', { view: 'counter_sale', branch: 'ALFSNY' });
    assert.equal(JSON.stringify(form.body).includes('cost'), false);
    assert.deepEqual([form.body.branch, form.body.branches], ['ALFSLL', undefined]);
    assert.deepEqual(form.body.products, [{ id: 5, name: 'JUMBO', unit: 'pcs', sell_price: 2.2, track_stock: true, qty: 9 }]);
});
