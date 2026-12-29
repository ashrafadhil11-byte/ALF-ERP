// Run: node --test tests/
// Booking payments (full / part / not yet, recorded later), Al-Farha Online shipper ID + payment, box numbers,
// the load planner (page + Farah).
import test from 'node:test';
import assert from 'node:assert';
import CONNECTORS, { alfarhaPayment } from '../api/_lib/integrations/connectors.js';
import bookings from '../api/_routes/bookings.js';
import consolidation from '../api/_routes/consolidation.js';
import { planLoad, compactLabels } from '../api/_lib/loadPlan.js';
import { propose, runProposal } from '../api/_lib/ai-tasks.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';
const res = () => ({ code: 200, statusCode: 200, status(c) { this.code = c; this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const STAFF = { id: 'u1', role: 'staff', branch: 'ALFSLL', full_name: 'Ali Hassan' };
const HO = { id: 'u9', role: 'head_office', branch: null, full_name: 'Anitha Joseph' };

function fake(employee, routes = {}) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u));
        const body = typeof opts.body === 'string' ? JSON.parse(opts.body) : undefined;
        const method = opts.method || 'GET';
        calls.push({ url, method, body });
        const json = (b, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => b, text: async () => JSON.stringify(b) });
        if (url.includes('/auth/v1/user')) return json({ id: employee.id, email: 'a@b.c' });
        if (url.includes(`/rest/v1/employees?id=eq.${employee.id}&select`)) return json([employee]);
        for (const [part, fn] of Object.entries(routes)) if (url.includes(part)) { const r = fn(url, opts, body, method); if (r !== undefined) return (r && r.__fail) ? json({ message: r.__fail }, false) : json(r); }
        return json([]);
    };
    return calls;
}
const call = async (route, method, body, query = {}) => { const r = res(); await route({ method, query, body, headers: { authorization: 'Bearer t' } }, r); return r; };
const BOOKING = { id: 'b1', awb: '62016224', branch_code: 'ALFSLL', shipper: 'Ravi', shipper_phone: '+968 9', dest_country: 'India', weight: 20 };
const BRANCH = [{ branch_code: 'ALFSLL', branch_name: 'Salalah', currency: 'OMR', tax_rate: 0 }];

test('Al-Farha Online: the shipper ID is taken; payment is read once their API sends it', () => {
    const resp = { data: [{ o_unique_id: '322 16224', sender_name: 'RAVI K', sender_id: '115484317', receiver_name: 'ANU', receiver_country: 'India', cargotype: 'SEA' }], total_box: 2, total_weight: '30' };
    const row = CONNECTORS.alfarhaonline.toBooking(resp, '32216224', { branch_code: 'ALFSLL' });
    assert.equal(row.shipper_id_no, '115484317');
    assert.equal(row.payment_method, null);                                   // not sent today
    assert.equal(CONNECTORS.alfarhaonline.toBooking({ ...resp, data: [{ ...resp.data[0], sender_id: '0' }] }, '1', { branch_code: 'X' }).shipper_id_no, null);
    assert.deepEqual(alfarhaPayment({ payment_status: 'Paid', payment_mode: 'Card' }), { status: 'paid', paid: null, method: 'card' });
    assert.deepEqual(alfarhaPayment({ payment_status: 'partially paid', paid_amount: '5.500', payment_mode: 'bank transfer' }), { status: 'partial', paid: 5.5, method: 'bank_transfer' });
    assert.deepEqual(alfarhaPayment({ payment_status: 'Pending' }), { status: 'unpaid', paid: null, method: null });
    assert.deepEqual(alfarhaPayment({}), { status: null, paid: null, method: null });
});

test('Record payment: a shipment without an invoice needs the charge; then part payment, then the rest; never more than due', async () => {
    let invoice = null;
    const calls = fake(STAFF, {
        'bookings?or=(awb.eq.62016224': () => [BOOKING],
        'branches?': () => BRANCH,
        'bookings?awb=eq.62016224&select=id': () => [{ id: 'b1' }],
        'invoices?awb=eq.62016224': () => invoice ? [invoice] : [],
        'rpc/invoice_create': (u, o, b) => { invoice = { id: 7, invoice_no: 'INV-7', currency: 'OMR', total: b.p_lines[0].rate, paid: 0, balance: b.p_lines[0].rate, status: 'unpaid' }; return { id: 7, invoice_no: 'INV-7', payment: null }; },
        'rpc/payment_record': (u, o, b) => { invoice = { ...invoice, paid: invoice.paid + b.p_amount, balance: invoice.balance - b.p_amount }; return { id: 1, receipt_no: 'RC-1', amount: b.p_amount }; }
    });
    let r = await call(bookings, 'POST', { action: 'payment', awb: '62016224', amount: 5, method: 'cash' });
    assert.equal(r.code, 400); assert.match(r.body.error, /enter the charge/);
    r = await call(bookings, 'POST', { action: 'payment', awb: '62016224', charge: 12.5, amount: 5, method: 'card', reference: '4421' });
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.equal(calls.find(c => c.url.includes('rpc/invoice_create')).body.p_pay_method, 'credit');       // invoice made unpaid first
    assert.equal(r.body.receipt.receipt_no, 'RC-1');
    assert.equal(r.body.money.status, 'partial'); assert.equal(r.body.money.invoice.balance, 7.5);
    r = await call(bookings, 'POST', { action: 'payment', awb: '62016224', amount: 9, method: 'cash' });
    assert.equal(r.code, 400); assert.match(r.body.error, /more than the balance/);
    r = await call(bookings, 'POST', { action: 'payment', awb: '62016224', amount: 7.5, method: 'cheque' });
    assert.equal(r.code, 400); assert.match(r.body.error, /cash, card or bank/);
    r = await call(bookings, 'POST', { action: 'payment', awb: '62016224', amount: 7.5, method: 'bank_transfer' });
    assert.equal(r.body.money.status, 'paid');
    assert.equal(calls.filter(c => c.url.includes('rpc/payment_record')).at(-1).body.p_method, 'bank');
    r = await call(bookings, 'POST', { action: 'payment', awb: '62016224', amount: 1, method: 'cash' });
    assert.equal(r.code, 409); assert.match(r.body.error, /already paid in full/);
});

test('Record payment: another branch\'s shipment is not found', async () => {
    fake(STAFF, { 'bookings?or=(awb.eq.62016224': () => [{ ...BOOKING, branch_code: 'ALFSNY' }] });
    const r = await call(bookings, 'POST', { action: 'payment', awb: '62016224', amount: 1, method: 'cash' });
    assert.equal(r.code, 404);
});

test('New booking: part paid now → unpaid invoice + the part recorded; "not paid yet" → unpaid invoice only', async () => {
    let invoice = null;
    const mk = (payStatus, paid) => fake(STAFF, {
        'branches?': () => BRANCH,
        'rpc/next_booking_ref': () => 'IN1D000123',
        'bookings?or=(awb.eq.IN1D000123': () => [],
        'rpc/import_booking': () => ({ result: 'created', awb: 'IN1D000123' }),
        'bookings?awb=eq.IN1D000123&select=id': () => [{ id: 'b2' }],
        'invoices?awb=eq.IN1D000123': () => invoice ? [invoice] : [],
        'rpc/invoice_create': (u, o, b) => { invoice = { id: 8, invoice_no: 'INV-8', currency: 'OMR', total: 20, paid: 0, balance: 20, status: 'unpaid' }; return { id: 8, invoice_no: 'INV-8' }; },
        'rpc/payment_record': (u, o, b) => { invoice = { ...invoice, paid: b.p_amount, balance: 20 - b.p_amount }; return { receipt_no: 'RC-2' }; }
    });
    const body = (pay_status, paid_amount, payment_method = 'cash') => ({ action: 'create', auto_ref: true, branch: 'ALFSLL', pay_status, paid_amount,
        fields: { shipper: 'Ravi', consignee: 'Anu', dest_country: 'India', dest_country_code: 'IN', cargo_type_code: 'D', amount: 20, payment_method } });
    let calls = mk();
    let r = await call(bookings, 'POST', body('partial', 8));
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.equal(calls.find(c => c.url.includes('rpc/invoice_create')).body.p_pay_method, 'credit');
    assert.equal(calls.find(c => c.url.includes('rpc/payment_record')).body.p_amount, 8);
    assert.equal(r.body.money.status, 'partial');
    invoice = null; calls = mk();
    r = await call(bookings, 'POST', body('unpaid', undefined, 'unpaid'));
    assert.equal(calls.find(c => c.url.includes('rpc/invoice_create')).body.p_pay_method, 'credit');
    assert.ok(!calls.some(c => c.url.includes('rpc/payment_record')));
    invoice = null; calls = mk();
    r = await call(bookings, 'POST', body('full', undefined, 'card'));
    assert.equal(calls.find(c => c.url.includes('rpc/invoice_create')).body.p_pay_method, 'card');   // paid in full, as before
});

test('Box numbers: start set on create; loading numbers the boxes; renumber asks for it', async () => {
    const calls = fake(HO, {
        '/rest/v1/consolidations?id=eq.5': (u, o, b, m) => m === 'PATCH' ? [] : [{ id: 5, mawb: '176-12345675', kind: 'mawb', closed: false, box_start: '401' }],
        '/rest/v1/consolidations': (u, o, b, m) => m === 'POST' ? [{ id: 5, ...b }] : undefined,
        'rpc/consolidation_add': () => 2,
        'rpc/consolidation_number_boxes': (u, o, b) => b.p_renumber ? 9 : 5
    });
    let r = await call(consolidation, 'POST', { action: 'create', mawb: '176-12345675', box_start: ' d1 ' });
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.equal(calls.find(c => c.method === 'POST' && c.url.endsWith('/consolidations')).body.box_start, 'D1');
    r = await call(consolidation, 'POST', { action: 'create', mawb: 'BAG-1', kind: 'bag', box_start: '40 1' });
    assert.equal(r.code, 400);
    r = await call(consolidation, 'POST', { action: 'add', id: 5, awbs: ['311000045', '311000046'] });
    assert.equal(r.body.numbered, 5);
    assert.ok(calls.some(c => c.url.includes('rpc/consolidation_number_boxes') && c.body.p_renumber === false));
    r = await call(consolidation, 'POST', { action: 'boxes', id: 5, box_start: '501', renumber: true });
    assert.equal(r.body.numbered, 9);
    assert.ok(calls.some(c => c.method === 'PATCH' && c.body?.box_start === '501'));
});

test('Box ranges read well', () => {
    assert.equal(compactLabels(['401', '402', '403', '405', 'D1', 'D2', 'D3', 'A-009', 'A-010']), '401–403, 405, D1–D3, A-009–A-010');
    assert.equal(compactLabels([]), '');
});

test('Load plan: first come first go, fills the space, never splits, flags too heavy', () => {
    const c = (awb, day, kg, boxes = 1, elsewhere = 0) => ({ awb, booked_at: `2026-11-${day}T08:00:00Z`, weight: kg, boxes: Array.from({ length: boxes }, (_, i) => i + 1), boxes_elsewhere: elsewhere, at_branches: ['ALFSLL'] });
    const p = planLoad([c('C', '03', 150, 3), c('A', '01', 200, 2), c('B', '02', 250), c('D', '01', 30, 1, 1), c('E', '04', 500), c('F', '05', 49)], 399);
    assert.deepEqual(p.picked.map(x => x.awb), ['A', 'C', 'F']);
    assert.equal(p.total_kg, 399); assert.equal(p.free_kg, 0); assert.equal(p.boxes, 6);
    assert.deepEqual(p.waiting.map(x => x.awb), ['B']);
    assert.deepEqual(p.split.map(x => x.awb), ['D']);
    assert.deepEqual(p.too_heavy.map(x => x.awb), ['E']);
    assert.throws(() => planLoad([], 0), /maximum weight/);
});

test('Load plan: head office only — the page and Farah', async () => {
    fake(STAFF);
    let r = await call(consolidation, 'GET', undefined, { view: 'plan', max_kg: '399', dest: 'India' });
    assert.equal(r.code, 400); assert.match(r.body.error, /head office/);
    await assert.rejects(propose('load_plan', { max_kg: 399, dest: 'India', mawb: 'X-1' }, { user: { id: 'u1' }, role: 'staff', branch: 'ALFSLL' }), /head office/);
    const calls = fake(HO, { 'rpc/load_candidates': (u, o, b) => { assert.deepEqual(b, { p_branches: ['ALFSLL', 'ALFSNY'], p_dest: 'India' }); return [
        { awb: 'A1', booked_at: '2026-11-01', weight: 300, boxes: [1, 2], boxes_elsewhere: 0, at_branches: ['ALFSLL'] },
        { awb: 'B1', booked_at: '2026-11-02', weight: 120, boxes: [1], boxes_elsewhere: 0, at_branches: ['ALFSNY'] }]; } });
    r = await call(consolidation, 'GET', undefined, { view: 'plan', max_kg: '399', dest: 'India', branches: 'alfsll,ALFSNY,bad branch' });
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.picked.map(x => x.awb), ['A1']);
    assert.equal(r.body.waiting[0].awb, 'B1');
});

test('Farah: a load plan card creates the consolidation and loads exactly the planned boxes', async () => {
    const session = { user: { id: 'u9' }, role: 'head_office', branch: null, employee: HO };
    fake(HO, { 'rpc/load_candidates': () => [{ awb: 'A1', booked_at: '2026-11-01', weight: 300, boxes: [1, 2], boxes_elsewhere: 0, at_branches: ['ALFSLL'] }] });
    await assert.rejects(propose('load_plan', { max_kg: 399, dest: 'India' }, session), /MAWB/);
    const p = await propose('load_plan', { max_kg: 399, dest: 'India', mawb: '176 12345675', box_start: 'd1' }, session);
    assert.equal(p.kind, 'load_plan');
    assert.deepEqual(p.payload, { create: { mawb: '176-12345675'.replace('-', ''), kind: 'mawb', dest_country: 'India', box_start: 'D1', carrier: undefined }, awbs: ['A1'], pieces: { A1: [1, 2] } });
    assert.match(p.title, /1 shipments, 2 boxes, 300 of 399 kg/);
    const calls = fake(HO, {
        '/rest/v1/consolidations?id=eq.11': () => [{ id: 11, mawb: '17612345675', kind: 'mawb', closed: false, box_start: 'D1' }],
        '/rest/v1/consolidations': (u, o, b, m) => m === 'POST' ? [{ id: 11, ...b }] : undefined,
        'rpc/consolidation_add': (u, o, b) => { assert.deepEqual(b.p_pieces, { A1: [1, 2] }); return 1; },
        'rpc/consolidation_number_boxes': () => 2
    });
    const out = await runProposal({ kind: 'load_plan', payload: p.payload }, session, 'Bearer t');
    assert.equal(out.ok, true, out.message);
    assert.match(out.message, /17612345675 created with 1 shipments, 2 boxes numbered/);
    assert.ok(calls.some(c => c.url.includes('audit_log') && c.body?.route === 'consolidation'));
});

test('Al-Farha Online order saved from the booking page: the service is kept, and what staff chose about payment counts', async () => {
    const mk = () => fake(STAFF, {
        'branches?': () => BRANCH, 'rpc/import_booking': () => ({ result: 'created', awb: '31216416' }),
        'bookings?awb=eq.31216416': (u, o, b, m) => m === 'PATCH' ? [] : [{ id: 'b3' }], 'bookings?or=': () => [], 'invoices?awb=': () => [],
        'rpc/invoice_create': () => ({ id: 9, invoice_no: 'INV-9' })
    });
    const body = (method, pay_status) => ({ action: 'create', source: 'alfarhaonline', awb: '31216416', external_ref: '31216416', raw: {}, pay_status,
        fields: { shipper: 'Ravi', consignee: 'Anu', dest_country: 'India', cargo_type_code: '2', service_type: 'Door to Door', amount: 20, payment_method: method } });
    let calls = mk(), r = await call(bookings, 'POST', body('cash', 'full'));
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.ok(calls.some(c => c.body?.service_type === 'Door to Door' && Object.keys(c.body).length === 1));
    assert.equal(calls.find(c => c.url.includes('rpc/invoice_create')).body.p_pay_method, 'cash');
    calls = mk(); r = await call(bookings, 'POST', body('unpaid', 'unpaid'));
    assert.equal(calls.find(c => c.url.includes('rpc/invoice_create')).body.p_pay_method, 'credit');
});
