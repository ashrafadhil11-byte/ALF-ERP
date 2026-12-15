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

test('tools: reading tools + search / fetch; the only changes are update_status and assign_delivery_agent', () => {
    const t = toolList();
    const names = t.map(x => x.name);
    assert.ok(names.includes('find_shipments') && names.includes('search') && names.includes('fetch'));
    assert.ok(!names.some(n => n.startsWith('propose_') || n === 'add_todo' || n === 'more_tools'));
    assert.ok(t.every(x => x.inputSchema?.type === 'object'));
    assert.deepEqual(t.filter(x => x.annotations?.readOnlyHint !== true).map(x => x.name).sort(), ['assign_delivery_agent', 'update_status']);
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
    { id: 1, awb: '3131908', branch_code: 'ALFSNY', consignee: 'A', dest_country: 'India', current_status: 'Booked', current_status_code: 'BOOKED', current_stage: 1 },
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
