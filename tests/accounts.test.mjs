// Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert';
import { pickCard, priceFor } from '../api/_lib/accounts.js';
import accounts from '../api/_routes/accounts.js';
import bookings from '../api/_routes/bookings.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';

function fake(employee, routes = {}) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u));
        const body = opts.body ? JSON.parse(opts.body) : undefined;
        calls.push({ url, opts, body });
        const json = (b, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => b, text: async () => JSON.stringify(b) });
        if (url.includes('/auth/v1/user')) return json({ id: 'u1', email: 'a@b.c' });
        if (url.includes('/rest/v1/employees?id=eq.u1')) return json([employee]);
        for (const [part, fn] of Object.entries(routes)) if (url.includes(part)) { const out = fn(url, opts, body); return out?.__fail ? json(out.__fail, false) : json(out); }
        return json([]);
    };
    return calls;
}
const res = () => ({ code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
const req = (method, { query = {}, body } = {}) => ({ method, query, body, headers: { authorization: 'Bearer t' } });
const STAFF = { id: 'u1', role: 'staff', branch: 'ALFSLL', full_name: 'Ali' };
const MGR = { id: 'u1', role: 'branch_manager', branch: 'ALFSLL', full_name: 'Mgr' };
const ADMIN = { id: 'u1', role: 'super_admin', branch: null, full_name: 'Boss' };

test('pricing: most specific card wins', () => {
    const cards = [
        { id: 1, dest_country_code: '*', cargo_type_code: '*', method: 'per_kg', rate: 1 },
        { id: 2, dest_country_code: 'IN', cargo_type_code: '*', method: 'per_kg', rate: 2 },
        { id: 3, dest_country_code: 'IN', cargo_type_code: '1', method: 'per_kg', rate: 3 },
        { id: 4, dest_country_code: 'NP', cargo_type_code: '1', method: 'per_kg', rate: 4, active: false }
    ];
    assert.equal(pickCard(cards, { dest: 'in', cargo: '1' }).id, 3);
    assert.equal(pickCard(cards, { dest: 'IN', cargo: '2' }).id, 2);
    assert.equal(pickCard(cards, { dest: 'NP', cargo: '1' }).id, 1);   // inactive skipped
    assert.equal(pickCard([], { dest: 'IN' }), null);
});

test('pricing: per kg, package, box, bands, minimum', () => {
    assert.deepEqual(priceFor({ method: 'per_kg', rate: 1.8, min_charge: 5, currency: 'OMR' }, { kg: 12 }).amount, 21.6);
    assert.equal(priceFor({ method: 'per_kg', rate: 1.8, min_charge: 5 }, { kg: 2 }).amount, 5);
    assert.equal(priceFor({ method: 'per_kg', rate: 1.8, min_charge: 5 }, { kg: 2 }).detail, 'minimum charge');
    assert.equal(priceFor({ method: 'per_package', rate: 3 }, { pieces: 4 }).amount, 12);
    assert.equal(priceFor({ method: 'per_box', rate: 7.5 }, { boxes: 2 }).amount, 15);
    const band = { method: 'vol_band', bands: [{ upto: 20, price: 25 }, { upto: 10, price: 15 }], extra_per_kg: 1.2 };
    assert.equal(priceFor(band, { kg: 8 }).amount, 15);
    assert.equal(priceFor(band, { kg: 10 }).amount, 15);
    assert.equal(priceFor(band, { kg: 10.5 }).amount, 25);
    assert.equal(priceFor(band, { kg: 23 }).amount, 28.6);
});

test('accounts: staff may only get a quote, for their own branch', async () => {
    const calls = fake(STAFF, { '/rest/v1/rate_cards': () => [{ id: 9, dest_country_code: 'IN', cargo_type_code: '*', method: 'per_kg', rate: 2, min_charge: 0, currency: 'OMR' }] });
    let r = res();
    await accounts(req('GET', { query: { view: 'quote', branch: 'ALFMCT', dest: 'IN', cargo: '1', kg: '10' } }), r);
    assert.equal(r.body.quote.amount, 20);
    assert.ok(calls.find(c => c.url.includes('rate_cards')).url.includes('branch_codes=cs.{ALFSLL}'));
    r = res();
    await accounts(req('GET', { query: { view: 'invoices' } }), r);
    assert.equal(r.code, 403);
});

test('accounts: branch manager is fixed to own branch and cannot see the ledger', async () => {
    const calls = fake(MGR);
    let r = res();
    await accounts(req('GET', { query: { view: 'invoices', branch: 'ALFKNR' } }), r);
    assert.ok(calls.find(c => c.url.includes('/rest/v1/invoices')).url.includes('branch_code=eq.ALFSLL'));
    r = res();
    await accounts(req('GET', { query: { view: 'ledger' } }), r);
    assert.equal(r.code, 403);
    r = res();
    await accounts(req('POST', { body: { action: 'journal', lines: [] } }), r);
    assert.equal(r.code, 403);
});

test('accounts: cannot pay or void another branch\'s documents', async () => {
    fake(MGR, { '/rest/v1/invoices?id=eq.5': () => [{ id: 5, branch_code: 'ALFKNR' }], '/rest/v1/payments?id=eq.6': () => [{ id: 6, branch_code: 'ALFKNR' }] });
    let r = res();
    await accounts(req('POST', { body: { action: 'payment', invoice_id: 5, amount: 1, method: 'cash' } }), r);
    assert.equal(r.code, 403);
    r = res();
    await accounts(req('POST', { body: { action: 'payment_void', id: 6, reason: 'x' } }), r);
    assert.equal(r.code, 403);
});

test('accounts: manual invoice uses branch currency + tax; payment method mapped', async () => {
    const calls = fake(MGR, {
        '/rest/v1/branches?branch_code=eq.ALFSLL': () => [{ branch_code: 'ALFSLL', currency: 'OMR', tax_rate: 0 }],
        'rpc/invoice_create': () => ({ id: 1, invoice_no: 'INV-ALFSLL-000001', total: 3 })
    });
    const r = res();
    await accounts(req('POST', { body: { action: 'invoice', branch: 'ALFKNR', pay_method: 'bank_transfer', lines: [{ description: 'Packing', qty: 2, rate: 1.5 }, { description: 'empty', rate: 0 }] } }), r);
    assert.equal(r.body.invoice_no, 'INV-ALFSLL-000001');
    const rpc = calls.find(c => c.url.includes('invoice_create')).body;
    assert.deepEqual([rpc.p_branch, rpc.p_currency, rpc.p_tax_rate, rpc.p_pay_method, rpc.p_lines.length], ['ALFSLL', 'OMR', 0, 'bank', 1]);
});

test('accounts: rate card validation', async () => {
    fake(ADMIN, { '/rest/v1/branches?branch_code=eq.ALFSLL': () => [{ branch_code: 'ALFSLL', currency: 'OMR' }] });
    let r = res();
    await accounts(req('POST', { body: { action: 'rate_save', branch_code: 'ALFSLL', method: 'vol_band', bands: [] } }), r);
    assert.match(r.body.error, /weight band/);
    r = res();
    await accounts(req('POST', { body: { action: 'rate_save', branch_code: 'ALFSLL', method: 'per_kg', rate: 1, dest_country_code: 'IND' } }), r);
    assert.match(r.body.error, /2-letter/);
    r = res();
    await accounts(req('POST', { body: { action: 'rate_save', method: 'per_kg', rate: 1 } }), r);
    assert.match(r.body.error, /Choose the branch/);
});

test('booking create: counter booking with a charge gets an invoice; an Al-Farha Online order too, unpaid', async () => {
    const BR = { '/rest/v1/branches?branch_code': () => [{ branch_code: 'ALFSLL', branch_name: 'Salalah', location: 'Salalah', currency: 'OMR', tax_rate: 0 }] };
    let calls = fake(STAFF, {
        ...BR,
        'rpc/next_booking_ref': () => '311000009',
        'rpc/import_booking': (u, o, b) => ({ result: 'imported', awb: b.p_row.awb }),
        '/rest/v1/bookings?awb=eq.311000009': () => [{ id: 'b-uuid' }],
        'rpc/invoice_create': () => ({ id: 3, invoice_no: 'INV-ALFSLL-000003', payment: { receipt_no: 'RCT-ALFSLL-000002' } })
    });
    let r = res();
    await bookings(req('POST', { body: { action: 'create', auto_ref: true, fields: { shipper: 'A', shipper_phone: '+968 9', consignee: 'B', dest_country_code: 'IN', dest_country: 'India', cargo_type_code: '1', amount: '21.6', payment_method: 'card', chargeable_weight: 12 } } }), r);
    assert.equal(r.body.invoice.invoice_no, 'INV-ALFSLL-000003');
    const inv = calls.find(c => c.url.includes('invoice_create')).body;
    assert.deepEqual([inv.p_booking_id, inv.p_pay_method, inv.p_currency, inv.p_lines[0].rate, inv.p_customer_phone], ['b-uuid', 'card', 'OMR', 21.6, '+968 9']);
    assert.match(inv.p_lines[0].description, /Freight 311000009 to India · 12 kg/);

    // an Al-Farha Online order with a charge: an invoice too (since 2026-11-30), unpaid — their API sends no payment
    calls = fake(STAFF, { ...BR, 'rpc/import_booking': () => ({ result: 'imported', awb: 'X1' }), 'rpc/invoice_create': () => ({ id: 4, invoice_no: 'INV-ALFSLL-000004', payment: null }) });
    r = res();
    await bookings(req('POST', { body: { action: 'create', source: 'alfarhaonline', awb: 'X1', raw: { sender_id: '115484317' }, fields: { shipper: 'A', consignee: 'B', amount: '9' } } }), r);
    assert.equal(r.body.invoice.invoice_no, 'INV-ALFSLL-000004');
    assert.equal(calls.find(c => c.url.includes('invoice_create')).body.p_pay_method, 'credit');
    assert.equal(calls.find(c => c.url.includes('rpc/import_booking')).body.p_row.shipper_id_no, '115484317');   // the shipper ID from the order
});

test('booking create: invoice failure does not lose the booking', async () => {
    fake(STAFF, {
        '/rest/v1/branches?branch_code': () => [{ branch_code: 'ALFSLL', currency: 'OMR' }],
        'rpc/import_booking': () => ({ result: 'imported', awb: 'M1' }),
        'rpc/invoice_create': () => ({ __fail: { message: 'The invoice total must be above zero.' } })
    });
    const r = res();
    await bookings(req('POST', { body: { action: 'create', awb: 'M1', fields: { shipper: 'A', consignee: 'B', amount: '5' } } }), r);
    assert.equal(r.body.result, 'imported');
    assert.match(r.body.invoice_error, /above zero/);
});

import { quoteShipment, fitSize, cleanLines } from '../api/_lib/accounts.js';

test('pricing: electronics priced on their own card, general boxes on the general card', () => {
    const cards = [
        { dest_country_code: 'IN', cargo_type_code: '*', commodity: '*', method: 'per_kg', rate: 1.8, currency: 'OMR' },
        { dest_country_code: 'IN', cargo_type_code: '*', commodity: 'ELEC', method: 'per_kg', rate: 2.5, currency: 'OMR' }
    ];
    const q = quoteShipment(cards, { dest: 'IN', cargo: '1', boxes: [{ weight: 10, commodity: 'GEN' }, { weight: 4, commodity: 'ELEC' }, { weight: 2, commodity: 'GEN' }], commodityNames: { ELEC: 'Electronics' } });
    assert.deepEqual(q.lines.map(l => [l.commodity, l.amount]), [['GEN', 21.6], ['ELEC', 10]]);
    assert.equal(q.amount, 31.6);
    assert.match(q.lines[1].description, /Electronics/);
    // no electronics card → falls back to the general card
    const g = quoteShipment([cards[0]], { dest: 'IN', boxes: [{ weight: 5, commodity: 'ELEC' }] });
    assert.equal(g.amount, 9);
    // nothing for the route
    assert.deepEqual(quoteShipment([], { dest: 'IN', boxes: [{ weight: 5 }] }).missing, ['General']);
});

test('pricing: per CBM and by box size', () => {
    const cbm = quoteShipment([{ dest_country_code: '*', cargo_type_code: '*', method: 'per_cbm', rate: 120, currency: 'OMR' }],
        { dest: 'IN', boxes: [{ weight: 30, l: 100, w: 50, h: 50 }, { weight: 10, l: 50, w: 50, h: 40 }] });
    assert.equal(cbm.amount, 120 * 0.35);
    const sizes = [{ name: 'Small', l: 40, w: 30, h: 30, price: 8 }, { name: 'Large', l: 80, w: 60, h: 60, price: 25 }, { name: 'Medium', l: 60, w: 40, h: 40, price: 15 }];
    assert.equal(fitSize(sizes, { l: 30, w: 40, h: 25 }).name, 'Small');        // rotated still fits
    assert.equal(fitSize(sizes, { l: 55, w: 45, h: 30 }).name, 'Large');        // 45 > 40 → not medium
    assert.equal(fitSize(sizes, { l: 90, w: 10, h: 10 }), null);
    const q = quoteShipment([{ dest_country_code: '*', cargo_type_code: '*', method: 'box_size', sizes, currency: 'OMR' }],
        { dest: 'IN', boxes: [{ l: 30, w: 30, h: 30, weight: 5 }, { l: 50, w: 40, h: 40, weight: 9 }, { l: 120, w: 50, h: 50, weight: 20 }] });
    assert.equal(q.amount, 23);
    assert.equal(q.unmatched, 1);
    assert.match(q.lines[0].description, /1 × Small, 1 × Medium/);
});

test('invoice lines are cleaned: unknown kinds become freight, zero lines dropped', () => {
    const l = cleanLines([{ kind: 'material', product_id: '7', qty: '2', rate: '1.25' }, { kind: 'hack', rate: 3 }, { kind: 'charge', rate: 0 }]);
    assert.deepEqual(l.map(x => [x.kind, x.product_id, x.qty, x.rate]), [['material', 7, 2, 1.25], ['freight', null, 1, 3]]);
});

test('accounts: purchase + stock count go to the RPCs with the branch currency', async () => {
    const calls = fake(MGR, {
        '/rest/v1/branches?branch_code=eq.ALFSLL': () => [{ branch_code: 'ALFSLL', currency: 'OMR' }],
        'rpc/purchase_create': () => ({ id: 1, purchase_no: 'PUR-ALFSLL-000001', total: 60 }),
        'rpc/stock_count': () => ({ difference: -2, value: 1 })
    });
    let r = res();
    await accounts(req('POST', { body: { action: 'purchase', branch: 'ALFKNR', supplier_id: 3, pay_method: 'credit', lines: [{ product_id: 1, qty: 100, unit_cost: 0.4 }, { qty: 0 }] } }), r);
    assert.equal(r.body.purchase_no, 'PUR-ALFSLL-000001');
    const p = calls.find(c => c.url.includes('purchase_create')).body;
    assert.deepEqual([p.p_branch, p.p_currency, p.p_pay_method, p.p_lines.length, p.p_supplier_id], ['ALFSLL', 'OMR', 'credit', 1, 3]);
    r = res();
    await accounts(req('POST', { body: { action: 'stock_count', product_id: 1, counted: 95 } }), r);
    assert.equal(r.body.difference, -2);
});

test('accounts: commodities are admin-only; box-size cards need sizes', async () => {
    fake(MGR);
    let r = res();
    await accounts(req('POST', { body: { action: 'commodity_save', code: 'PERF', name: 'Perfume' } }), r);
    assert.equal(r.code, 403);
    fake(ADMIN, { '/rest/v1/branches?branch_code=eq.ALFSLL': () => [{ branch_code: 'ALFSLL', currency: 'OMR' }] });
    r = res();
    await accounts(req('POST', { body: { action: 'rate_save', branch_code: 'ALFSLL', method: 'box_size', sizes: [{ name: 'S', l: 0 }] } }), r);
    assert.match(r.body.error, /box size/);
});

import { matchCharge } from '../api/_lib/accounts.js';

test('documents slab: first 0.5 kg + each extra 0.5 kg, actual weight only', () => {
    const doc = { dest_country_code: '*', cargo_type_code: '*', commodity: 'DOC', method: 'doc_slab', slab: { base_kg: 0.5, base_price: 5, step_kg: 0.5, step_price: 2 }, currency: 'OMR' };
    const gen = { dest_country_code: '*', cargo_type_code: '*', commodity: '*', method: 'per_kg', rate: 1.8, currency: 'OMR' };
    const p = (kg) => priceFor(doc, { kg: 99, actualKg: kg }).amount;
    assert.deepEqual([p(0.3), p(0.5), p(0.6), p(1.0), p(1.2)], [5, 5, 7, 7, 9]);
    // envelope with big dimensions: volumetric is ignored for documents, not for parcels
    const q = quoteShipment([doc, gen], { dest: 'IN', boxes: [{ weight: 0.4, l: 40, w: 30, h: 5, commodity: 'DOC' }, { weight: 3, l: 40, w: 40, h: 40, commodity: 'GEN' }], commodityNames: { DOC: 'Documents' } });
    assert.deepEqual(q.lines.map(l => [l.commodity, l.amount]), [['DOC', 5], ['GEN', 23.04]]);
});

test('extra charges: price by cargo type, most specific wins, missing = not applicable', () => {
    const items = [
        { name: 'Handling', basis: 'per_box', price: 2, cargo_type_code: '1', dest_country_code: '*' },
        { name: 'Handling', basis: 'per_box', price: 2.5, cargo_type_code: '2', dest_country_code: '*' },
        { name: 'Handling', basis: 'per_box', price: 3, cargo_type_code: '2', dest_country_code: 'NP' },
        { name: 'Insurance', basis: 'per_shipment', price: 1, cargo_type_code: '1', dest_country_code: '*' }
    ];
    assert.equal(matchCharge(items, { name: 'Handling', cargo: '1', dest: 'IN' }).price, 2);
    assert.equal(matchCharge(items, { name: 'Handling', cargo: '2', dest: 'IN' }).price, 2.5);
    assert.equal(matchCharge(items, { name: 'Handling', cargo: '2', dest: 'np' }).price, 3);
    assert.equal(matchCharge(items, { name: 'Insurance', cargo: '2', dest: 'IN' }), null);
});

test('rates: one rate for several branches, same currency only, shared ones changed by admins only', async () => {
    const B = { ALFSLL: 'OMR', ALFSNY: 'OMR', NVEXKN: 'INR' };
    const branches = (url) => { const c = /branch_code=eq\.(\w+)/.exec(url)?.[1]; return B[c] ? [{ branch_code: c, currency: B[c] }] : []; };
    const body = { action: 'rate_save', branch_codes: ['alfsll', 'ALFSNY', 'ALFSLL'], method: 'per_kg', rate: 1.5, dest_country_code: 'IN' };
    let calls = fake(ADMIN, { '/rest/v1/branches?branch_code': branches }), r = res();
    await accounts(req('POST', { body }), r);
    assert.equal(r.body.success, true);
    const row = calls.find(c => c.url.includes('/rest/v1/rate_cards') && c.opts.method === 'POST').body;
    assert.deepEqual([row.branch_code, row.branch_codes, row.currency], ['ALFSLL', ['ALFSLL', 'ALFSNY'], 'OMR']);
    r = res();
    await accounts(req('POST', { body: { ...body, branch_codes: ['ALFSLL', 'NVEXKN'] } }), r);
    assert.match(r.body.error, /different currencies/);
    // a branch that already has its own rate for this: said by name
    fake(ADMIN, { '/rest/v1/branches?branch_code': branches, '/rest/v1/rate_cards': () => ({ __fail: { message: 'duplicate rate for ALFSNY' } }) }); r = res();
    await accounts(req('POST', { body }), r);
    assert.match(r.body.error, /^ALFSNY already has a rate card/);
    // a branch manager: always the own branch, and never a shared rate
    calls = fake(MGR, { '/rest/v1/branches?branch_code': branches }); r = res();
    await accounts(req('POST', { body }), r);
    assert.deepEqual(calls.find(c => c.url.includes('/rest/v1/rate_cards') && c.opts.method === 'POST').body.branch_codes, ['ALFSLL']);
    for (const action of ['rate_save', 'rate_delete', 'charge_delete', 'package_delete']) {
        calls = fake(MGR, { '/rest/v1/branches?branch_code': branches, '&select=id,branch_code,branch_codes': () => [{ id: 4, branch_code: 'ALFSLL', branch_codes: ['ALFSLL', 'ALFSNY'] }] }); r = res();
        await accounts(req('POST', { body: { ...body, action, id: 4 } }), r);
        assert.equal(r.code, 403, action);
        assert.ok(!calls.some(c => /rate_cards|charge_items|package_rates/.test(c.url) && ['PATCH', 'DELETE'].includes(c.opts.method)), action);
    }
});

test('quote: contents without a rate are named, so the form gives them an empty freight line', () => {
    const out = quoteShipment([{ dest_country_code: 'IN', cargo_type_code: '*', commodity: 'ELEC', method: 'per_kg', rate: 2, currency: 'OMR' }], { dest: 'IN', cargo: '1', boxes: [{ weight: 5, commodity: 'ELEC' }, { weight: 3, commodity: 'GEN' }] });
    assert.deepEqual([out.amount, out.missing_codes], [10, ['GEN']]);
});

test('accounts: charge saved with cargo / destination / auto; doc slab needs its first slab', async () => {
    const calls = fake(ADMIN, { '/rest/v1/branches?branch_code=eq.ALFSLL': () => [{ branch_code: 'ALFSLL', currency: 'OMR' }] });
    let r = res();
    await accounts(req('POST', { body: { action: 'charge_save', branch_code: 'ALFSLL', name: 'Handling', basis: 'per_box', price: '2.5', cargo_type_code: '2', dest_country_code: 'xx1', auto_add: true } }), r);
    assert.equal(r.body.success, true);
    const row = calls.find(c => c.url.includes('/rest/v1/charge_items') && c.opts.method === 'POST').body;
    assert.deepEqual([row.cargo_type_code, row.dest_country_code, row.auto_add, row.price], ['2', '*', true, 2.5]);
    r = res();
    await accounts(req('POST', { body: { action: 'rate_save', branch_code: 'ALFSLL', method: 'doc_slab', slab: { base_kg: '', base_price: '' } } }), r);
    assert.match(r.body.error, /first slab/);
});

// ---------- Close today's cash: daybook, notes and coins, WhatsApp report ----------
import { buildDaybook, countDenominations, invoiceSplit, mergeDaybooks, mergeClosings } from '../api/_lib/daybook.js';
import { cashReport, cashReportHtml } from '../web/src/lib/cashReport.ts';

const L = (a, dr, cr = 0) => ({ account_code: a, debit: dr, credit: cr });
const DAY = { opening: 15, cash_in: 34.75, cash_out: 8.5, expected: 41.25, last_closed: '2026-11-30' };
const ENTRIES = [
    { source: 'payment', source_id: 1, created_at: '2026-12-01T05:10:00Z', journal_lines: [L('1000', 21.6), L('1100', 0, 21.6)] },
    { source: 'payment', source_id: 2, created_at: '2026-12-01T06:40:00Z', journal_lines: [L('1010', 20), L('1100', 0, 20)] },
    { source: 'expense', source_id: 7, created_at: '2026-12-01T08:05:00Z', memo: 'EXP-1', journal_lines: [L('5300', 8.5), L('1000', 0, 8.5)] },
    { source: 'payment', source_id: 3, created_at: '2026-12-01T10:20:00Z', journal_lines: [L('1000', 13.15), L('1100', 0, 13.15)] }];
const REFS = {
    payments: { 1: { receipt_no: 'RCT-1', invoice_id: 98 }, 2: { receipt_no: 'RCT-2', invoice_id: 97 }, 3: { receipt_no: 'RCT-3', invoice_id: 101 } },
    invoices: { 98: { lines: [{ kind: 'freight', amount: 18 }, { kind: 'material', amount: 3.6 }] }, 97: { lines: [{ kind: 'freight', amount: 48 }] }, 101: { lines: [{ kind: 'material', qty: 1, rate: 13.15 }] } },
    expenses: { 7: { expense_no: 'EXP-1', account_name: 'Fuel', paid_to: 'Shell' } } };

test('daybook: receipts split into cargo and packing, card apart from the drawer, cash out grouped', () => {
    assert.deepEqual(invoiceSplit({ lines: [] }), { cargo: 1, materials: 0 });
    // a carton on a cargo invoice is cargo (074); an invoice of materials alone is packing
    assert.deepEqual(invoiceSplit(REFS.invoices[98]), { cargo: 1, materials: 0 });
    assert.deepEqual(invoiceSplit(REFS.invoices[101]), { cargo: 0, materials: 1 });
    const b = buildDaybook(DAY, ENTRIES, REFS);
    assert.equal(b.receipts.length, 3);
    assert.deepEqual(b.received.cash, { amount: 34.75, cargo: 21.6, materials: 13.15, count: 2 });
    assert.equal(b.received.card.amount, 20);
    assert.equal(b.cash_out_total, 8.5);
    assert.deepEqual(b.cash_out_groups, { Expenses: 8.5 });
    assert.equal(b.cash_out[0].detail, 'Fuel · Shell');
    assert.equal(b.opening + b.received.cash.amount + b.other_in_total - b.cash_out_total, b.expected);
});

test('notes and coins: only known notes, whole counts, total to the baisa', () => {
    assert.deepEqual(countDenominations('OMR', { 20: 2, 1: '1', '0.1': 2, 0.005: 1, 7: 3, 5: -1 }), { counts: { 20: 2, 1: 1, '0.1': 2, '0.005': 1 }, total: 41.205 });
    assert.equal(countDenominations('OMR', {}), null);
    assert.equal(countDenominations('XYZ', { 1: 1 }), null);
});

test('cash_close: the note / coin count is saved and its total is the counted cash', async () => {
    let sent;
    fake(MGR, { 'rpc/cash_close_all': (u, o, b) => { sent = b; return { id: 1, difference: 0 }; }, 'branches?': () => [{ branch_code: 'ALFSLL', currency: 'OMR' }] });
    const r = res();
    await accounts(req('POST', { body: { action: 'cash_close', branch: 'ALFSLL', currency: 'OMR', date: '2026-12-01', counted: '999', denominations: { 20: 2, 1: 1, 0.25: 1 } } }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.equal(sent.p_counted, 41);
    assert.deepEqual(sent.p_denominations, { 20: 2, 1: 1 });
});

test('cash_reopen: only an admin can reopen a closing; the branch, day and name go to cash_reopen', async () => {
    let sent = null;
    const routes = { 'rpc/cash_reopen': (u, o, b) => { sent = b; return { reopened: 2, date: b.p_date, difference_undone: -269.9 }; }, 'branches?': (u) => u.includes('main_office') ? [{ branch_code: 'ALFHO' }] : [{ branch_code: 'ALFSLL', currency: 'OMR' }] };
    fake(MGR, routes);
    let r = res();
    await accounts(req('POST', { body: { action: 'cash_reopen', branch: 'ALFSLL', currency: 'OMR', date: '2026-12-04' } }), r);
    assert.equal(r.code, 403);
    assert.equal(sent, null);
    fake(ADMIN, routes);
    r = res();
    await accounts(req('POST', { body: { action: 'cash_reopen', branch: 'ALFSLL', currency: 'OMR', date: 'today' } }), r);
    assert.equal(r.code, 400);
    r = res();
    await accounts(req('POST', { body: { action: 'cash_reopen', branch: 'ALFSLL', currency: 'OMR', date: '2026-12-04' } }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepEqual(sent, { p_branch: 'ALFSLL', p_currency: 'OMR', p_date: '2026-12-04', p_user_name: 'Boss' });
    assert.equal(r.body.reopened, 2);
});

test('cash report: separate or combined cargo / packing, counted, difference, notes and coins', () => {
    const daybook = buildDaybook(DAY, ENTRIES, REFS);
    const closing = { counted: 41, difference: -0.25, notes: 'short coin', closed_by_name: 'Ali', denominations: { 20: 2, 1: 1 } };
    const split = cashReport({ branch: 'Salalah HQ', date: '2026-12-01', currency: 'OMR', daybook, closing, split: true });
    assert.match(split, /Opening balance +15\.000\nCargo received +21\.600\nPacking received +13\.150\nPaid out +-8\.500\n-+\nShould be +41\.250\nCounted +41\.000\nDifference +-0\.250/);
    assert.match(split, /\*Cash is short by 0\.250\*/);
    assert.match(split, /Expenses +8\.500/);
    assert.match(split, /Card +20\.000/);
    assert.match(split, /20 x 2 +40\.000/);
    assert.match(split, /Note: short coin/);
    // every amount ends in the same place, and no line is too long for a phone
    const blocks = [...split.matchAll(/```([^`]+)```/g)].flatMap(m => m[1].split('\n'));
    assert.ok(blocks.length > 10 && blocks.every(l => l.startsWith('  ') && !/\d$/.test(l) || l.length === 27), blocks.join('\n'));
    const long = cashReport({ branch: 'X', date: '2026-12-01', currency: 'OMR', daybook: { ...daybook, cash_out_groups: { 'Paid to suppliers and agents': 12345.678 } }, closing: null, split: true });
    assert.match(long, /Paid to suppliers and agents\n {17}12,345\.678/);
    assert.match(long, /\*Not closed yet\*/);
    assert.match(cashReportHtml({ branch: '<b>', date: '2026-12-01', currency: 'OMR', daybook, closing, split: true }), /&lt;b&gt;[\s\S]*Should be<\/span><span class="n">41\.250/);
    assert.match(split, /Closed by Ali/);
    const combined = cashReport({ branch: 'Salalah HQ', date: '2026-12-01', currency: 'OMR', daybook, closing, split: false });
    assert.doesNotMatch(combined, /Packing/);
    assert.match(combined, /Cash received +34\.750/);
});

test('packing materials drawer: only where the branch keeps one; the cash drawer keeps the cargo part', () => {
    // the branch keeps packing materials cash apart: each cash receipt's packing part moved 1000 → 1001 (045 trigger)
    const MOVES = [...ENTRIES,
        { source: 'payment', source_id: 1, created_at: '2026-12-01T05:10:01Z', journal_lines: [L('1001', 3.6), L('1000', 0, 3.6)] },
        { source: 'payment', source_id: 3, created_at: '2026-12-01T10:20:01Z', journal_lines: [L('1001', 13.15), L('1000', 0, 13.15)] }];
    const cash = buildDaybook({ ...DAY, expected: 24.5 }, MOVES, REFS);
    assert.deepEqual(cash.received.cash, { amount: 18, cargo: 18, materials: 16.75, count: 2, moved: 16.75 });
    assert.equal(cash.cash_out_total, 8.5);                 // the move is not cash paid out
    assert.equal(cash.received.all.amount, 54.75);
    assert.equal(cash.opening + cash.received.cash.amount - cash.cash_out_total, cash.expected);
    const m = buildDaybook({ opening: 0, expected: 16.75 }, MOVES, REFS, 'materials');
    assert.deepEqual(m.receipts.map(x => [x.ref, x.amount]), [['RCT-1', 3.6], ['RCT-3', 13.15]]);
    assert.deepEqual([m.received.cash.amount, m.cash_out_total, m.other_in_total, m.drawer], [16.75, 0, 0, 'materials']);
    const rc = cashReport({ branch: 'Main Office', date: '2026-12-01', currency: 'OMR', daybook: cash, closing: null, split: true });
    assert.match(rc, /Cargo received +18\.000[\s\S]*Packing materials cash 16\.750 is in its own drawer/);
    const rm = cashReport({ branch: 'Main Office', date: '2026-12-01', currency: 'OMR', daybook: m, closing: null, split: true });
    assert.match(rm, /Packing materials cash closing/);
    assert.match(rm, /Packing sold +16\.750/);
    assert.doesNotMatch(rm, /Card/);
    // a branch without the second drawer: nothing moved, the whole receipt stays in cash (the tests above)
    assert.equal(buildDaybook(DAY, ENTRIES, REFS, 'materials').receipts.length, 0);
});

// ---------- card / transfer receipts into a chosen company bank ----------
import { pickPayAccount } from '../api/_lib/accounts.js';
const BANKS = [{ account_code: '1021', name: 'BANK MUSCAT', pos: false, main_office: true }, { account_code: '1022', name: 'NBO', pos: true, main_office: true }];

test('bank choice: card only on a bank with a card machine; staff must choose; Al-Farha Online keeps the old lines', () => {
    assert.equal(pickPayAccount(BANKS, 'cash', '1022'), null);
    assert.equal(pickPayAccount(BANKS, 'card', '1022'), '1022');
    assert.throws(() => pickPayAccount(BANKS, 'card', '1021'), /no card machine/);
    assert.throws(() => pickPayAccount(BANKS, 'card', ''), /card machine/);
    assert.equal(pickPayAccount(BANKS, 'bank_transfer', '1021'), '1021');
    assert.throws(() => pickPayAccount(BANKS, 'bank', ''), /which bank/);
    assert.equal(pickPayAccount(BANKS, 'bank', '', false), null);
    assert.equal(pickPayAccount([], 'card', ''), null);      // no banks set up yet
});

test('invoice / payment: the chosen bank goes to the database; a missing one is refused', async () => {
    let sent;
    fake(MGR, { 'rpc/receive_accounts': () => BANKS, 'rpc/invoice_create': (u, o, b) => { sent = b; return { id: 1 }; },
        'branches?': () => [{ branch_code: 'ALFSLL', currency: 'OMR', tax_rate: 0 }] });
    let r = res();
    await accounts(req('POST', { body: { action: 'invoice', branch: 'ALFSLL', pay_method: 'card', pay_account: '1022', lines: [{ kind: 'freight', qty: 1, rate: 5 }] } }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.equal(sent.p_pay_account, '1022');
    r = res();
    await accounts(req('POST', { body: { action: 'invoice', branch: 'ALFSLL', pay_method: 'card', lines: [{ kind: 'freight', qty: 1, rate: 5 }] } }), r);
    assert.equal(r.code, 400); assert.match(r.body.error, /card machine/);
});

test('daybook: a card receipt into a Main Office bank shows at the branch with the bank name', () => {
    const b = buildDaybook({ opening: 0, expected: 0 }, [
        { source: 'payment', source_id: 9, created_at: '2026-12-01T09:00:00Z', journal_lines: [L('2060', 12), L('1100', 0, 12)] }],
        { payments: { 9: { receipt_no: 'RCT-9', method: 'card', bank: 'NBO' } } });
    assert.deepEqual(b.receipts.map(x => [x.method, x.bank, x.amount]), [['card', 'NBO', 12]]);
    assert.deepEqual(b.by_bank, [{ method: 'card', bank: 'NBO', amount: 12, count: 1 }]);
    assert.equal(b.received.cash.amount, 0);
    const text = cashReport({ branch: 'X', date: '2026-12-01', currency: 'OMR', daybook: b, closing: null, split: false });
    assert.match(text, /Card +12\.000\n {2}NBO/);
});

// ---------- round-off, branch selling price, Main Office daybook ----------
test('payment: round-off goes to payment_record_round; without it the plain receipt', async () => {
    const sent = [];
    fake(MGR, { 'invoices?id=eq.5': () => [{ id: 5, branch_code: 'ALFSLL' }], 'rpc/payment_record': (u, o, b) => { sent.push([u.split('rpc/')[1], b]); return { id: 1, receipt_no: 'R1', round_off: 0.14 }; } });
    let r = res();
    await accounts(req('POST', { body: { action: 'payment', invoice_id: 5, amount: 21.5, method: 'cash', round_off: true } }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    r = res();
    await accounts(req('POST', { body: { action: 'payment', invoice_id: 5, amount: 21.5, method: 'cash' } }), r);
    assert.deepEqual(sent.map(s => s[0]), ['payment_record_round', 'payment_record']);
    assert.equal(sent[0][1].p_amount, 21.5);
    assert.equal(sent[0][1].p_big, undefined);              // a normal round-off keeps the small-difference limit
    // a big difference, confirmed on screen: the database is told so
    r = res();
    await accounts(req('POST', { body: { action: 'payment', invoice_id: 5, amount: 15, method: 'cash', round_off: true, round_off_big: true } }), r);
    assert.equal(sent[2][1].p_big, true);
    // "big" alone (no round-off) changes nothing
    r = res();
    await accounts(req('POST', { body: { action: 'payment', invoice_id: 5, amount: 15, method: 'cash', round_off_big: true } }), r);
    assert.deepEqual([sent[3][0], sent[3][1].p_big], ['payment_record', undefined]);
});

test('branch price: a branch manager sets only their own selling price', async () => {
    let up;
    const calls = fake(MGR, { 'products?id=eq.3': () => [{ id: 3 }], 'branch_products?on_conflict': (u, o, b) => { up = b; return []; } });
    const r = res();
    await accounts(req('POST', { body: { action: 'branch_price', branch_code: 'ALFSLL', product_id: 3, sell_price: '1.250', reorder_level: '5' } }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepEqual(up, { branch_code: 'ALFSLL', product_id: 3, sell_price: 1.25, reorder_level: 5 });
    assert.ok(!calls.some(c => c.url.includes('/products?') && c.opts.method === 'PATCH'));   // the shared item is not touched
    const bad = res();
    await accounts(req('POST', { body: { action: 'branch_price', branch_code: 'ALFSLL', product_id: 3, sell_price: '-1' } }), bad);
    assert.equal(bad.code, 400);
});

test('daybook: Main Office sees branch card / transfer money that came into its banks (not in the drawer)', () => {
    const b = buildDaybook({ opening: 10, expected: 10 }, [
        { source: 'payment', source_id: 9, created_at: '2026-12-01T09:00:00Z', journal_lines: [L('1022', 12), L('1160', 0, 12)] }],
        { payments: { 9: { receipt_no: 'RCT-9', method: 'card', bank: 'NBO', branch_code: 'ALFSLL', customer_name: 'Sam' } } });
    assert.deepEqual(b.receipts.map(x => [x.method, x.bank, x.branch, x.amount]), [['card', 'NBO', 'ALFSLL', 12]]);
    assert.equal(b.received.cash.amount, 0);
    assert.equal(b.expected, 10);
});

test('one closing for the whole drawer: cargo and packing daybooks added up, shown apart', () => {
    const MOVES = [...ENTRIES,
        { source: 'payment', source_id: 1, created_at: '2026-12-01T05:10:01Z', journal_lines: [L('1001', 3.6), L('1000', 0, 3.6)] },
        { source: 'payment', source_id: 3, created_at: '2026-12-01T10:20:01Z', journal_lines: [L('1001', 13.15), L('1000', 0, 13.15)] },
        { source: 'expense', source_id: null, memo: 'tape', created_at: '2026-12-01T11:00:00Z', journal_lines: [L('6000', 1), L('1001', 0, 1)] }];
    const cash = buildDaybook({ ...DAY, expected: 24.5 }, MOVES, REFS);
    const mat = buildDaybook({ opening: 2, expected: 17.75 }, MOVES, REFS, 'materials');
    const b = mergeDaybooks(cash, mat);
    assert.equal(b.expected, 42.25);
    assert.deepEqual(b.split, { cargo: { opening: 15, expected: 24.5 }, materials: { opening: 2, expected: 17.75 } });
    assert.equal(b.received.cash.amount, 34.75);             // what customers paid in cash, both parts
    assert.equal(b.received.cash.moved, undefined);
    assert.equal(b.cash_out_total, 9.5);
    assert.ok(b.cash_out.some(x => x.drawer === 'materials' && /packing materials cash/.test(x.detail)));
    const closing = mergeClosings([
        { id: 9, close_date: '2026-12-01', currency: 'OMR', drawer: 'cash', expected: 24.5, counted: 24, difference: -0.5, closed_by_name: 'Ali', notes: 'n' },
        { id: 8, close_date: '2026-12-01', currency: 'OMR', drawer: 'materials', expected: 17.75, counted: 17.75, difference: 0, closed_by_name: 'Ali' }])[0];
    assert.deepEqual([closing.id, closing.counted, closing.expected, closing.difference, closing.cargo_counted, closing.materials_counted], [9, 41.75, 42.25, -0.5, 24, 17.75]);
    const text = cashReport({ branch: 'Main Office', date: '2026-12-01', currency: 'OMR', daybook: b, closing, split: true });
    assert.match(text, /Should be +42\.250\nCounted +41\.750/);
    assert.match(text, /Cargo cash +24\.000\nPacking cash +17\.750\n-+\nTotal +41\.750/);
    assert.doesNotMatch(text, /its own drawer/);
});

test('cash_send_split: both amounts in one call, each to its own Main Office account', async () => {
    let sent;
    fake(MGR, { 'rpc/cash_send_split': (u, o, b) => { sent = b; return { cargo: { transfer_no: 'TRF-1' }, materials: { transfer_no: 'TRF-2' } }; },
        'branches?': (u) => /main_office/.test(u) ? [{ branch_code: 'ALFHO', materials_drawer: true }] : [{ branch_code: 'ALFSLL', currency: 'OMR' }] });
    const r = res();
    await accounts(req('POST', { body: { action: 'cash_send_split', branch: 'ALFSLL', cargo: '9.5', materials: '3' } }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepEqual([sent.p_branch, sent.p_cargo, sent.p_materials], ['ALFSLL', 9.5, 3]);
    assert.equal(r.body.materials.transfer_no, 'TRF-2');
});

test('pay the warehouse: cash_send for_warehouse goes to Main Office packing materials cash', async () => {
    let sent;
    fake(MGR, { 'rpc/money_transfer': (u, o, b) => { sent = b; return { transfer_no: 'TRF-ALFSLL-9', status: 'sent', for_warehouse: 'AFWRSL' }; },
        'branches?': (u) => /main_office/.test(u) ? [{ branch_code: 'ALFHO', materials_drawer: false }] : [{ branch_code: 'ALFSLL', currency: 'OMR' }] });
    const r = res();
    await accounts(req('POST', { body: { action: 'cash_send', branch: 'ALFKNR', from_account: '1000', to_account: '1000', for_warehouse: 'afwrsl', amount: '129.3' } }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepEqual([sent.p_from_branch, sent.p_to_branch, sent.p_to_account, sent.p_for_warehouse, sent.p_amount], ['ALFSLL', 'ALFHO', '1001', 'AFWRSL', 129.3]);
});

test('plain cash_send passes no warehouse', async () => {
    let sent;
    fake(MGR, { 'rpc/money_transfer': (u, o, b) => { sent = b; return { transfer_no: 'T', status: 'sent' }; },
        'branches?': (u) => /main_office/.test(u) ? [{ branch_code: 'ALFHO' }] : [{ branch_code: 'ALFSLL', currency: 'OMR' }] });
    const r = res();
    await accounts(req('POST', { body: { action: 'cash_send', branch: 'ALFSLL', amount: '5' } }), r);
    assert.equal(r.code, 200);
    assert.equal(sent.p_to_account, '1000');
    assert.equal(sent.p_for_warehouse, null);
});

test('internal_owed_set: super admin only', async () => {
    let sent;
    fake(MGR, {});
    let r = res();
    await accounts(req('POST', { body: { action: 'internal_owed_set', warehouse: 'AFWRSL', branch_code: 'ALFSLL', owed: '10' } }), r);
    assert.equal(r.code, 403);
    fake({ ...ADMIN, role: 'head_office' }, {});
    r = res();
    await accounts(req('POST', { body: { action: 'internal_owed_set', warehouse: 'AFWRSL', branch_code: 'ALFSNY', owed: '129.3' } }), r);
    assert.equal(r.code, 403);
    fake(ADMIN, { 'rpc/internal_owed_set': (u, o, b) => { sent = b; return { id: 1, was: 20.65, owed: 129.3, difference: 108.65 }; } });
    r = res();
    await accounts(req('POST', { body: { action: 'internal_owed_set', warehouse: 'afwrsl', branch_code: 'alfsny', owed: '129.3', notes: 'Before the ERP' } }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepEqual([sent.p_warehouse, sent.p_branch, sent.p_owed, sent.p_notes], ['AFWRSL', 'ALFSNY', 129.3, 'Before the ERP']);
    r = res();
    await accounts(req('POST', { body: { action: 'internal_owed_set', warehouse: 'AFWRSL', branch_code: 'ALFSNY', owed: '-1' } }), r);
    assert.equal(r.code, 400);
});

test('internal view: owed = supplies + corrections - settlements', async () => {
    fake(ADMIN, {
        'stock_requests?status': () => [{ warehouse: 'AFWRSL', branch_code: 'ALFSNY', currency: 'OMR', total: 20.65 }],
        'internal_settlements?select=warehouse': () => [{ warehouse: 'AFWRSL', branch_code: 'ALFSNY', currency: 'OMR', amount: 108.65, kind: 'owed_set' },
            { warehouse: 'AFWRSL', branch_code: 'ALFSNY', currency: 'OMR', amount: 29.3, kind: 'settle' }]
    });
    const r = res();
    await accounts(req('GET', { query: { view: 'internal' } }), r);
    assert.equal(r.body.balances[0].owed, 100);
    assert.equal(r.body.can_set_owed, true);
});

test('money view: what the branch owes the warehouse, less what is on the way', async () => {
    fake(MGR, {
        'branches?': (u) => /main_office/.test(u) ? [{ branch_code: 'ALFHO' }] : [],
        'rpc/money_balances': () => [{ account_code: '1000', balance: 500, currency: 'OMR' }],
        'rpc/branch_warehouse': () => 'AFWRSL',
        'rpc/warehouse_owed': () => 129.3,
        'cash_transfers?': () => [{ from_branch: 'ALFSLL', for_warehouse: 'AFWRSL', status: 'sent', amount: 29.3 }, { from_branch: 'ALFSLL', for_warehouse: null, status: 'sent', amount: 7 }],
        'rpc/interoffice_balances': () => []
    });
    const r = res();
    await accounts(req('GET', { query: { view: 'money' } }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.warehouse, { code: 'AFWRSL', owed: 129.3, on_the_way: 29.3, left: 100 });
    assert.equal(r.body.materials_drawer, false);
});

test('cash_move: branch moves between its own accounts through branch_money_move (own branch only)', async () => {
    let sent;
    fake(MGR, { 'rpc/branch_money_move': (u, o, b) => { sent = b; return { transfer_no: 'TRF-ALFSLL-3', status: 'received' }; },
        'branches?': (u) => /main_office/.test(u) ? [{ branch_code: 'ALFHO' }] : [{ branch_code: 'ALFSLL', currency: 'OMR' }] });
    const r = res();
    await accounts(req('POST', { body: { action: 'cash_move', branch: 'ALFKNR', from_account: '1000', to_account: '1020', amount: '10', reference: 'slip 1' } }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepEqual([sent.p_branch, sent.p_from_account, sent.p_to_account, sent.p_amount, sent.p_reference], ['ALFSLL', '1000', '1020', 10, 'slip 1']);
});

test('cash_move: refused by the database when not switched on', async () => {
    fake(MGR, { 'rpc/branch_money_move': () => ({ __fail: { message: 'Moving money between its own accounts is not switched on for ALFSLL.' } }),
        'branches?': (u) => /main_office/.test(u) ? [{ branch_code: 'ALFHO' }] : [{ branch_code: 'ALFSLL', currency: 'OMR' }] });
    const r = res();
    await accounts(req('POST', { body: { action: 'cash_move', from_account: '1000', to_account: '1020', amount: '10' } }), r);
    assert.equal(r.code, 400);
    assert.match(r.body.error || r.body.message || JSON.stringify(r.body), /not switched on/);
});

test('money view: money_moves comes from the branch setting', async () => {
    fake(MGR, {
        'branches?branch_code=eq.ALFSLL&select=money_moves': () => [{ money_moves: true }],
        'branches?': (u) => /main_office/.test(u) ? [{ branch_code: 'ALFHO' }] : [],
        'rpc/money_balances': () => [{ account_code: '1000', balance: 5, currency: 'OMR' }]
    });
    const r = res();
    await accounts(req('GET', { query: { view: 'money' } }), r);
    assert.equal(r.body.money_moves, true);
});

test('supplier_opening: admins only, passed to supplier_opening_set', async () => {
    let sent;
    fake(MGR, {});
    let r = res();
    await accounts(req('POST', { body: { action: 'supplier_opening', supplier_id: 3, branch: 'ALFSLL', amount: '50' } }), r);
    assert.equal(r.code, 403);
    fake(ADMIN, { 'rpc/supplier_opening_set': (u, o, b) => { sent = b; return { id: 9, bill_no: 'CST-ALFSNY-000001', amount: 50, currency: 'OMR', was: 0 }; } });
    r = res();
    await accounts(req('POST', { body: { action: 'supplier_opening', supplier_id: '3', branch: 'alfsny', amount: '50', date: '2026-11-30', notes: 'Before the ERP' } }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepEqual([sent.p_supplier, sent.p_branch, sent.p_amount, sent.p_date, sent.p_notes], [3, 'ALFSNY', 50, '2026-11-30', 'Before the ERP']);
    r = res();
    await accounts(req('POST', { body: { action: 'supplier_opening', supplier_id: 3, branch: 'ALFSNY', amount: '-5' } }), r);
    assert.equal(r.code, 400);
});

test('parties view: admins get each party\'s opening balances', async () => {
    fake(ADMIN, {
        'suppliers?select=*': () => [{ id: 3, name: 'Agent X', kind: 'agent' }, { id: 4, name: 'Agent Y', kind: 'agent' }],
        'cost_bills?cost_type=eq.opening': () => [{ id: 9, supplier_id: 3, branch_code: 'ALFSNY', currency: 'OMR', amount: 60, paid: 5 }],
        'cost_bills?status=in': () => [{ supplier_id: 3, currency: 'OMR', balance: 55 }]
    });
    const r = res();
    await accounts(req('GET', { query: { view: 'parties' } }), r);
    assert.equal(r.body.can_set_opening, true);
    assert.equal(r.body.parties[0].openings.length, 1);
    assert.equal(r.body.parties[1].openings.length, 0);
    assert.equal(r.body.parties[0].owed[0].balance, 55);
});

// ---------- service type ----------
import { servicePrices } from '../api/_lib/accounts.js';
import { cleanFields } from '../api/_lib/booking-map.js';

test('pricing: a service type has its own price; without one the normal price; contents still decide first', () => {
    const card = (id, x) => ({ id, dest_country_code: 'IN', cargo_type_code: '1', commodity: '*', service_type: '*', method: 'per_kg', rate: id, currency: 'OMR', active: true, ...x });
    const cards = [card(1), card(2, { service_type: 'Express' }), card(3, { commodity: 'ELEC' }), card(4, { commodity: 'ELEC', service_type: 'Express', cargo_type_code: '*' }), card(5, { dest_country_code: '*', cargo_type_code: '*', service_type: 'Document' })];
    const at = (service, commodity) => pickCard(cards, { dest: 'IN', cargo: '1', service, commodity }).id;
    assert.deepEqual([at(), at('Express'), at('Economy'), at('Document'), at('Economy', 'ELEC'), at('Express', 'ELEC')], [1, 2, 1, 5, 3, 4]);
    assert.equal(pickCard([cards[1]], { dest: 'IN', cargo: '1' }), null);   // an Express price is never the normal price
    assert.equal(pickCard([{ ...cards[0], service_type: undefined }], { dest: 'IN', cargo: '1', service: 'Express' }).id, 1);   // before migration 077
    const q = quoteShipment(cards, { dest: 'IN', cargo: '1', service: 'Express', boxes: [{ weight: 10 }] });
    assert.equal(q.amount, 20); assert.match(q.lines[0].description, /^Freight · Express \(/);
    const p = servicePrices(cards, { dest: 'IN', cargos: ['1', '2'] });
    assert.deepEqual(p['1'].map(x => x.own), [false, false, true, false, true]);
    assert.equal(p['1'][2].text, '2.000 a kg'); assert.equal(p['2'][0].text, null);
});

test('service type: only ours are saved', () => {
    assert.equal(cleanFields({ service_type: 'door to port' }).fields.service_type, 'Door to Port');
    assert.equal(cleanFields({ service_type: 'Document' }).fields.service_type, 'Document');
    assert.equal(cleanFields({ service_type: 'Teleport' }).errors.length, 1);
    assert.equal(cleanFields({ service_type: '' }).fields.service_type, null);
});
