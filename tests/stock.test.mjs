// Run: node --test tests/stock.test.mjs
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import stock from '../api/_routes/stock.js';
import status from '../api/_routes/status.js';
import { signToken } from '../api/_lib/pin.js';
import { customerJourney } from '../api/_lib/customerJourney.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';

function fake(employee, routes = {}) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u)), body = opts.body ? JSON.parse(opts.body) : undefined;
        calls.push({ url, body });
        const json = (b, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => b, text: async () => JSON.stringify(b) });
        if (url.includes('/auth/v1/user')) return json({ id: 'u1', email: 'a@b.c' });
        if (url.includes('/rest/v1/employees?id=eq.u1&select')) return json([employee]);
        for (const [part, fn] of Object.entries(routes)) if (url.includes(part)) { const out = fn(url, body); return out?.__fail ? json(out.__fail, false) : json(out); }
        return json([]);
    };
    return calls;
}
const run = async (method, { query = {}, body } = {}) => { const r = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; await stock({ method, query, body, headers: { authorization: 'Bearer t' } }, r); return r; };
const STAFF = { id: 'u1', role: 'staff', branch: 'ALFSNY', full_name: 'Ali' };
const ADMIN = { id: 'u1', role: 'super_admin', branch: null, full_name: 'Boss' };
const LOAD = { id: 5, mawb: 'M5', origin_branch: 'ALFSLL', shipments: 4, boxes: 9, weight: '80', shipments_here: 1, boxes_here: 2, weight_here: '15.5' };
const sent = (calls) => calls.find(c => c.url.includes('rpc/stock_send_out'))?.body;

test('stock: staff see only their own branch, and only their own boxes of another branch\'s load', async () => {
    const calls = fake(STAFF, { 'rpc/stock_now': () => [{ awb: 'A1', grp: 'waiting', boxes: [1], boxes_total: 1, weight: '4.5' }], 'rpc/stock_loads': () => [LOAD, { ...LOAD, id: 6, origin_branch: 'ALFSNY' }] });
    const r = await run('GET', { query: { branch: 'ALFSLL' } });
    assert.equal(r.body.branch, 'ALFSNY');
    assert.equal(r.body.can_switch, false);
    assert.deepEqual(calls.filter(c => c.url.includes('/rpc/')).map(c => c.body.p_branch), ['ALFSNY', 'ALFSNY']);
    assert.equal(r.body.rows[0].weight, 4.5);
    assert.deepEqual(r.body.loads.map(l => [l.id, l.whole, l.shipments, l.boxes, l.weight]), [[5, false, 1, 2, 15.5], [6, true, 4, 9, 80]]);
});

test('stock: head office sees every branch at once, a shared load once; it must name one branch to send out', async () => {
    const routes = { '/rest/v1/branches?': () => [{ branch_code: 'ALFSLL' }, { branch_code: 'ALFSNY' }, { branch_code: 'HO', branch_type: 'main_office' }],
        'rpc/stock_now': (u, b) => (b.p_branch === 'HO' ? [] : [{ awb: 'A1', grp: 'load', load_id: 5, boxes: [1], boxes_total: 2, weight: '3' }]), 'rpc/stock_loads': (u, b) => (b.p_branch === 'HO' ? [] : [LOAD]) };
    for (const query of [{}, { branch: 'ALL' }]) {
        fake(ADMIN, routes);
        const r = await run('GET', { query });
        assert.deepEqual([r.code, r.body.branch, r.body.rows.map(x => [x.branch, x.awb]), r.body.branches.map(b => b.branch_code)], [200, 'ALL', [['ALFSLL', 'A1'], ['ALFSNY', 'A1']], ['ALFSLL', 'ALFSNY']]);
        assert.deepEqual(r.body.loads.map(l => [l.id, l.whole, l.boxes]), [[5, true, 9]]);
    }
    let calls = fake(ADMIN, routes);
    await run('GET', { query: { view: 'sent', branch: 'ALL' } });
    assert.ok(calls.some(c => c.url.includes('stock_exits?created_at=')));
    calls = fake(STAFF, routes);   // staff asking for all still get only their own
    assert.equal((await run('GET', { query: { branch: 'ALL' } })).body.branch, 'ALFSNY');
    await run('GET', { query: { view: 'sent', branch: 'ALL' } });
    assert.ok(calls.some(c => c.url.includes('stock_exits?branch_code=eq.ALFSNY&created_at=')));
    assert.deepEqual(calls.filter(c => c.url.includes('/rpc/')).map(c => c.body.p_branch), ['ALFSNY', 'ALFSNY']);
    calls = fake(ADMIN, routes);
    assert.match((await run('POST', { body: { action: 'send_out', branch: 'ALL', kind: 'self', items: [{ awb: 'A1' }] } })).body.error, /branch you are working at/);
    assert.match((await run('POST', { body: { action: 'send_out', kind: 'self', items: [{ awb: 'A1' }] } })).body.error, /branch you are working at/);
});

test('stock: each shipment has its cargo type, from the booking or from "Sea Freight"', async () => {
    fake(STAFF, { 'rpc/stock_now': () => ['A1', 'A2', 'A3', 'A4'].map(awb => ({ awb, grp: 'waiting', boxes: [1], boxes_total: 1, weight: '1' })), 'cargo_types?': () => [{ code: '1', name: 'Air' }],
        'bookings?awb=in.("A1","A2","A3","A4")': () => [{ awb: 'A1', booked_at: '2026-12-01T08:00:00Z', cargo_type_code: '1', package_type: 'Document' }, { awb: 'A2', package_type: 'Sea Freight' }, { awb: 'A3', package_type: 'Parcel' }] });
    const { rows } = (await run('GET')).body;
    assert.deepEqual(rows.map(r => r.cargo), ['Air', 'Sea', 'Parcel', null]);
    assert.deepEqual(rows.map(r => r.booked_at), ['2026-12-01T08:00:00Z', null, null, null]);
});

test('stock: sending out ticked cargo passes the boxes, the agent and one docket per shipment', async () => {
    const calls = fake(STAFF, { 'rpc/stock_send_out': (u, b) => ({ id: 1, awbs: b.p_items.map(i => i.awb), shipments: b.p_items.length, boxes: 3 }) });
    const r = await run('POST', { body: { action: 'send_out', branch: 'ALFSLL', kind: 'agent', agent: ' Eagle ', dockets: { a1: 'D1', b2: ' ' }, code: 'HANDED_TO_AGENT', items: [{ awb: 'a1', pieces: [2, 2, 'x'] }, { awb: 'A1', pieces: [2] }, { awb: 'b2' }] } });
    assert.equal(r.body.shipments, 2);
    const p = sent(calls);
    assert.deepEqual([p.p_branch, p.p_items, p.p_load, p.p_whole, p.p_agent, p.p_dockets, p.p_code], ['ALFSNY', [{ awb: 'A1', pieces: [2] }, { awb: 'B2' }], null, false, 'Eagle', { A1: 'D1' }, 'HANDED_TO_AGENT']);
});

test('stock: a whole load only by the branch it leaves from or head office', async () => {
    const routes = { 'consolidations?id=eq.5': () => [{ id: 5, origin_branch: 'ALFSLL' }], 'rpc/stock_send_out': () => ({ id: 1, awbs: [], shipments: 1, boxes: 1 }) };
    for (const [who, branch, whole] of [[STAFF, 'ALFSNY', false], [{ ...STAFF, branch: 'ALFSLL' }, 'ALFSLL', true], [ADMIN, 'ALFSNY', true]]) {
        const calls = fake(who, routes);
        await run('POST', { body: { action: 'send_out', branch, kind: 'self', load: 5 } });
        assert.deepEqual([sent(calls).p_load, sent(calls).p_whole, sent(calls).p_items, sent(calls).p_code], [5, whole, null, null]);
    }
    fake(STAFF, routes);
    assert.equal((await run('GET', { query: { load: 5 } })).code, 404);
});

test('stock: a sending of another branch cannot be put back; database messages reach the user', async () => {
    const routes = { 'stock_exits?id=eq.9': () => [{ id: 9, branch_code: 'ALFSLL' }], 'rpc/stock_put_back': () => ({ awb: 'A1', boxes: 1 }), 'rpc/stock_send_out': () => ({ __fail: { message: 'A1 is not in stock at ALFSNY any more.' } }) };
    let calls = fake(STAFF, routes);
    assert.match((await run('POST', { body: { action: 'put_back', id: 9, awb: 'A1' } })).body.error, /another branch/);
    assert.ok(!calls.some(c => c.url.includes('put_back')));
    calls = fake(ADMIN, routes);
    assert.equal((await run('POST', { body: { action: 'put_back', id: 9, awb: 'a1' } })).body.awb, 'A1');
    fake(STAFF, routes);
    const r = await run('POST', { body: { action: 'send_out', kind: 'self', items: [{ awb: 'A1' }] } });
    assert.deepEqual([r.code, r.body.error], [400, 'A1 is not in stock at ALFSNY any more.']);
    assert.equal((await run('POST', { body: { action: 'send_out', kind: 'self', items: [] } })).code, 400);
    assert.equal((await run('POST', { body: { action: 'still_here', awbs: [] } })).code, 400);
});

test('customers see "Left our hub"; who took the cargo and "Sent out" never show', () => {
    const at = (h) => `2026-12-27T0${h}:00:00Z`;
    const j = customerJourney({ awb: 'A1', booked_at: at(1), current_stage: 3, current_status_code: 'DEPARTED_HUB', origin_city: 'Salalah', dest_country: 'India' }, [
        { status_code: 'BOOKED', status: 'Shipment Booked', created_at: at(1), event_at: at(1) },
        { status_code: 'DEPARTED_HUB', status: 'Departed Hub', remark: 'Agent: Eagle Freight / D1', created_at: at(3), event_at: at(3) },
        { status_code: null, status: 'Sent out', remark: 'Agent: Eagle Freight / D1', created_at: at(4), event_at: at(4) }]);
    const text = JSON.stringify(j);
    assert.match(text, /Left our hub/);
    assert.ok(!/Eagle|D1|Sent out|Departed Hub/.test(text), text);
});

test('migration 076: only the server can read or change stock, and packing materials are not touched', () => {
    const sql = fs.readFileSync(new URL('../supabase/migrations/076_stock_sent_out.sql', import.meta.url), 'utf8');
    for (const t of ['stock_exits', 'stock_exit_items']) assert.match(sql, new RegExp(`alter table public\\.${t} enable row level security`));
    assert.match(sql, /security_invoker = true/);
    assert.match(sql, /revoke all on public\.stock_boxes from public, anon, authenticated/);
    assert.ok(!/warehouse_stock|products/.test(sql));
});

test('stock: Operations staff unlocked with their PIN see every branch on the Loads page, and nothing more', async () => {
    const OPS = { ...STAFF, is_operations: true }, pass = signToken('u1', 'OPS').token;
    const routes = { '/rest/v1/branches?': () => [{ branch_code: 'ALFSLL' }, { branch_code: 'ALFSNY' }], 'rpc/stock_now': (u, b) => [{ awb: 'A-' + b.p_branch, grp: 'waiting', boxes: [1], boxes_total: 1, weight: '3' }],
        'rpc/stock_loads': () => [LOAD], 'consolidations?id=eq.5': () => [{ id: 5, origin_branch: 'ALFSLL' }], '/rest/v1/bookings?or=': () => [{ id: 1, awb: 'A1', branch_code: 'ALFSLL', booking_pieces: [{ piece_no: 1 }] }] };
    const ask = async (route, who, token, method, query, body) => { fake(who, routes); const r = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
        await route({ method, query, body, headers: { authorization: 'Bearer t', ...(token ? { 'x-ops-token': token } : {}) } }, r); return r; };
    const list = async (who, token, query) => { const { body } = await ask(stock, who, token, 'GET', query); return [body.branch, body.can_switch, body.rows?.map(r => r.branch)]; };
    const own = ['ALFSNY', false, ['ALFSNY']];
    assert.deepEqual(await list(OPS, pass, { for: 'load', branch: 'ALL' }), ['ALL', true, ['ALFSLL', 'ALFSNY']]);
    assert.deepEqual(await list(OPS, pass, { for: 'load', branch: 'ALFSLL' }), ['ALFSLL', true, ['ALFSLL']]);
    assert.deepEqual(await list(OPS, null, { for: 'load', branch: 'ALL' }), own);                            // not unlocked
    assert.deepEqual(await list(OPS, signToken('u1', 'OPS', -1).token, { for: 'load', branch: 'ALL' }), own);   // 30 minutes over
    assert.deepEqual(await list(OPS, signToken('u2', 'OPS').token, { for: 'load', branch: 'ALL' }), own);       // someone else's
    assert.deepEqual(await list(OPS, signToken('u1', 'ALFSNY').token, { for: 'load', branch: 'ALL' }), own);    // a warehouse unlock
    assert.deepEqual(await list(STAFF, pass, { for: 'load', branch: 'ALL' }), own);                          // no longer Operations
    assert.deepEqual(await list(OPS, pass, { branch: 'ALL' }), own);                                         // the Stock page
    const loads = (await ask(stock, OPS, pass, 'GET', { for: 'load', branch: 'ALL' })).body.loads;
    assert.deepEqual(loads.map(l => [l.whole, l.shipments, l.boxes]), [[false, 4, 9]]);                      // seen whole, sent out by its own branch
    assert.equal((await ask(stock, OPS, pass, 'GET', { for: 'load', load: '5' })).code, 404);
    // a box of another branch can be picked for a load only while unlocked
    for (const [token, query, code] of [[pass, { boxes: 'A1', for: 'load' }, 200], [null, { boxes: 'A1', for: 'load' }, 404], [pass, { boxes: 'A1' }, 404]]) assert.equal((await ask(status, OPS, token, 'GET', query)).code, code);
});
