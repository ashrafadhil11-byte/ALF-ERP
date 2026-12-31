// Run: node --test tests/
// New delivery / forwarding agents: 17TRACK or by hand, asked once. 17TRACK: many numbers per request, plain reasons.
import test from 'node:test';
import assert from 'node:assert';
import CONNECTORS from '../api/_lib/integrations/connectors.js';
import { agentKey, noteAgents, rankCouriers, trackingOf } from '../api/_lib/agentTracking.js';
import { runCarrierSync } from '../api/_lib/carrier-sync.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';
const T = CONNECTORS['17track'];
T.gap = 0; T.busy = 0;
const rows = { DPWORLD: { key: 'DPWORLD', method: '17track', carrier_code: 101302 }, RAGHU: { key: 'RAGHU', method: 'manual' }, NEWONE: { key: 'NEWONE', method: null } };
const item = (number, text = 'Out for delivery') => ({ number, track_info: { tracking: { providers: [{ events: [{ time_iso: '2026-12-30T10:00:00+05:30', description: text, location: 'Kochi' }] }] } } });

test('a name: our own connection, 17TRACK, by hand, or not answered yet', () => {
    assert.equal(agentKey(' dp-World '), 'DPWORLD');
    assert.deepEqual(['SMSA Express', 'DP WORLD', 'raghu', 'New One', 'Never seen', ''].map(n => trackingOf(n, rows)),
        [{ carrier: 'smsa' }, { carrier: '17track', code: 101302 }, { carrier: 'manual' }, { carrier: 'ask' }, { carrier: 'ask' }, { carrier: 'manual' }]);
});

test('17TRACK: 40 numbers a request, unknown ones registered with the courier, each its own answer', async () => {
    const calls = [];
    const call = async (ep, { list }) => {
        calls.push([ep, list.length, list[0]]);
        if (ep === 'track') return { code: 0, data: { accepted: list.filter(x => x.number === 'N0').map(x => item(x.number)), rejected: list.filter(x => x.number !== 'N0').map(x => ({ number: x.number, error: { code: x.number === 'N1' ? -18010012 : x.number === 'N2' ? -18019909 : -18019902 } })) } };
        if (ep === 'register') return { code: 0, data: { accepted: list.filter(x => !['N3', 'N4'].includes(x.number)), rejected: [{ number: 'N3', error: { code: -18019908 } }, { number: 'N4', error: { code: -18019901 } }].filter(r => list.some(x => x.number === r.number)) } };
        return { code: 0, data: { accepted: list, rejected: [] } };
    };
    const out = await T.fetchMany({ call }, [...Array.from({ length: 45 }, (_, i) => ({ number: `N${i}`, carrier: 101302 })), { number: 'N0', carrier: 101302 }]);
    assert.deepEqual(calls.map(c => c.slice(0, 2)), [['track', 40], ['register', 37], ['changeCarrier', 1], ['track', 5], ['register', 5]]);
    assert.deepEqual(calls[1][2], { number: 'N3', carrier: 101302 });
    assert.equal(out.size, 45);
    assert.equal(out.get('N0').events[0].code, 'OUT_FOR_DELIVERY');
    assert.match(out.get('N1').error, /does not accept this number/);
    assert.deepEqual([out.get('N2').waiting, out.get('N4').waiting, out.get('N40').waiting], [true, true, true]);
    assert.match(out.get('N3').error, /quota is used up/);
});

test('17TRACK: too fast is tried once more; a refusal is explained, also with code 0', async () => {
    let n = 0;
    const busy = Object.assign(new Error('HTTP 429'), { status: 429 });
    assert.equal((await T.fetchMany({ call: async () => { if (!n++) throw busy; return { code: 0, data: { accepted: [item('A')] } }; } }, [{ number: 'A' }])).get('A').events.length, 1);
    assert.match((await T.fetchMany({ call: async () => { throw busy; } }, [{ number: 'A' }])).get('A').error, /busy/);
    assert.match((await T.fetchMany({ call: async () => ({ code: 0, data: { errors: [{ code: -18010002, message: 'x' }] } }) }, [{ number: 'A' }])).get('A').error, /does not accept our key/);
});

test('17TRACK: DP World gives Indian time without a zone; a person is never a place', () => {
    const ev = (x) => ({ time_iso: '2026-12-31T14:09:00+04:00', time_utc: '2026-12-31T10:09:00Z', time_raw: { date: '2026-12-31', time: '14:09:00', timezone: null }, description: 'Out For Delivery', location: 'Kolkata', sub_status: 'OutForDelivery_Other', ...x });
    const of = (key, e) => T.eventsOf({ number: 'A', carrier: key, track_info: { tracking: { providers: [{ provider: { key }, events: [e] }] } } })[0];
    assert.equal(of(101302, ev()).at, '2026-12-31T08:39:00.000Z');
    assert.equal(of(101302, ev({ time_raw: { date: '2026-12-31', time: null } })).at, '2026-12-31T10:09:00.000Z');
    assert.equal(of(100001, ev()).at, '2026-12-31T10:09:00.000Z');
    assert.deepEqual([of(101302, ev({ sub_status: 'InfoReceived', location: 'SOME PERSON' })).location, of(101302, ev()).location], [null, 'Kolkata']);
});

test('17TRACK test button never registers a number', async () => {
    const eps = [];
    const r = await T.test({ input: { value: 'A' }, call: async (ep) => { eps.push(ep); return { code: 0, data: { accepted: [], rejected: [{ number: 'A', error: { code: -18019902 } }] } }; } });
    assert.deepEqual([r.ok, eps], [true, ['track']]);
});

const B = (id, awb, agent, docket, x = {}) => ({ id, awb, branch_code: 'SLL', carrier: '17track', carrier_error: 'HTTP 429', fwd_agent: null, fwd_docket: null, delivery_agent: agent, delivery_docket: docket, ...x });
function db({ bookings, agents = Object.values(rows), agentsFail }) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u)), body = opts.body ? JSON.parse(opts.body) : null;
        calls.push({ url, method: opts.method || 'GET', body });
        const json = (b, ok = true, status = 200) => ({ ok, status, json: async () => b, text: async () => JSON.stringify(b) });
        if (url.includes('/bookings?archived')) return json(url.includes('eq.RETURNED_TO_SHIPPER') ? [] : bookings);
        if (url.includes('/integrations?kind=eq.carrier')) return json([{ id: 'i17', adapter: '17track', active: true, secret: { api_key: 'k' }, config: {} }]);
        if (url.includes('/agent_tracking?select')) return agentsFail ? json({}, false, 500) : json(agents);
        if (url.includes('/consolidations?mawb')) return json([{ mawb: 'ALF101EGL02' }]);
        if (url.includes('api.17track.net') && url.includes('gettrackinfo')) return json({ code: 0, data: { accepted: body.map(x => item(x.number)), rejected: [] } });
        if (url.includes('rpc/apply_carrier_events')) return json({ added: 1, moved: 0 });
        return json([]);
    };
    return calls;
}

test('sync: only real courier numbers go to 17TRACK, in one request; by-hand and new agents are left out and their old errors cleared', async () => {
    const calls = db({ bookings: [B('b1', '32216177', 'DP World', '1846831584'), B('b2', '3241024', 'DP World', '1846831591'), B('b3', '32216182', 'Raghu', '32216182'),
        B('b4', '3251999', 'Brand New', 'BN1'), B('b5', '31216460', 'DP World', 'ALF101EGL02'), B('b6', '31216461', 'DP World', '31216461'), B('b7', '3', 'Raghu', '9', { carrier: 'manual', carrier_error: null })] });
    const r = await runCarrierSync();
    const sent = calls.filter(c => c.url.includes('api.17track.net'));
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].body, [{ number: '1846831584', carrier: 101302 }, { number: '1846831591', carrier: 101302 }]);
    assert.deepEqual([r.found, r.checked, r.updated, r.manual, r.waiting], [7, 4, 2, 2, 1]);
    assert.deepEqual(r.errors.map(e => e.awb), ['31216460', '31216461']);
    assert.match(r.errors[0].error, /our own number/);
    const group = calls.filter(c => c.method === 'PATCH' && c.url.includes('bookings?id=in.')).map(c => [c.url.match(/in\.\((.*)\)/)[1], c.body]);
    assert.deepEqual(group, [['b3', { carrier: 'manual', carrier_error: null }], ['b4', { carrier: 'ask', carrier_error: null }]]);
    const noted = calls.find(c => c.method === 'POST' && c.url.includes('agent_tracking'));
    assert.deepEqual(noted.body.map(a => [a.key, a.kind, a.branch_code]), [['BRANDNEW', 'delivery', 'SLL']]);
});

test('sync: when the answers cannot be read, nothing is asked, cleared or marked', async () => {
    const calls = db({ agentsFail: true, bookings: [B('b1', '1', 'DP World', '1846831584'), B('b3', '3', 'Raghu', '3')] });
    const r = await runCarrierSync();
    assert.deepEqual([r.checked, r.manual, r.waiting], [0, 0, 0]);
    assert.ok(!calls.some(c => c.method !== 'GET'));
});

test('noteAgents: our own couriers are never asked about; a failure never stops the save', async () => {
    const calls = db({ bookings: [] });
    assert.deepEqual(await noteAgents([{ name: 'Delhivery', kind: 'delivery' }, { name: '', kind: 'forwarding' }]), []);
    assert.equal(calls.length, 0);
    globalThis.fetch = async () => { throw new Error('down'); };
    assert.deepEqual(await noteAgents([{ name: 'X', kind: 'delivery' }]), []);
});

test('courier search: the exact name first', () => {
    const list = [{ code: 1, name: 'Shree Maruti Courier' }, { code: 2, name: 'DP WORLD' }, { code: 3, name: 'DP World Express' }, { code: 4, name: 'Eagle Post' }];
    assert.deepEqual(rankCouriers(list, 'dp world').map(c => [c.code, c.exact]), [[2, true], [3, false]]);
    assert.deepEqual(rankCouriers(list, 'maruti').map(c => c.code), [1]);
    assert.deepEqual(rankCouriers(list, 'raghu'), []);
});
