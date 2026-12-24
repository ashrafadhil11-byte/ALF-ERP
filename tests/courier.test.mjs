// Run: node --test tests/     Booking a shipment with a courier: never twice, never by the wrong person, never a test as real.
import test from 'node:test';
import assert from 'node:assert';
import courier, { countryCode, courierSaid, surelyNotBooked } from '../api/_routes/courier.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';
const res = () => ({ code: 200, statusCode: 200, status(c) { this.code = c; this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const MANAGER = { id: 'u1', role: 'branch_manager', branch: 'ALFSLL', full_name: 'Sara' };
const SHIP = { id: 'b1', awb: '311000123', branch_code: 'ALFSLL', consignee: 'Sample Receiver', dest_city: 'Riyadh', dest_country: 'Saudi Arabia', weight: 25, chargeable_weight: 40, pieces: 2, current_status_code: 'BOOKED', current_stage: 1, current_sort: 110, booking_pieces: [{ piece_no: 1, weight: 14.2 }, { piece_no: 2, weight: 11.6 }] };
const BOOK = { action: 'book', awb: '311000123', courier: 'smsa', service: 'EIDL', receiver: { name: 'Sample Receiver', phone: '+966500000000', address: 'King Fahd Road, Olaya', city: 'Riyadh', postal_code: '12211' }, contents: 'Clothes x 12', value: 85, cost: '18.5' };
const GOOD = { sawb: '231056789010', waybills: [{ awb: '231056789011', awbFile: 'JVBERi0=' }, { awb: '231056789012', awbFile: 'JVBERi0=' }] };

function fake({ employee = MANAGER, mode = 'live', ship = SHIP, smsa = () => [200, GOOD], claim = 201, row, rpcFail, older } = {}) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u)), method = opts.method || 'GET', body = typeof opts.body === 'string' ? JSON.parse(opts.body) : undefined;
        calls.push({ url, method, body, headers: opts.headers });
        const json = (b, status = 200) => ({ ok: status < 400, status, json: async () => b, text: async () => typeof b === 'string' ? b : JSON.stringify(b) });
        if (/smsaexpress\.com|ecomapis-sandbox/.test(url)) { const out = smsa(url, method, body); if (out instanceof Error) throw out; return json(out[1], out[0]); }
        if (url.includes('/auth/v1/user')) return json({ id: employee.id, email: 'a@b.c' });
        if (url.includes('/rest/v1/employees')) return json([employee]);
        if (url.includes('/integrations?adapter=eq.smsa')) return json([{ adapter: 'smsa', active: true, config: { booking: mode }, secret: { api_key: 'LIVE', test_key: 'TEST' } }]);
        if (url.includes('/bookings?awb=eq.')) return json(ship ? [ship] : []);
        if (url.includes('/branches?')) return json([{ country: 'Oman', location: 'Salalah', address: 'Main Street, Salalah', phone_number: '+96890000000', postal_code: '211', currency: 'OMR' }]);
        if (url.includes('/suppliers?')) return json([{ id: 7, name: 'SMSA Express' }]);
        if (url.includes('/courier_bookings') && method === 'POST') return json(claim === 201 ? [{ id: 5, created_at: new Date().toISOString() }] : { code: '23505' }, claim);
        if (url.includes('/courier_bookings?id=eq.') && method === 'GET') return json(row ? [{ id: 5, courier: 'smsa', test: false, courier_awb: '231056789010', pieces: [], created_at: new Date().toISOString(), bookings: { awb: SHIP.awb, branch_code: 'ALFSLL', current_stage: 1, current_sort: 110 }, ...row }] : []);
        if (older && url.includes('&courier_awb=eq.')) return json([{ id: 4 }]);
        if (rpcFail && url.includes(`/rpc/${rpcFail}`)) return json({ message: 'no' }, 400);
        return json(url.includes('/rpc/') ? {} : []);
    };
    const toSmsa = () => calls.filter(c => /smsaexpress\.com|ecomapis-sandbox/.test(c.url));
    const rpcs = () => calls.filter(c => c.url.includes('/rpc/')).map(c => c.url.split('/rpc/')[1]);
    const saved = () => calls.filter(c => c.method === 'PATCH' && c.url.includes('courier_bookings')).map(c => c.body.status).filter(Boolean);
    return { calls, toSmsa, rpcs, saved };
}
const call = async (method, body, query = {}) => { const r = res(); await courier({ method, query, body, headers: { authorization: 'Bearer t' } }, r); return r; };

test('courier: counter staff and signed-out people cannot open or book', async () => {
    const f = fake({ employee: { ...MANAGER, role: 'staff' } });
    assert.equal((await call('GET', undefined, { awb: '311000123' })).code, 403);
    assert.equal((await call('POST', BOOK)).code, 403);
    const r = res(); await courier({ method: 'POST', query: {}, body: BOOK, headers: {} }, r);
    assert.equal(r.code, 401);
    assert.equal(f.toSmsa().length, 0);
});

test('courier: a manager only reaches shipments of the own branch, head office all', async () => {
    let f = fake({ ship: { ...SHIP, branch_code: 'ALFSNY' } });
    assert.equal((await call('POST', BOOK)).code, 404);
    assert.equal(f.toSmsa().length, 0);
    fake({ row: { status: 'booked', bookings: { awb: 'x', branch_code: 'ALFSNY' } } });
    assert.equal((await call('GET', undefined, { labels: '5' })).code, 404);
    assert.equal((await call('POST', { action: 'cancel', id: 5, reason: 'wrong' })).code, 404);
    f = fake({ employee: { ...MANAGER, role: 'head_office', branch: 'HQ' }, ship: { ...SHIP, branch_code: 'ALFSNY' } });
    assert.equal((await call('POST', BOOK)).code, 200);
});

test('courier: a live booking sends the real weight, keeps the number, sets the status and records the cost', async () => {
    const f = fake();
    const r = await call('POST', BOOK);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.equal(r.body.courier_awb, '231056789010');
    assert.deepEqual(r.body.warnings, []);
    const [s] = f.toSmsa();
    assert.equal(f.toSmsa().length, 1);
    assert.equal(s.url, 'https://ecomapis.smsaexpress.com/api/shipment/b2c/new');
    assert.equal(s.headers.apikey, 'LIVE');
    assert.equal(s.body.ServiceCode, 'EIDL');
    assert.equal(s.body.Weight, 25.8);                       // 14.2 + 11.6: not the 40 kg it is charged as
    assert.equal(s.body.Parcels, 2);
    assert.equal(s.body.ConsigneeAddress.Country, 'SA');
    assert.equal(s.body.ShipperAddress.Country, 'OM');
    assert.equal(s.body.OrderNumber, '311000123');
    // the attempt is saved before the courier is asked
    const claimAt = f.calls.findIndex(c => c.method === 'POST' && c.url.includes('/courier_bookings')), askAt = f.calls.findIndex(c => c.url.includes('b2c/new'));
    assert.ok(claimAt >= 0 && claimAt < askAt);
    assert.deepEqual(f.rpcs(), ['courier_booking_done', 'set_status', 'courier_booking_cost']);
});

test('courier: a test booking goes to the test system only, with the test key, and changes nothing else', async () => {
    const f = fake({ mode: 'test' });
    const r = await call('POST', BOOK);
    assert.equal(r.code, 200);
    assert.equal(r.body.test, true);
    assert.ok(f.toSmsa().every(c => c.url.startsWith('https://ecomapis-sandbox.azurewebsites.net/') && c.headers.apikey === 'TEST'));
    assert.deepEqual(f.rpcs(), ['courier_booking_done']);    // no status, no cost
    assert.equal(f.calls.find(c => c.method === 'POST' && c.url.includes('/courier_bookings')).body.test, true);
});

test('courier: booking is off until the super admin switches it on; DHL and Aramex are not connected yet', async () => {
    const f = fake({ mode: '' });
    assert.equal((await call('POST', BOOK)).code, 400);
    assert.equal((await call('POST', { ...BOOK, courier: 'dhl' })).code, 400);
    assert.equal((await call('POST', { ...BOOK, courier: '__proto__' })).code, 400);
    const g = await call('GET', undefined, { awb: '311000123' });
    assert.deepEqual(g.body.couriers.map(c => c.state), ['off', 'soon', 'soon']);
    assert.equal(f.toSmsa().length, 0);
});

test('courier: a second tap is refused before the courier is asked', async () => {
    const f = fake({ claim: 409 });
    assert.equal((await call('POST', BOOK)).code, 409);
    assert.equal(f.toSmsa().length, 0);
});

test('courier: no answer, a server error or an unreadable reply is "check first", never "try again"', async () => {
    for (const smsa of [() => new Error('socket hang up'), () => [500, 'oops'], () => [200, { waybills: [] }]]) {
        const f = fake({ smsa });
        const r = await call('POST', BOOK);
        assert.equal(r.code, 202);
        assert.equal(r.body.unknown, true);
        assert.match(r.body.error, /Do not book again/);
        assert.equal(f.toSmsa().length, 1);
        assert.deepEqual(f.saved(), ['unknown']);
        assert.deepEqual(f.rpcs(), []);
    }
});

test('courier: a clear refusal says why and can be corrected and booked again', async () => {
    const f = fake({ smsa: () => [400, { title: 'Bad', errors: { 'ConsigneeAddress.City': ['City is not valid'] } }] });
    const r = await call('POST', BOOK);
    assert.equal(r.code, 422);
    assert.match(r.body.error, /City is not valid/);
    assert.deepEqual(f.saved(), ['failed']);
});

test('courier: booked but not saved here: the number is shown and nothing can be booked again', async () => {
    const f = fake({ rpcFail: 'courier_booking_done' });
    const r = await call('POST', BOOK);
    assert.equal(r.code, 202);
    assert.match(r.body.error, /231056789010/);
    assert.deepEqual(f.saved(), ['unknown']);
});

test('courier: the cost failing never loses the booking', async () => {
    fake({ rpcFail: 'courier_booking_cost' });
    const r = await call('POST', BOOK);
    assert.equal(r.code, 200);
    assert.equal(r.body.warnings.length, 1);
});

test('courier: shipments that must not be booked, and missing details', async () => {
    for (const change of [{ current_status_code: 'CANCELLED' }, { current_stage: 8 }, { archived: true }, { fwd_docket: 'X1' }, { weight: 0, booking_pieces: [] }]) {
        const f = fake({ ship: { ...SHIP, ...change } });
        assert.equal((await call('POST', BOOK)).code, 409, JSON.stringify(change));
        assert.equal(f.toSmsa().length, 0);
    }
    for (const bad of [{ receiver: { ...BOOK.receiver, postal_code: '' } }, { receiver: { ...BOOK.receiver, phone: '12' } }, { receiver: { ...BOOK.receiver, address: 'x' } }, { value: 0 }, { service: '' }, { service: 'EDDL' }, { contents: '' }, { cost: '-3' }]) {
        const f = fake();
        assert.equal((await call('POST', { ...BOOK, ...bad })).code, 400, JSON.stringify(bad));
        assert.equal(f.toSmsa().length, 0);
    }
});

test('courier: not answered → a manager enters the number, or says it was not made', async () => {
    let f = fake({ row: { status: 'unknown' } });
    assert.equal((await call('POST', { action: 'resolve', id: 5, booked: true, courier_awb: '12345678' })).code, 400);   // SMSA: 12 digits
    assert.equal((await call('POST', { action: 'resolve', id: 5, booked: true, courier_awb: '' })).code, 400);
    assert.equal((await call('POST', { action: 'resolve', id: 5, booked: true, courier_awb: '231056789010' })).code, 200);
    assert.ok(f.rpcs().includes('courier_booking_done'));
    f = fake({ row: { status: 'unknown' } });
    assert.equal((await call('POST', { action: 'resolve', id: 5, booked: false })).code, 200);
    assert.deepEqual(f.saved(), ['failed']);
    fake({ row: { status: 'pending' } });                    // still being asked right now
    assert.equal((await call('POST', { action: 'resolve', id: 5, booked: false })).code, 409);
    fake({ row: { status: 'pending', created_at: new Date(Date.now() - 5 * 60e3).toISOString() } });
    assert.equal((await call('POST', { action: 'resolve', id: 5, booked: false })).code, 200);
});

test('courier: a real booking is cancelled here only after a manager cancelled it with the courier; a test one freely', async () => {
    let f = fake({ row: { status: 'booked' } });
    assert.equal((await call('POST', { action: 'cancel', id: 5, reason: 'Customer changed mind' })).code, 409);
    assert.deepEqual(f.rpcs(), []);
    assert.equal((await call('POST', { action: 'cancel', id: 5, reason: '', with_courier: true })).code, 400);
    assert.equal((await call('POST', { action: 'cancel', id: 5, reason: 'Customer changed mind', with_courier: true })).code, 200);
    assert.deepEqual(f.rpcs(), ['courier_booking_cancel']);
    f = fake({ row: { status: 'booked', test: true } });
    assert.equal((await call('POST', { action: 'cancel', id: 5, reason: 'Only a test' })).code, 200);
    assert.equal(f.toSmsa().length, 0);
});

test('courier: looking up an unanswered booking by our reference', async () => {
    let f = fake({ row: { status: 'unknown', booking_id: 'b1' }, smsa: () => [200, { AWB: '231056789010', Reference: '311000123' }] });
    let r = await call('POST', { action: 'find', id: 5 });
    assert.equal(r.body.courier_awb, '231056789010');
    assert.match(f.toSmsa()[0].url, /\/api\/track\/reference\/311000123$/);
    assert.deepEqual(f.rpcs(), []);                           // only looks: the manager saves it
    fake({ row: { status: 'unknown', booking_id: 'b1' }, smsa: () => [404, 'not found'] });
    r = await call('POST', { action: 'find', id: 5 });
    assert.equal(r.code, 200); assert.equal(r.body.courier_awb, null);
    fake({ row: { status: 'unknown', booking_id: 'b1' }, smsa: () => new Error('down') });
    assert.equal((await call('POST', { action: 'find', id: 5 })).code, 502);
    fake({ row: { status: 'unknown', booking_id: 'b1' }, older: true, smsa: () => [200, { AWB: '231056789010' }] });
    assert.equal((await call('POST', { action: 'find', id: 5 })).body.courier_awb, null);
});

test('courier: labels are fetched again when we have none, from the system the booking was made in', async () => {
    const f = fake({ row: { status: 'booked', test: true, labels: [] } });
    const r = await call('GET', undefined, { labels: '5' });
    assert.equal(r.body.labels.length, 2);
    assert.match(f.toSmsa()[0].url, /^https:\/\/ecomapis-sandbox/);
});

test('courier: small helpers', () => {
    assert.equal(countryCode('Saudi Arabia'), 'SA'); assert.equal(countryCode('UAE'), 'AE'); assert.equal(countryCode('United Arab Emirates'), 'AE');
    for (const [n, c] of [['Oman', 'OM'], ['India', 'IN'], ['Bangladesh', 'BD'], ['Pakistan', 'PK'], ['Nepal', 'NP'], ['Kuwait', 'KW'], ['Qatar', 'QA'], ['Bahrain', 'BH'], ['Romania', 'RO'], ['Burundi', 'BI']]) assert.equal(countryCode(n), c);
    assert.equal(countryCode('Atlantis'), null);
    assert.equal(courierSaid({ body: '<html>x</html>', message: 'HTTP 502' }), 'HTTP 502');
    assert.equal(surelyNotBooked({ status: 400 }), true); assert.equal(surelyNotBooked({ status: 408 }), false); assert.equal(surelyNotBooked({}), false);
});
