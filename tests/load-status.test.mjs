// Staff of any branch may give a load (MAWB) a new status — and nothing outside that load.
import test from 'node:test';
import assert from 'node:assert';
import status from '../api/_routes/status.js';
import consolidation from '../api/_routes/consolidation.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';
const OFD = { code: 'ARRIVED_HUB', label: 'Arrived at Destination Hub', stage: 6, sort: 1, requires: [] };
const res = () => ({ code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
const req = (method, { query = {}, body } = {}) => ({ method, query, body, headers: { authorization: 'Bearer t' } });

/** B1 (whole) and B2 (boxes 1, 2) of branch MCT are in load 176-1; B3 of MCT is not. The user works at SLL. */
function world({ role = 'staff', st = OFD } = {}) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u)); calls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
        const json = (b) => ({ ok: true, status: 200, json: async () => b, text: async () => JSON.stringify(b) });
        if (url.includes('/auth/v1/user')) return json({ id: 'u1', email: 'a@b.c' });
        if (url.includes('/rest/v1/employees')) return json([{ id: 'u1', role, branch: 'SLL', active: true, full_name: 'Ali' }]);
        if (url.includes('/rest/v1/statuses')) return json([st]);
        if (url.includes('/rpc/set_status_pieces')) return json({ pieces: [1] });
        if (url.includes('/rpc/set_status')) return json(1);
        if (url.includes('/rest/v1/consolidations')) return json(/ilike\.176-1&/.test(url) ? [{ id: 9, mawb: '176-1' }] : []);
        if (url.includes('/rest/v1/consolidation_items')) {
            const all = [{ pieces: null, bookings: { awb: 'B1', consignee: 'Sara', booking_pieces: [{ piece_no: 1 }] } }, { pieces: [1, 2], bookings: { awb: 'B2', consignee: 'Ravi', booking_pieces: [{ piece_no: 1 }, { piece_no: 2 }, { piece_no: 3 }] } }];
            return json(url.includes('bookings.awb=in.') ? all.filter(i => url.split('bookings.awb=in.')[1].includes(`"${i.bookings.awb}"`)) : all);
        }
        if (url.includes('/rest/v1/bookings') && url.includes('booking_pieces')) return json([{ id: 1, awb: 'B2', branch_code: 'MCT', booked_branch: 'MCT', booking_pieces: [{ piece_no: 1 }, { piece_no: 2 }, { piece_no: 3 }] }]);
        if (url.includes('/rest/v1/bookings') && !url.includes('customer')) return json(['B1', 'B2', 'B3'].filter(a => url.includes(`"${a}"`)).map(awb => ({ awb, branch_code: 'MCT', booked_branch: 'MCT' })));
        return json([]);
    };
    return calls;
}
const post = async (body, w) => { const calls = world(w), r = res(); await status(req('POST', { body: { code: OFD.code, ...body } }), r); return { r, calls }; };

test('another branch updates what is in the load it names', async () => {
    for (const role of ['staff', 'branch_manager']) {
        const { r, calls } = await post({ awbs: ['B1'], mawbs: ['176-1'] }, { role });
        assert.equal(r.code, 200);
        assert.deepEqual(calls.find(c => c.url.endsWith('/rpc/set_status')).body.p_awbs, ['B1']);
    }
    assert.equal((await post({ awbs: ['B1'], mawb: '176-1' })).r.code, 200);   // the Loads page names its load this way
});
test('only the boxes inside the load move', async () => {
    let x = await post({ awbs: ['B2'], mawbs: ['176-1'] });
    assert.deepEqual(x.calls.find(c => c.url.includes('set_status_pieces')).body.p_pieces, [1, 2]);
    x = await post({ awbs: ['B2'], mawbs: ['176-1'], pieces: { B2: [2, 3] } });
    assert.deepEqual(x.calls.find(c => c.url.includes('set_status_pieces')).body.p_pieces, [2]);
    x = await post({ awbs: ['B2'], mawbs: ['176-1'], pieces: { B2: [3] } });
    assert.equal(x.r.code, 403);
});
test('nothing outside the load, no load, a wrong load, or cancelling', async () => {
    for (const body of [{ awbs: ['B1', 'B3'], mawbs: ['176-1'] }, { awbs: ['B1'] }, { awbs: ['B1'], mawbs: ['999-9'] }, { awbs: ['B1'], mawbs: ['%'] }]) {
        const { r, calls } = await post(body);
        assert.equal(r.code, 403); assert.match(r.body.error, /Held by another branch/);
        assert.ok(!calls.some(c => c.url.includes('/rpc/set_status')));
    }
    assert.equal((await post({ awbs: ['B1'], mawbs: ['176-1'] }, { st: { ...OFD, code: 'CANCELLED' } })).r.code, 403);
});
test('the load opens for a status update with names and boxes only', async () => {
    world(); const r = res();
    await consolidation(req('GET', { query: { for: 'status', mawb: '176-1' } }), r);
    assert.equal(r.code, 200);
    assert.deepEqual(r.body, { consolidation: { mawb: '176-1' }, items: [{ awb: 'B1', consignee: 'Sara', boxes_in: null, boxes_total: 1 }, { awb: 'B2', consignee: 'Ravi', boxes_in: [1, 2], boxes_total: 3 }] });
});
test('choosing boxes of another branch: only through its load, only its boxes there', async () => {
    world(); let r = res(); await status(req('GET', { query: { boxes: 'B2' } }), r); assert.equal(r.code, 404);
    world(); r = res(); await status(req('GET', { query: { boxes: 'B2', mawb: '176-1' } }), r);
    assert.deepEqual(r.body.boxes.map(b => b.piece_no), [1, 2]);
});

test('match: country and cargo type of shipments, to compare with a load before adding', async () => {
    const before = globalThis.fetch, urls = [];
    globalThis.fetch = async (u) => {
        const url = decodeURIComponent(String(u)); urls.push(url);
        const json = (b) => ({ ok: true, status: 200, json: async () => b, text: async () => JSON.stringify(b) });
        if (url.includes('/auth/v1/user')) return json({ id: 'u1', email: 'a@b.c' });
        if (url.includes('/rest/v1/employees')) return json([{ id: 'u1', role: 'staff', branch: 'ALFSNY', full_name: 'Ali' }]);
        if (url.includes('/rest/v1/cargo_types')) return json([{ code: '2', name: 'Sea' }]);
        if (url.includes('/rest/v1/bookings')) return json([{ awb: 'B1', dest_country: 'India', cargo_type_code: '2' }, { awb: 'B2', dest_country: null, cargo_type_code: null, package_type: 'Air Freight' }]);
        return json([]);
    };
    try {
        const run = async (awbs) => { const r = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; await consolidation({ method: 'GET', query: { view: 'match', awbs }, headers: { authorization: 'Bearer t' } }, r); return r; };
        const r = await run('b1, B2,B1');
        assert.equal(r.code, 200);
        assert.deepEqual(r.body, { bookings: [{ awb: 'B1', dest_country: 'India', cargo: 'Sea' }, { awb: 'B2', dest_country: null, cargo: 'Air' }] });
        assert.match(urls.find(u => u.includes('/bookings')), /awb=in\.\("B1","B2"\)&select=awb,dest_country,cargo_type_code,package_type$/);   // no names, no phone numbers
        assert.deepEqual((await run('')).body, { bookings: [] });
    } finally { globalThis.fetch = before; }
});
