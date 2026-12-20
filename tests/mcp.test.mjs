import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pkceOk, metadata, originOf } from '../api/_routes/oauth.js';
import { toolList, answer } from '../api/_routes/mcp.js';

const session = { user: { id: 'u1' }, employee: { full_name: 'Test User' }, role: 'super_admin', branch: null };

test('PKCE: only the matching verifier passes', () => {
    const verifier = 'a'.repeat(50);
    const challenge = createHash('sha256').update(verifier).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    assert.equal(pkceOk(verifier, challenge), true);
    assert.equal(pkceOk('b'.repeat(50), challenge), false);
    assert.equal(pkceOk('', challenge), false);
});

test('discovery: the resource points to this site as its sign-in server', () => {
    const o = originOf({ headers: { host: 'alf-erp.vercel.app' } });
    const m = metadata(o);
    assert.equal(m.resource.resource, 'https://alf-erp.vercel.app/api/mcp');
    assert.deepEqual(m.resource.authorization_servers, ['https://alf-erp.vercel.app']);
    assert.equal(m.server.authorization_endpoint, 'https://alf-erp.vercel.app/app/connect');
    assert.deepEqual(m.server.code_challenge_methods_supported, ['S256']);
});

test('tools: reading tools + search / fetch; the only changes are update_status, assign_delivery_agent, create_consolidation and update_packing_list', () => {
    const t = toolList();
    const names = t.map(x => x.name);
    assert.ok(names.includes('find_shipments') && names.includes('search') && names.includes('fetch'));
    assert.ok(!names.some(n => n.startsWith('propose_') || n === 'add_todo' || n === 'more_tools'));
    assert.ok(t.every(x => x.inputSchema?.type === 'object'));
    assert.deepEqual(t.filter(x => x.annotations?.readOnlyHint !== true).map(x => x.name).sort(), ['assign_delivery_agent', 'create_consolidation', 'update_packing_list', 'update_status']);
    assert.ok(names.includes('get_packing_list'));
    assert.ok(t.filter(x => !x.annotations.readOnlyHint).every(x => x.annotations.destructiveHint === false));
});

test('protocol: initialize, tools/list, notifications, unknown method', async () => {
    const init = await answer({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, session, 'https://x');
    assert.equal(init.result.serverInfo.name, 'Al-Farha Cargo ERP');
    assert.ok(init.result.capabilities.tools);
    const list = await answer({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, session, 'https://x');
    assert.ok(list.result.tools.length > 5);
    assert.equal(await answer({ jsonrpc: '2.0', method: 'notifications/initialized' }, session, 'https://x'), null);
    const bad = await answer({ jsonrpc: '2.0', id: 3, method: 'nope' }, session, 'https://x');
    assert.equal(bad.error.code, -32601);
    const unknownTool = await answer({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'propose_status_update', arguments: {} } }, session, 'https://x');
    assert.equal(unknownTool.result.isError, true);
});

// ---- changes through the connector: same checks and same status update as the ERP ----
const STAFF = { id: 'u1', role: 'staff', branch: 'ALFSNY', full_name: 'Ali Hassan' };
const staff = { user: { id: 'u1' }, role: 'staff', branch: 'ALFSNY', employee: STAFF };
const STATUSES = [
    { code: 'IN_TRANSIT', label: 'In Transit', stage: 5, sort: 500, is_exception: false, requires: [] },
    { code: 'ASSIGNED_DELIVERY_AGENT', label: 'Assigned Delivery Agent', stage: 7, sort: 705, is_exception: false, requires: ['delivery_docket'] }
];
const BOOKINGS = [
    { id: 1, awb: '3131908', branch_code: 'ALFSNY', consignee: 'A', dest_country: 'India', current_status: 'Booked', current_status_code: 'BOOKED', current_stage: 1, pieces: 3,
      booking_pieces: [{ piece_no: 1, weight: 6.4 }, { piece_no: 2, weight: 16.7 }, { piece_no: 3, weight: 10.2 }] },
    { id: 2, awb: '3131909', branch_code: 'ALFSNY', consignee: 'B', dest_country: 'India', current_status: 'Booked', current_status_code: 'BOOKED', current_stage: 1 },
    { id: 3, awb: '3131910', branch_code: 'ALFMCT', consignee: 'C', dest_country: 'India', current_status: 'Booked', current_status_code: 'BOOKED', current_stage: 1 }
];
function fakeErp() {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u)), method = opts.method || 'GET';
        const body = typeof opts.body === 'string' ? JSON.parse(opts.body) : undefined;
        calls.push({ url, method, body });
        const json = (b, ok = true, status = 200) => ({ ok, status, json: async () => b, text: async () => JSON.stringify(b) });
        if (url.includes('/rest/v1/statuses')) {
            const code = /code=eq\.([A-Z_]+)/.exec(url)?.[1];
            return json(code ? STATUSES.filter(s => s.code === code) : STATUSES);
        }
        if (url.includes('/rest/v1/consolidations?mawb=')) return json(url.includes('176-12345675') ? [{ id: 9 }] : []);
        if (url.endsWith('/rest/v1/consolidations') && method === 'POST') return json([{ id: 9, mawb: body.mawb, kind: body.kind }]);
        if (url.includes('/rest/v1/consolidations?id=eq.9')) return json([{ id: 9, mawb: '176-12345675', branch_code: 'ALFSNY' }]);
        if (url.includes('/rest/v1/consolidation_items')) return json(BOOKINGS.slice(0, 2).map(b => ({ added_at: 'x', pieces: null, bookings: { ...b, booking_pieces: [] } })));
        if (url.includes('/rest/v1/bookings') && method === 'GET') {
            const m = /awb=in\.\(([^)]*)\)/.exec(url);
            const want = m ? m[1].replace(/"/g, '').split(',') : [];
            return json(BOOKINGS.filter(b => want.includes(b.awb)));
        }
        return json([]);
    };
    return calls;
}
const call = (name, args, s = staff) => answer({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } }, s, 'https://x');

test('update_status: one AWB, bulk AWBs, a whole MAWB; another branch\'s shipment is refused', async () => {
    let calls = fakeErp();
    let r = await call('update_status', { awbs: ['3131908'], status: 'In Transit' });
    assert.ok(!r.result.isError, JSON.stringify(r.result));
    assert.match(r.result.content[0].text, /1 shipment updated/);

    calls = fakeErp();
    r = await call('update_status', { awbs: ['3131908', '3131909'], status: 'in transit' });
    assert.ok(!r.result.isError, JSON.stringify(r.result));
    assert.match(r.result.content[0].text, /2 shipments updated/);

    calls = fakeErp();
    r = await call('update_status', { mawb: '176-12345675', status: 'In Transit' });
    assert.ok(!r.result.isError, JSON.stringify(r.result));
    assert.match(r.result.content[0].text, /2 shipments updated/);
    assert.ok(calls.some(c => c.url.includes('consolidations?mawb=')));

    fakeErp();
    r = await call('update_status', { mawb: 'NOPE-1', status: 'In Transit' });
    assert.equal(r.result.isError, true);

    fakeErp();
    r = await call('update_status', { awbs: ['3131910'], status: 'In Transit' });
    assert.equal(r.result.isError, true);
    assert.match(r.result.content[0].text, /another branch/);

    fakeErp();
    r = await call('update_status', { awbs: ['3131908'], status: 'Assigned Delivery Agent' });
    assert.equal(r.result.isError, true);                              // that one goes through assign_delivery_agent
});

test('assign_delivery_agent: single and bulk, each its own docket or one for all; a missing docket is asked for', async () => {
    let calls = fakeErp();
    let r = await call('assign_delivery_agent', { agent: 'Delhivery', awbs: ['3131908'], docket: 'LR-1' });
    assert.ok(!r.result.isError, JSON.stringify(r.result));
    assert.match(r.result.content[0].text, /1 shipment updated/);

    calls = fakeErp();
    r = await call('assign_delivery_agent', { agent: 'Delhivery', items: [{ awb: '3131908', docket: 'LR-1' }, { awb: '3131909', docket: 'LR-2' }] });
    assert.ok(!r.result.isError, JSON.stringify(r.result));
    assert.match(r.result.content[0].text, /2 shipments updated/);
    const text = JSON.stringify(calls.filter(c => c.method !== 'GET').map(c => c.body));
    assert.ok(text.includes('LR-1') && text.includes('LR-2') && text.includes('Delhivery'));

    fakeErp();
    r = await call('assign_delivery_agent', { agent: 'Delhivery', awbs: ['3131908', '3131909'] });
    assert.equal(r.result.isError, true);
    assert.match(r.result.content[0].text, /docket/);
});

test('boxes: the delivery agent and status for some boxes of one shipment only; a wrong box number is refused', async () => {
    let calls = fakeErp();
    let r = await call('assign_delivery_agent', { agent: 'Delhivery', awbs: ['3131908'], boxes: [1], docket: '324804593' });
    assert.ok(!r.result.isError, JSON.stringify(r.result));
    assert.match(r.result.content[0].text, /box 1 of 3 \(6\.4 kg\)/);
    const rpc = calls.find(c => c.url.includes('/rpc/set_status_pieces'));
    assert.deepEqual(rpc?.body?.p_pieces, [1]);
    assert.ok(!calls.some(c => c.url.includes('/rpc/set_status?') || c.url.endsWith('/rpc/set_status')));   // not the whole shipment

    calls = fakeErp();
    r = await call('update_status', { items: [{ awb: '3131908', boxes: [2, 3] }], status: 'In Transit' });
    assert.ok(!r.result.isError, JSON.stringify(r.result));
    assert.deepEqual(calls.find(c => c.url.includes('/rpc/set_status_pieces'))?.body?.p_pieces, [2, 3]);

    calls = fakeErp();
    r = await call('update_status', { awbs: ['3131908'], boxes: [1, 2, 3], status: 'In Transit' });   // every box = the whole shipment
    assert.ok(!r.result.isError, JSON.stringify(r.result));
    assert.ok(calls.some(c => c.url.endsWith('/rpc/set_status')) && !calls.some(c => c.url.includes('set_status_pieces')));

    fakeErp();
    r = await call('assign_delivery_agent', { agent: 'Delhivery', awbs: ['3131908'], boxes: [5], docket: 'X1' });
    assert.equal(r.result.isError, true);
    assert.match(r.result.content[0].text, /no box 5/);
});

test('create_consolidation: empty, or loaded with whole shipments and some boxes; needs the number', async () => {
    let calls = fakeErp();
    let r = await call('create_consolidation', { mawb: 'BAG-77', kind: 'bag', dest_country: 'India' });
    assert.ok(!r.result.isError, JSON.stringify(r.result));
    assert.match(r.result.content[0].text, /BAG-77 created \(empty\)/);

    calls = fakeErp();
    r = await call('create_consolidation', { mawb: 'BAG-78', kind: 'bag', awbs: ['3131909'], items: [{ awb: '3131908', boxes: [1] }] });
    assert.ok(!r.result.isError, JSON.stringify(r.result));
    const add = calls.find(c => c.url.includes('/rpc/consolidation_add'));
    assert.deepEqual(add?.body?.p_awbs?.sort(), ['3131908', '3131909']);
    assert.deepEqual(add?.body?.p_pieces, { '3131908': [1] });

    fakeErp();
    r = await call('create_consolidation', { kind: 'bag' });
    assert.equal(r.result.isError, true);
    assert.match(r.result.content[0].text, /number/);
});

// ---------------------------------------------------------------- packing lists
function fakePacking() {
    let next = 100;
    const rows = [{ id: 1, booking_id: 1, piece_no: 1, item: 'Clothes', qty: 2, value: null }];
    const SHIP = { 1: { id: 1, awb: '3131908', shipper: 'S', consignee: 'A', dest_city: 'Kochi', dest_country: 'India', pieces: 3, boxes: null, branch_code: 'ALFSNY', booking_pieces: [{ piece_no: 1 }, { piece_no: 2 }, { piece_no: 3 }] },
        2: { id: 2, awb: '3131909', shipper: 'S', consignee: 'B', dest_city: 'Delhi', dest_country: 'India', pieces: 1, boxes: null, branch_code: 'ALFSNY', booking_pieces: [] },
        3: { id: 3, awb: '3131910', shipper: 'S', consignee: 'C', dest_city: 'Delhi', dest_country: 'India', pieces: 1, boxes: null, branch_code: 'ALFMCT', booking_pieces: [] } };
    const writes = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u)), method = opts.method || 'GET';
        const body = typeof opts.body === 'string' ? JSON.parse(opts.body) : undefined;
        const json = (b, ok = true, status = 200) => ({ ok, status, json: async () => b, text: async () => JSON.stringify(b) });
        if (url.includes('/rest/v1/bookings?or=(awb.eq.')) { const awb = /awb\.eq\.([^,]+),/.exec(url)[1]; return json(Object.values(SHIP).filter(b => b.awb === awb)); }
        if (url.includes('rpc/packing_top_items')) return json([]);
        if (url.includes('/rest/v1/packing_items')) {
            if (method !== 'GET') writes.push({ method, url, body });
            const id = /[?&]id=eq\.(\d+)/.exec(url)?.[1];
            const bid = /booking_id=eq\.(\d+)/.exec(url)?.[1];
            const piece = /piece_no=eq\.(\d+)/.exec(url)?.[1];
            const item = /item=ilike\.([^&]+)/.exec(url)?.[1];
            if (method === 'POST') { const r = { id: next++, value: null, ...body }; rows.push(r); return json([r]); }
            if (method === 'PATCH') { const r = rows.find(x => x.id === +id); Object.assign(r, body); return json([r]); }
            if (method === 'DELETE') { for (let i = rows.length - 1; i >= 0; i--) if ((id && rows[i].id === +id) || (!id && rows[i].booking_id === +bid && rows[i].piece_no === +piece)) rows.splice(i, 1); return json([]); }
            if (id) return json(rows.filter(x => x.id === +id).map(x => ({ ...x, bookings: { branch_code: SHIP[x.booking_id].branch_code } })));
            return json(rows.filter(x => x.booking_id === +bid && (!piece || x.piece_no === +piece) && (!item || x.item.toLowerCase() === item.toLowerCase())));
        }
        return json([]);
    };
    return { rows, writes };
}
const out = (r) => JSON.parse(r.result.content[0].text);

test('packing list: read; add to one box, several boxes, every box; set; remove; clear; several shipments', async () => {
    const { rows } = fakePacking();
    let r = await call('get_packing_list', { awb: '3131908' });
    assert.deepEqual(out(r).boxes.map(b => [b.box, b.items.map(i => `${i.qty} ${i.item}`)]), [[1, ['2 Clothes']], [2, []], [3, []]]);

    r = await call('update_packing_list', { awb: '3131908', changes: [
        { op: 'add', box: 1, item: 'clothes', qty: 3 },                     // same item again: 2 + 3
        { op: 'add', boxes: [2, 3], item: 'Shoes', qty: 2 },
        { op: 'add', boxes: 'all', item: 'Dates', qty: 1, value: 5 },
        { op: 'add', awb: '3131909', box: 1, item: 'Books', qty: 4 }
    ] });
    let o = out(r);
    assert.equal(r.result.isError, undefined);
    assert.equal(o.done.length, 4);
    const box = (awb, n) => o.packing_lists.find(l => l.awb === awb).boxes.find(b => b.box === n).items.map(i => `${i.qty} ${i.item}`);
    assert.deepEqual([box('3131908', 1), box('3131908', 2), box('3131908', 3), box('3131909', 1)], [['5 Clothes', '1 Dates'], ['2 Shoes', '1 Dates'], ['2 Shoes', '1 Dates'], ['4 Books']]);

    r = await call('update_packing_list', { awb: '3131908', changes: [
        { op: 'set', boxes: [2, 3], item: 'Shoes', qty: 1 }, { op: 'set', box: 1, item: 'Toys', qty: 2 },
        { op: 'remove', boxes: 'all', item: 'Dates' }, { op: 'clear', box: 3 }
    ] });
    o = out(r);
    assert.deepEqual([box('3131908', 1), box('3131908', 2), box('3131908', 3)], [['5 Clothes', '2 Toys'], ['1 Shoes'], []]);
    assert.equal(rows.filter(x => x.booking_id === 1).length, 3);
});

test('packing list: checked before anything is saved; another branch\'s shipment refused', async () => {
    const { writes } = fakePacking();
    let r = await call('update_packing_list', { awb: '3131908', changes: [{ op: 'add', box: 1, item: 'Shoes' }, { op: 'add', box: 7, item: 'Toys' }] });
    assert.equal(r.result.isError, true);
    assert.match(r.result.content[0].text, /no box 7/);
    assert.equal(writes.length, 0);
    r = await call('update_packing_list', { awb: '3131908', changes: [{ op: 'remove', box: 2, item: 'Laptop' }] });
    assert.match(r.result.content[0].text, /not in box 2/);
    r = await call('update_packing_list', { awb: '3131908', changes: [{ op: 'add', box: 1 }] });
    assert.match(r.result.content[0].text, /which item/);
    r = await call('update_packing_list', { awb: '3131910', changes: [{ op: 'add', box: 1, item: 'Shoes' }] });
    assert.match(r.result.content[0].text, /not found/);
    assert.equal(writes.length, 0);
});

test('a custom date and time: Oman time unless a zone is given; never in the future; passed to the status update', async () => {
    const { eventTime } = await import('../api/_lib/ai-tasks.js');
    assert.equal(eventTime('2026-12-18 14:30'), '2026-12-18T10:30:00.000Z');
    assert.equal(eventTime('2026-12-18T14:30+05:30'), '2026-12-18T09:00:00.000Z');
    assert.equal(eventTime('2026-12-18'), '2026-12-18T08:00:00.000Z');
    assert.equal(eventTime(''), null);
    assert.throws(() => eventTime('yesterday'), /not a date/);
    assert.throws(() => eventTime('2999-01-01 10:00'), /future/);
    const calls = fakeErp();
    let r = await call('update_status', { awbs: ['3131908'], status: 'In Transit', event_at: '2026-12-18 14:30' });
    assert.equal(r.result.isError, undefined);
    const rpc = calls.find(c => c.url.includes('rpc/set_status'));
    assert.equal(rpc.body.p_event_at, '2026-12-18T10:30:00.000Z');
    assert.ok(JSON.parse(r.result.content[0].text).shipments.some(l => /time: 18 Dec 2026, 14:30 \(Oman time\)/.test(l)));
    r = await call('assign_delivery_agent', { agent: 'Delhivery', awbs: ['3131908'], docket: 'LR-1', event_at: '2999-01-01 10:00' });
    assert.match(r.result.content[0].text, /Not done: .*future/);
});
