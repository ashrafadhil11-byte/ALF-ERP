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

function fake({ employee = MANAGER, mode = 'live', ship = SHIP, office = {}, smsa = () => [200, GOOD], claim = 201, row, rpcFail, older, dhl } = {}) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u)), method = opts.method || 'GET', body = typeof opts.body === 'string' ? JSON.parse(opts.body) : undefined;
        calls.push({ url, method, body, headers: opts.headers });
        const json = (b, status = 200) => ({ ok: status < 400, status, json: async () => b, text: async () => typeof b === 'string' ? b : JSON.stringify(b) });
        if (/smsaexpress\.com|ecomapis-sandbox/.test(url)) { const out = smsa(url, method, body); if (out instanceof Error) throw out; return json(out[1], out[0]); }
        if (url.includes('express.api.dhl.com')) { const out = dhl(url, method, body); if (out instanceof Error) throw out; return json(out[1], out[0]); }
        if (url.includes('/integrations?adapter=eq.dhl')) return json(dhl ? [{ adapter: 'dhl', active: true, base_url: 'https://api-eu.dhl.com', config: { booking: mode, account_number: '123456789' }, secret: { api_key: 'TRACK', booking_user: 'user', booking_password: 'pass' } }] : []);
        if (url.includes('/auth/v1/user')) return json({ id: employee.id, email: 'a@b.c' });
        if (url.includes('/rest/v1/employees')) return json([employee]);
        if (url.includes('/integrations?adapter=eq.smsa')) return json([{ adapter: 'smsa', active: true, config: { booking: mode }, secret: { api_key: 'LIVE', test_key: 'TEST' } }]);
        if (url.includes('/bookings?awb=eq.')) return json(ship ? [ship] : []);
        if (url.includes('/branches?')) return json([{ country: 'Oman', location: 'Salalah', address: 'Main Street, Salalah', phone_number: '+96890000000', postal_code: '211', currency: 'OMR', ...office }]);
        if (url.includes('/suppliers?')) return json([{ id: 7, name: 'SMSA Express' }, { id: 8, name: 'DHL Express' }]);
        if (url.includes('/courier_bookings') && method === 'POST') return json(claim === 201 ? [{ id: 5, created_at: new Date().toISOString() }] : { code: '23505' }, claim);
        if (url.includes('/courier_bookings?id=eq.') && method === 'GET') return json(row ? [{ id: 5, courier: 'smsa', test: false, courier_awb: '231056789010', pieces: [], created_at: new Date().toISOString(), bookings: { awb: SHIP.awb, branch_code: 'ALFSLL', current_stage: 1, current_sort: 110 }, ...row }] : []);
        if (older && url.includes('&courier_awb=eq.')) return json([{ id: 4 }]);
        if (rpcFail && url.includes(`/rpc/${rpcFail}`)) return json({ message: 'no' }, 400);
        return json(url.includes('/rpc/') ? {} : []);
    };
    const toSmsa = () => calls.filter(c => /smsaexpress\.com|ecomapis-sandbox/.test(c.url));
    const rpcs = () => calls.filter(c => c.url.includes('/rpc/')).map(c => c.url.split('/rpc/')[1]);
    const saved = () => calls.filter(c => c.method === 'PATCH' && c.url.includes('courier_bookings')).map(c => c.body.status).filter(Boolean);
    const toDhl = () => calls.filter(c => c.url.includes('express.api.dhl.com'));
    return { calls, toSmsa, toDhl, rpcs, saved };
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

test('courier: booking is off until the super admin switches it on; Aramex is not connected yet', async () => {
    const f = fake({ mode: '' });
    assert.equal((await call('POST', BOOK)).code, 400);
    assert.equal((await call('POST', { ...BOOK, courier: 'dhl' })).code, 400);
    assert.equal((await call('POST', { ...BOOK, courier: '__proto__' })).code, 400);
    const g = await call('GET', undefined, { awb: '311000123' });
    assert.deepEqual(g.body.couriers.map(c => c.state), ['off', 'off', 'soon']);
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

// ---- DHL: its own prices first, box sizes and customs answers from the manager, never guessed ----
const DHL = { ...BOOK, courier: 'dhl', service: 'P', sizes: [[40, 30, 20], [50, 40, 30]], origin: 'OM', reason: 'gift' };
const DHL_GOOD = { shipmentTrackingNumber: '1234567890', packages: [{ trackingNumber: 'JD01' }, { trackingNumber: 'JD02' }], documents: [{ imageFormat: 'PDF', typeCode: 'label', content: 'JVBERi0=' }, { imageFormat: 'PDF', typeCode: 'invoice', content: 'JVBERi0=' }] };

test('dhl: prices come from our own account, cheapest first, and nothing is booked by asking', async () => {
    const f = fake({ dhl: () => [200, { products: [
        { productName: 'EXPRESS 12:00', productCode: 'Y', totalPrice: [{ currencyType: 'BILLC', priceCurrency: 'OMR', price: 38.9 }], deliveryCapabilities: { estimatedDeliveryDateAndTime: '2026-12-28T12:00:00' } },
        { productName: 'EXPRESS WORLDWIDE', productCode: 'P', totalPrice: [{ currencyType: 'PULCL', priceCurrency: 'OMR', price: 99 }, { currencyType: 'BILLC', priceCurrency: 'OMR', price: 31.25 }] },
        { productName: 'MEDICAL', productCode: 'Q', totalPrice: [{ currencyType: 'PULCL', priceCurrency: 'OMR', price: 5 }] }] }] });
    const r = await call('POST', { action: 'quote', awb: DHL.awb, courier: 'dhl', receiver: { city: 'Riyadh', postal_code: '12211' }, value: 85, sizes: DHL.sizes });
    assert.equal(r.code, 200, r.body.error);
    assert.deepEqual(r.body.quotes.map(q => [q.code, q.price]), [['P', 31.25], ['Y', 38.9], ['Q', null]]);     // the public price is never shown as ours
    assert.equal(r.body.quotes[1].arrives, '2026-12-28');
    const c = f.toDhl()[0];
    assert.equal(c.url, 'https://express.api.dhl.com/mydhlapi/rates');
    assert.equal(c.headers.Authorization, `Basic ${Buffer.from('user:pass').toString('base64')}`);
    assert.equal(c.headers['DHL-API-Key'], undefined);
    assert.deepEqual(c.body.packages, [{ weight: 14.2, dimensions: { length: 40, width: 30, height: 20 } }, { weight: 11.6, dimensions: { length: 50, width: 40, height: 30 } }]);
    assert.equal(f.calls.some(x => x.method === 'POST' && x.url.includes('/courier_bookings')), false);
    assert.deepEqual(f.rpcs(), []);
});

test('dhl: a live booking sends real weights, sizes and customs answers, and keeps the papers', async () => {
    const f = fake({ dhl: () => [201, DHL_GOOD] });
    const r = await call('POST', { ...DHL, cost: '31.25' });
    assert.equal(r.code, 200, r.body.error);
    assert.equal(r.body.courier_awb, '1234567890');
    const { url, body } = f.toDhl()[0];
    assert.equal(url, 'https://express.api.dhl.com/mydhlapi/shipments');
    assert.equal(body.productCode, 'P');
    assert.deepEqual(body.accounts, [{ typeCode: 'shipper', number: '123456789' }]);
    assert.deepEqual(body.customerReferences, [{ value: '311000123', typeCode: 'CU' }]);
    assert.match(body.plannedShippingDateAndTime, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d GMT\+04:00$/);
    const local = +new Date(body.plannedShippingDateAndTime.replace(' GMT', ''));
    assert.ok(local > Date.now() && local < Date.now() + 2 * 36e5);
    const x = body.content.exportDeclarations[0], item = x.lineItems[0];
    assert.equal(body.content.isCustomsDeclarable, true);
    assert.equal(item.price * item.quantity.value, body.content.declaredValue);
    assert.deepEqual([item.manufacturerCountry, item.exportReasonType, item.weight.grossValue], ['OM', 'gift', 25.8]);
    const done = f.calls.find(c => c.url.includes('/rpc/courier_booking_done')).body;
    assert.deepEqual([done.p_awb, done.p_agent, done.p_pieces, done.p_labels.map(l => l.name)], ['1234567890', 'DHL', ['JD01', 'JD02'], ['Labels', 'Customs invoice']]);
    assert.equal(f.calls.find(c => c.url.includes('/rpc/courier_booking_cost')).body.p_supplier_id, 8);
});

test('dhl: Gulf addresses go by city without a postcode, the code stays in the address text; other countries keep it', async () => {
    const ask = async (opts, receiver) => {
        const f = fake({ dhl: () => [200, { products: [{ productName: 'X', productCode: 'P' }] }], ...opts });
        const r = await call('POST', { action: 'quote', awb: DHL.awb, courier: 'dhl', receiver, value: 85, sizes: DHL.sizes });
        assert.equal(r.code, 200, r.body.error);
        return f.toDhl()[0].body.customerDetails;
    };
    assert.deepEqual(await ask({}, { city: 'Riyadh', postal_code: '12211' }), {
        shipperDetails: { postalCode: '', cityName: 'Salalah', countryCode: 'OM' }, receiverDetails: { postalCode: '', cityName: 'Riyadh', countryCode: 'SA' } });
    // DHL does not know Al Awqadain; it is in Salalah
    const india = await ask({ office: { location: 'Al Awqadain', postal_code: '217' }, ship: { ...SHIP, dest_country: 'India', dest_city: 'Kannur' } }, { city: 'Kannur', postal_code: '670561' });
    assert.deepEqual(india, { shipperDetails: { postalCode: '', cityName: 'Salalah', countryCode: 'OM' }, receiverDetails: { postalCode: '670561', cityName: 'Kannur', countryCode: 'IN' } });
    // from our Duqm branch: Muscat. To a receiver in Duqm: never Muscat, in the prices and in the booking
    const duqm = { location: 'Duqm', postal_code: '716' }, kannur = { location: 'Kannur', country: 'India', postal_code: '670561' };
    const toDuqm = { ...SHIP, dest_country: 'Oman', dest_city: 'Duqm' };
    assert.equal((await ask({ office: duqm }, { city: 'Riyadh', postal_code: '12211' })).shipperDetails.cityName, 'Muscat');
    assert.equal((await ask({ office: kannur, ship: toDuqm }, { city: 'Duqm', postal_code: '716' })).receiverDetails.cityName, 'Duqm');
    const booked = async (opts, receiver) => { const g = fake({ dhl: () => [201, DHL_GOOD], ...opts }); const r = await call('POST', { ...DHL, receiver: { ...DHL.receiver, ...receiver } }); assert.equal(r.code, 200, r.body.error); return g.toDhl()[0].body.customerDetails; };
    assert.equal((await booked({ office: duqm })).shipperDetails.postalAddress.cityName, 'Muscat');
    assert.equal((await booked({ office: kannur, ship: toDuqm }, { city: 'Duqm', postal_code: '716' })).receiverDetails.postalAddress.cityName, 'Duqm');
    const f = fake({ dhl: () => [201, DHL_GOOD] });
    assert.equal((await call('POST', DHL)).code, 200);
    const to = f.toDhl()[0].body.customerDetails.receiverDetails.postalAddress;
    assert.deepEqual(to, { postalCode: '', cityName: 'Riyadh', countryCode: 'SA', addressLine1: 'King Fahd Road, Olaya 12211' });
});

test('dhl: a test booking goes to the test address and changes nothing', async () => {
    const f = fake({ mode: 'test', dhl: () => [201, DHL_GOOD] });
    assert.equal((await call('POST', { ...DHL, cost: '31.25' })).code, 200);
    assert.equal(f.toDhl()[0].url, 'https://express.api.dhl.com/mydhlapi/test/shipments');
    assert.deepEqual(f.rpcs(), ['courier_booking_done']);
});

test('dhl: missing sizes, customs answers or box weights stop it before DHL is asked', async () => {
    for (const bad of [{ sizes: undefined }, { sizes: [[40, 30, 20]] }, { sizes: [[40, 30, 20], [50, 0, 30]] }, { service: '' }, { service: 'p; x' }, { origin: '' }, { origin: 'oman' }, { origin: 'ZZ' }, { reason: '' }, { reason: 'constructor' }, { contents: '\u0645\u0644\u0627\u0628\u0633' }, { receiver: { ...DHL.receiver, address: 'A long street name '.repeat(10) } }]) {
        const f = fake({ dhl: () => [201, DHL_GOOD] });
        assert.equal((await call('POST', { ...DHL, ...bad })).code, 400, JSON.stringify(bad));
        assert.equal(f.toDhl().length, 0);
    }
    const f = fake({ dhl: () => [201, DHL_GOOD], ship: { ...SHIP, booking_pieces: [{ piece_no: 1, weight: 14.2 }, { piece_no: 2, weight: null }] } });
    assert.equal((await call('POST', DHL)).code, 400);
    assert.equal(f.toDhl().length, 0);
});

test('dhl: documents need no customs papers', async () => {
    const f = fake({ dhl: () => [201, DHL_GOOD], ship: { ...SHIP, package_type: 'Document' } });
    assert.equal((await call('POST', { ...DHL, origin: '', reason: '' })).code, 200);
    const c = f.toDhl()[0].body;
    assert.equal(c.content.isCustomsDeclarable, false);
    assert.equal(c.content.exportDeclarations, undefined);
});

test('dhl: a refusal shows DHL\'s own reason; no answer is never booked again', async () => {
    let f = fake({ dhl: () => [422, { title: 'Unprocessable Entity', message: 'Unprocessable Entity', detail: 'Multiple problems found', additionalDetails: ['#/content: postalCode is wrong'] }] });
    let r = await call('POST', DHL);
    assert.equal(r.code, 422);
    assert.match(r.body.error, /postalCode is wrong/);
    assert.deepEqual(f.saved(), ['failed']);
    f = fake({ dhl: () => new Error('socket closed') });
    r = await call('POST', DHL);
    assert.equal(r.code, 202);
    assert.deepEqual(f.saved(), ['unknown']);
    assert.equal(f.toDhl().length, 1);
});

test('dhl: looks up our reference, wants 10 digits, and says it cannot print a label again', async () => {
    let f = fake({ row: { courier: 'dhl', status: 'unknown', booking_id: 'b1' }, dhl: () => [200, { shipments: [{ shipmentTrackingNumber: '1111111111', shipmentTimestamp: '2026-12-20T10:00:00' }, { shipmentTrackingNumber: '2222222222', shipmentTimestamp: '2026-12-24T10:00:00' }] }] });
    assert.equal((await call('POST', { action: 'find', id: 5 })).body.courier_awb, '2222222222');
    assert.match(f.toDhl()[0].url, /shipmentReference=311000123.*shipperAccountNumber=123456789/);
    assert.equal((await call('POST', { action: 'resolve', id: 5, booked: true, courier_awb: '231056789010' })).code, 400);
    f = fake({ row: { courier: 'dhl', status: 'booked' }, dhl: () => [200, {}] });
    assert.equal((await call('GET', undefined, { labels: '5' })).code, 409);
    assert.equal(f.toDhl().length, 0);
});

test('dhl: needs its login and account number', async () => {
    const real = fake({ dhl: () => [201, DHL_GOOD] });
    const inner = globalThis.fetch;
    globalThis.fetch = async (u, o) => String(u).includes('adapter=eq.dhl') ? { ok: true, status: 200, json: async () => [{ adapter: 'dhl', active: true, config: { booking: 'live' }, secret: { api_key: 'TRACK', booking_user: 'user', booking_password: 'pass' } }] } : inner(u, o);
    assert.equal((await call('POST', DHL)).code, 400);
    assert.equal(real.toDhl().length, 0);
});
