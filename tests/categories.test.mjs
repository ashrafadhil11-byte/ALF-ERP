// Package types, and All Shipments by category (counts, several statuses at once)
import test from 'node:test';
import assert from 'node:assert';
import codes from '../api/_routes/codes.js';
import bookings from '../api/_routes/bookings.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';
function fake(employee, routes = {}) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u)), body = opts.body ? JSON.parse(opts.body) : undefined;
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
const who = (role, branch = 'ALFSLL') => ({ id: 'u1', role, branch, full_name: 'Ali' });

test('package types: a manager adds and renames, staff cannot, and a manager still cannot touch cargo types', async () => {
    let calls = fake(who('branch_manager'), { '/rest/v1/package_types': (u, o, b) => [{ id: 9, ...b }] }), r = res();
    await codes(req('POST', { body: { type: 'package', name: '  Heavy   machinery ' } }), r);
    assert.deepEqual(r.body.item, { id: 9, name: 'Heavy machinery', active: true });
    r = res();
    await codes(req('POST', { body: { type: 'package', id: 9, name: 'Machinery', active: false } }), r);
    const patch = calls.find(c => c.opts.method === 'PATCH');
    assert.ok(patch.url.endsWith('package_types?id=eq.9'));
    assert.deepEqual([patch.body.name, patch.body.active, patch.body.sort], ['Machinery', false, undefined]);
    r = res();
    await codes(req('POST', { body: { type: 'cargo', code: '7', name: 'Rail' } }), r);
    assert.equal(r.code, 403);
    r = res(); fake(who('staff'));
    await codes(req('POST', { body: { type: 'package', name: 'X' } }), r);
    assert.equal(r.code, 403);
    r = res(); fake(who('super_admin', null), { '/rest/v1/package_types': () => ({ __fail: { message: 'duplicate key value violates unique constraint' } }) });
    await codes(req('POST', { body: { type: 'package', name: 'Parcel' } }), r);
    assert.match(r.body.error, /already in the list/);
});

test('shipments by category: counts for the own branch, several statuses in one list', async () => {
    const calls = fake(who('staff'), { '/rpc/shipment_status_counts': () => [{ code: 'BOOKED', count: 4 }, { code: null, count: 1 }] });
    let r = res();
    await bookings(req('GET', { query: { view: 'counts', branch: 'ALFSNY' } }), r);
    assert.deepEqual(r.body.counts, { BOOKED: 4 });
    assert.deepEqual(calls.find(c => c.url.includes('shipment_status_counts')).body, { p_branch: 'ALFSLL' });
    await bookings(req('GET', { query: { status: 'ON_HOLD,CUSTOMS_HOLD,x)or(' } }), res());
    assert.ok(calls.at(-1).url.includes('current_status_code=in.(ON_HOLD,CUSTOMS_HOLD)'));
    await bookings(req('GET', { query: { status: 'ON_HOLD' } }), res());
    assert.ok(calls.at(-1).url.includes('current_status_code=eq.ON_HOLD'));
});

const LOAD = { id: 7, kind: 'mawb', mode: 'air', mawb: '910-4821 9046', origin_branch: 'ALFHO', closed: false };
const shipment = (n, branch = 'ALFSLL') => ({ id: `b${n}`, awb: `A${n}`, branch_code: branch, booked_branch: branch, booked_at: `2026-12-0${n}` });

test('shipments with their loads and payment, only when the page asks for them', async () => {
    const routes = { '/bookings?': () => [shipment(1), shipment(2)],
        '/consolidation_items?booking_id': () => [{ booking_id: 'b1', pieces: [1], consolidations: LOAD }, { booking_id: 'b1', pieces: [2], consolidations: { ...LOAD, id: 8 } }],
        // two invoices: the newest counts, as on the shipment's card
        '/invoices?': () => [{ awb: 'A1', currency: 'OMR', total: '20.500', balance: '20.500' }, { awb: 'A1', currency: 'OMR', total: '20.500', balance: '5.500' }] };
    let calls = fake(who('staff'), routes), r = res();
    await bookings(req('GET', { query: { extra: '1' } }), r);
    assert.deepEqual(r.body.bookings.map(b => [b.id, b.awb, b.loads.map(l => l.id), b.pay]), [[undefined, 'A1', [7, 8], { currency: 'OMR', total: 20.5, balance: 5.5 }], [undefined, 'A2', [], null]]);
    assert.match(calls.find(c => c.url.includes('/invoices?')).url, /awb=in\.\("A1","A2"\)&status=neq\.void.*order=issued_at$/);
    calls = fake(who('staff'), routes); r = res();
    await bookings(req('GET', { query: {} }), r);
    assert.ok(!calls.some(c => /consolidation|invoices/.test(c.url)) && !('pay' in r.body.bookings[0]));
    // a failed extra read never empties the list
    fake(who('staff'), { '/bookings?': routes['/bookings?'], '/consolidation_items': () => ({ __fail: { message: 'x' } }), '/invoices': () => ({ __fail: { message: 'x' } }) }); r = res();
    await bookings(req('GET', { query: { extra: '1' } }), r);
    assert.equal(r.body.bookings.length, 2);
});

test('a MAWB finds its shipments, however it is typed, inside the own branch only', async () => {
    const routes = { '/consolidations?': () => [LOAD, { ...LOAD, id: 9, mawb: '910-4821 9 5046' }],
        '/consolidation_items?consolidation_id': () => [{ consolidation_id: 7, booking_id: 'b1' }, { consolidation_id: 7, booking_id: 'b2' }],
        '/bookings?': (u) => (u.includes('id=in.(b1,b2)') ? [shipment(1)] : []) };
    for (const q of ['91048219046', '910-4821 9046', '4821-9046']) {
        const calls = fake(who('staff'), routes), r = res();
        await bookings(req('GET', { query: { extra: '1', q } }), r);
        assert.deepEqual(r.body.loads.map(l => [l.id, l.shipments, l.can_open]), [[7, 1, false]]);
        assert.deepEqual(r.body.bookings.map(b => b.awb), ['A1']);
        assert.ok(calls.find(c => c.url.includes('id=in.(b1,b2)')).url.includes('or=(branch_code.eq.ALFSLL,booked_branch.eq.ALFSLL)'));
    }
    const calls = fake(who('staff'), routes);
    await bookings(req('GET', { query: { extra: '1', q: 'fathima' } }), res());
    assert.ok(!calls.some(c => c.url.includes('/consolidations?')));
});

test('a docket number or a carrier name finds its shipments, and the row says which agent and number', async () => {
    const one = { ...shipment(1), fwd_agent: 'SMSA', fwd_docket: '2900 12345', delivery_agent: 'Al-Jazeera Cargo', delivery_docket: null }, two = { ...shipment(2), delivery_agent: 'DP World', delivery_docket: null };
    const find = async (q, extra = '1') => {
        const calls = fake(who('staff'), { '/booking_pieces?delivery_docket': () => [{ booking_id: 'b2', piece_no: 3, delivery_agent: null, delivery_docket: '1846831584' }], '/bookings?': () => [one, two] }), r = res();
        await bookings(req('GET', { query: { extra, q } }), r);
        return { calls, rows: r.body.bookings, url: calls.filter(c => c.url.includes('/bookings?')).at(-1).url };
    };
    let f = await find('al jazeera');
    assert.ok(f.url.includes('delivery_agent.ilike.*al*jazeera*') && f.url.includes('or(branch_code.eq.ALFSLL'), f.url);
    assert.ok(!f.calls.some(c => c.url.includes('/booking_pieces?delivery_docket')));
    assert.deepEqual(f.rows.map(b => [b.awb, b.via, 'fwd_docket' in b]), [['A1', { agent: 'Al-Jazeera Cargo', docket: null }, false], ['A2', undefined, false]]);
    assert.deepEqual((await find('290012345')).rows[0].via, { agent: 'SMSA', docket: '2900 12345' });
    f = await find('1846831584');
    assert.ok(f.url.includes('fwd_docket.ilike.*1846831584*') && f.url.includes('id.in.(b2)'));
    assert.deepEqual(f.rows[1].via, { agent: 'DP World', docket: '1846831584', box: 3 });
    assert.ok(!(await find('smsa', '')).url.includes('fwd_agent'));        // other pages: as before
});

test('a country finds its shipments, also by its short name, with the full count', async () => {
    const calls = fake(who('super_admin', null), { '/bookings?': () => [shipment(1)] }), r = res();
    for (const [q, name] of [['india', 'india'], ['U.A.E', 'United Arab Emirates'], ['ksa', 'Saudi Arabia']]) {
        await bookings(req('GET', { query: { extra: '1', q } }), r);
        const c = calls.filter(x => x.url.includes('/bookings?')).at(-1);
        assert.ok(c.url.includes(`dest_country.ilike.*${name}*`), c.url);
        assert.equal(c.opts.headers.Prefer, 'count=exact');
    }
    assert.ok('total' in r.body);
});

test('several shipments at once: only the ones this person may open, to print with invoice and branch', async () => {
    const routes = { '/bookings?awb=in.': () => [{ ...shipment(2, 'ALFSNY'), raw: 'x' }, { ...shipment(1), raw: 'x' }], '/invoices?': () => [{ awb: 'A1', invoice_no: 'INV-1' }], '/branches?': () => [{ branch_code: 'ALFSLL', branch_name: 'Salalah' }] };
    fake(who('staff'), routes); let r = res();
    await bookings(req('GET', { query: { awbs: 'A1,A2', for: 'print' } }), r);
    assert.deepEqual(r.body.items.map(i => [i.booking.awb, i.booking.raw, i.invoice.invoice_no, i.branch.branch_name]), [['A1', undefined, 'INV-1', 'Salalah']]);
    fake(who('super_admin', null), routes); r = res();
    await bookings(req('GET', { query: { awbs: 'A1,A2', for: 'pick' } }), r);
    assert.deepEqual(r.body.bookings.map(b => b.awb), ['A1', 'A2']);
});
