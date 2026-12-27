// Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert';
import bookings from '../api/_routes/bookings.js';
import status from '../api/_routes/status.js';
import { cleanOrderNo } from '../api/_lib/booking-map.js';
import CONNECTORS, { alfarhaPhone, alfarhaItems } from '../api/_lib/integrations/connectors.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';

function fake(employee, routes = {}) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = String(u);
        calls.push({ url: decodeURIComponent(url), opts });
        const json = (body, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body, text: async () => JSON.stringify(body) });
        if (url.includes('/auth/v1/user')) return json({ id: 'u1', email: 'a@b.c' });
        if (url.includes('/rest/v1/employees')) return json([employee]);
        for (const [part, fn] of Object.entries(routes)) if (decodeURIComponent(url).includes(part)) { const out = fn(url, opts); return out && out.__fail ? json(out.__fail, false) : json(out); }
        return json([]);
    };
    return calls;
}
const res = () => ({ code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
const req = (method, { query = {}, body } = {}) => ({ method, query, body, headers: { authorization: 'Bearer t' } });

// Response copied from the Al-Farha Online API document (totals sit OUTSIDE data[0]).
const DOC_RESPONSE = {
    response: 'success',
    data: [{ o_unique_id: '412 0431', order_date: '2024-09-16', booking_branch: 'AL-FARHA CARGO SALALAH', cargotype: 'AIR', order_from: 'Oman',
        sender_name: 'SANGITA TAMANG', sender_id: '120979611', sender_phone: '99419783', sender_whatsappno: '',
        receiver_name: 'SUBASH TAMANG', receiver_mobile: '9843468814', receiver_aadhar_id: '', receiver_housename: 'X',
        receiver_postoffice: 'BHAKTAPUR', receiver_pincode: 0, receiver_street: 'GATTTHAGHAR  MARG BISAUNI RESTO',
        receiver_district: 'BHAKTAPUR', receiver_state: 'BAGMATI PROVINCE', receiver_country: 'Nepal', receiver_landmark: '', receiver_whatsapp: '9749719785' }],
    total_box: 1,
    total_weight: 21.5
};

test('alfarhaonline.toBooking: maps the documented response', () => {
    const r = CONNECTORS.alfarhaonline.toBooking(DOC_RESPONSE, '412 0431', { branch_code: 'SLL', location: 'Salalah' });
    assert.deepEqual(
        [r.awb, r.external_ref, r.shipper, r.shipper_phone, r.consignee, r.consignee_phone, r.dest_city, r.dest_country, r.package_type, r.pieces, r.weight, r.origin_city],
        ['4120431', '4120431', 'Sangita Tamang', '+968 99419783', 'Subash Tamang', '+977 9843468814', 'Bhaktapur', 'Nepal', 'Air Freight', 1, 21.5, 'Salalah']);
    assert.equal(r.consignee_address, 'GATTTHAGHAR  MARG BISAUNI RESTO, BHAKTAPUR, BHAKTAPUR, BAGMATI PROVINCE'); // "X" and pincode 0 dropped
    assert.equal(r.raw.total_weight, 21.5);
    assert.equal(cleanOrderNo(" 'x 1 "), 'X1');
});

const ORDER = { response: 'success', data: [{ o_unique_id: 'ALF1', sender_name: 'A', receiver_name: 'B', receiver_country: 'Nepal' }] };
test('alfarhaonline: phones get the code of the order country; invoice total and items from the updated API', () => {
    assert.equal(alfarhaPhone('91607441', 'Oman'), '+968 91607441');
    assert.equal(alfarhaPhone('6201902617', 'India'), '+91 6201902617');
    assert.equal(alfarhaPhone('916201902617', 'India'), '+91 6201902617');     // sent with its code, no +
    assert.equal(alfarhaPhone('9198765432', 'India'), '+91 9198765432');       // 10 digits: a number that starts with 91
    assert.equal(alfarhaPhone('096891607441', 'Oman'), '+968 91607441');
    assert.equal(alfarhaPhone('+91 98765 43210', 'Oman'), '+919876543210');    // has its own code
    assert.equal(alfarhaPhone('', 'Oman'), null);
    // another country's number with its code and no + (0650105: a Saudi number on an Oman order) keeps its own code
    assert.equal(alfarhaPhone('966506210546', 'Oman'), '+966 506210546');
    assert.equal(alfarhaPhone('00966506210546', 'Oman'), '+966506210546');
    assert.equal(alfarhaPhone('919876543210', 'Oman'), '+91 9876543210');
    assert.equal(alfarhaPhone('9123456', 'Oman'), '+968 9123456');             // no other country fits: as before
    assert.equal(alfarhaItems({ order_item: [{ items: 'CLOTHS, UTENSILLS,', unit: 'KG' }, { items: 'cloths; toys' }] }), 'Cloths, Utensills, Toys');
    const resp = { response: 'success', data: [{ o_unique_id: '322 16245', order_from: 'Oman', sender_name: 'NANHE KUMAR DAS', sender_phone: '91607441', receiver_name: 'NATHUNI DAS',
        receiver_mobile: '6201902617', receiver_country: 'India', cargotype: 'SEA' }], order_box: [{ o_box_weight: '32.40', o_box_packed_items: null, box_num: 1 }],
        order_item: [{ items: 'CLOTHS, UTENSILLS,', unit: 'KG' }], total_box: 1, total_weight: '32.40', grand_amount: '35.90' };
    const r = CONNECTORS.alfarhaonline.toBooking(resp, '322 16245', { branch_code: 'SLL', location: 'Salalah' });
    assert.deepEqual([r.shipper_phone, r.consignee_phone, r.amount, r.contents, r.weight, r.raw.grand_amount, r.raw.order_item.length],
        ['+968 91607441', '+91 6201902617', 35.9, 'Cloths, Utensills', 32.4, '35.90', 1]);
});

const importRoutes = (extra = {}) => ({
    '/rest/v1/branches': () => [{ branch_code: 'MCT', branch_name: 'Muscat', location: 'Muscat' }],
    '/rest/v1/integrations?adapter': () => [{ id: 'i1', adapter: 'alfarhaonline', active: true, base_url: 'https://api.test', secret: { api_key: 'K' } }],
    'api.test/api/order-details': (u, o) => (o.headers['X-API-KEY'] === 'K' && o.method === 'POST' && u.includes('order_no=ALF1') ? ORDER : { __fail: {} }),
    'rpc/import_booking': (u, o) => ({ result: 'imported', awb: JSON.parse(o.body).p_row.awb }),
    ...extra
});

test('import: staff imports into own branch, ignoring a branch in the body', async () => {
    const calls = fake({ role: 'staff', branch: 'MCT', full_name: 'Ali' }, importRoutes());
    const r = res();
    await bookings(req('POST', { body: { action: 'import', order_nos: ['alf1', 'ALF1'], branch: 'SLL' } }), r);
    assert.equal(r.body.results.length, 1); // de-duplicated
    assert.equal(r.body.results[0].result, 'imported');
    const rpc = JSON.parse(calls.find(c => c.url.includes('rpc/import_booking')).opts.body);
    assert.equal(rpc.p_row.branch_code, 'MCT');
    assert.equal(rpc.p_user_name, 'Ali');
    assert.ok(calls.find(c => c.url.includes('branch_code=eq.MCT')));
});

test('import: admin must choose a branch; inactive integration is reported', async () => {
    fake({ role: 'super_admin' }, importRoutes());
    const r1 = res();
    await bookings(req('POST', { body: { action: 'import', order_nos: ['A'] } }), r1);
    assert.equal(r1.code, 400);

    fake({ role: 'staff', branch: 'MCT' }, importRoutes({ '/rest/v1/integrations?adapter': () => [] }));
    const r2 = res();
    await bookings(req('POST', { body: { action: 'import', order_nos: ['A'] } }), r2);
    assert.match(r2.body.error, /Integrations/);
});

test('import: an order the API cannot find is an error row, not a crash', async () => {
    fake({ role: 'staff', branch: 'MCT' }, importRoutes({ 'api.test/api/order-details': () => ({ response: 'error', data: [] }) }));
    const r = res();
    await bookings(req('POST', { body: { action: 'import', order_nos: ['NOPE'] } }), r);
    assert.equal(r.body.results[0].result, 'error');
});

test('detail: staff cannot open another branch booking', async () => {
    fake({ role: 'staff', branch: 'MCT' }, { '/rest/v1/bookings': () => [{ id: 'b1', awb: 'X', branch_code: 'SLL' }] });
    const r = res();
    await bookings(req('GET', { query: { awb: 'x' } }), r);
    assert.equal(r.code, 404);
});

const STATUS = (requires = []) => ({ '/rest/v1/statuses?code': () => [{ code: 'HANDED_TO_AGENT', label: 'Handed', requires }] });

test('status: staff blocked on other branch AWBs; required fields enforced', async () => {
    fake({ role: 'staff', branch: 'MCT' }, { ...STATUS(), '/rest/v1/bookings?awb=in': () => [{ awb: 'A', branch_code: 'SLL' }] });
    const r1 = res();
    await status(req('POST', { body: { awbs: ['a'], code: 'HANDED_TO_AGENT' } }), r1);
    assert.equal(r1.code, 403);

    fake({ role: 'staff', branch: 'MCT' }, STATUS(['agent_docket']));
    const r2 = res();
    await status(req('POST', { body: { awbs: ['a'], code: 'HANDED_TO_AGENT' } }), r2);
    assert.equal(r2.code, 400);
    assert.match(r2.body.error, /needs the forwarding agent/);
});

test('status: manager update calls set_status with allow_back and builds remark', async () => {
    const calls = fake({ role: 'branch_manager', branch: 'MCT', full_name: 'Sara' }, {
        ...STATUS(['agent_docket']),
        '/rest/v1/bookings?awb=in': (u, o) => (o.method === 'PATCH' ? [] : [{ awb: 'A', branch_code: 'MCT' }, { awb: 'B', branch_code: 'MCT' }]),
        'rpc/set_status': () => 2
    });
    const r = res();
    await status(req('POST', { body: { awbs: ['a', 'b', ''], code: 'HANDED_TO_AGENT', fwd_agent: 'SMSA', fwd_docket: '999', remark: 'ok' } }), r);
    assert.equal(r.body.updated, 2);
    const p = JSON.parse(calls.find(c => c.url.includes('rpc/set_status')).opts.body);
    assert.deepEqual([p.p_awbs, p.p_allow_back, p.p_branch, p.p_user_name, p.p_remark], [['A', 'B'], true, 'MCT', 'Sara', 'ok • Agent: SMSA / 999']);
    assert.ok(calls.find(c => c.opts.method === 'PATCH')); // fwd fields saved
});

test('status: database rule errors come back as 400 with the message', async () => {
    fake({ role: 'staff', branch: 'MCT' }, {
        ...STATUS(),
        '/rest/v1/bookings?awb=in': () => [{ awb: 'A', branch_code: 'MCT', fwd_agent: 'SMSA', fwd_docket: '1' }],
        'rpc/set_status': () => ({ __fail: { message: 'Booking A is already at a later step' } })
    });
    const r = res();
    await status(req('POST', { body: { awbs: ['A'], code: 'HANDED_TO_AGENT' } }), r);
    assert.equal(r.code, 400);
    assert.match(r.body.error, /later step/);
});

// Booked at SLL, sent outbound and received at MCT: SLL still sees it and can update it
test('origin branch: the list shows shipments held or booked here', async () => {
    const calls = fake({ role: 'staff', branch: 'SLL', full_name: 'Ali' }, { '/rest/v1/bookings?': () => [] });
    await bookings(req('GET', { query: {} }), res());
    const list = calls.find(c => c.url.includes('/rest/v1/bookings?'));
    assert.ok(list.url.includes('or=(branch_code.eq.SLL,booked_branch.eq.SLL)'), list.url);
});
test('origin branch: search and branch together use and=(or(…),or(…))', async () => {
    const calls = fake({ role: 'staff', branch: 'SLL', full_name: 'Ali' }, { '/rest/v1/bookings?': () => [] });
    await bookings(req('GET', { query: { q: '+968 9123 4567' } }), res());
    const url = calls.find(c => c.url.includes('/rest/v1/bookings?')).url;
    assert.ok(url.includes('and=(or(branch_code.eq.SLL,booked_branch.eq.SLL),or(awb.ilike.'), url);
    assert.ok(url.includes('shipper_phone.ilike.*91234567*'), url);
    assert.ok(!/[?&]or=/.test(url), 'only one or= group per query');
});
test('origin branch: opens a shipment now held by another branch, not one it never had', async () => {
    fake({ role: 'staff', branch: 'SLL', full_name: 'Ali' }, {
        'awb.eq.AWB1': () => [{ id: 'b1', awb: 'AWB1', branch_code: 'MCT', booked_branch: 'SLL' }],
        'awb.eq.AWB2': () => [{ id: 'b2', awb: 'AWB2', branch_code: 'MCT', booked_branch: 'MCT' }]
    });
    const ok = res(); await bookings(req('GET', { query: { awb: 'AWB1' } }), ok);
    assert.equal(ok.body.booking.awb, 'AWB1');
    const no = res(); await bookings(req('GET', { query: { awb: 'AWB2' } }), no);
    assert.equal(no.code, 404);
});
test('origin branch: may update the status of a shipment it booked', async () => {
    const calls = fake({ role: 'staff', branch: 'SLL', full_name: 'Ali' }, {
        '/rest/v1/statuses': () => [{ code: 'DEPARTED_ORIGIN', label: 'Departed Origin', stage: 4, requires: [] }],
        '/rest/v1/bookings?awb=in.': () => [{ awb: 'AWB1', branch_code: 'MCT', booked_branch: 'SLL' }],
        'rpc/set_status': () => ({ updated: 1 })
    });
    const r = res();
    await status(req('POST', { body: { awbs: ['AWB1'], code: 'DEPARTED_ORIGIN' } }), r);
    assert.notEqual(r.code, 403, JSON.stringify(r.body));
    assert.ok(calls.some(c => c.url.includes('rpc/set_status')));
});

test('list view=active: the same rule as Home\'s Active, own branch, with the real totals', async () => {
    const calls = fake({ role: 'staff', branch: 'MCT', full_name: 'Ali' }, { '/rest/v1/bookings?': () => [{ awb: 'A1' }] });
    const r = res();
    await bookings(req('GET', { query: { view: 'active', branch: 'SLL' } }), r);
    assert.deepEqual(r.body.bookings, [{ awb: 'A1' }]);
    const u = calls.find(c => c.url.includes('/rest/v1/bookings?')).url;
    assert.match(u, /or\(branch_code\.eq\.MCT,booked_branch\.eq\.MCT\)/);          // staff: own branch, not the one asked for
    assert.match(u, /or\(current_status_code\.is\.null,current_status_code\.not\.in\.\(DELIVERED,REVIEW_REQUESTED,REVIEWED,CANCELLED,RETURNED_TO_SHIPPER\)\)/);
    assert.ok(Object.hasOwn(r.body, 'total') && Object.hasOwn(r.body, 'issues'));
});

const STATUS_ROWS = [
    { code: 'IN_TRANSIT', stage: 5, is_exception: false }, { code: 'ON_HOLD', stage: 6, is_exception: true },
    { code: 'ASSIGNED_DELIVERY_AGENT', stage: 7, is_exception: false }, { code: 'OUT_FOR_DELIVERY', stage: 7, is_exception: false },
    { code: 'DELIVERY_FAILED', stage: 7, is_exception: true }
];
test('list view=active leaves out the last mile; view=lastmile ("Out for Delivery") is the last mile without exceptions', async () => {
    let calls = fake({ role: 'super_admin', branch: 'HO', full_name: 'Boss' }, { '/rest/v1/statuses?': () => STATUS_ROWS, '/rest/v1/bookings?': () => [{ awb: 'A1' }] });
    let r = res();
    await bookings(req('GET', { query: { view: 'active' } }), r);
    let u = calls.find(c => c.url.includes('/rest/v1/bookings?')).url;
    assert.match(u, /current_status_code\.not\.in\.\(DELIVERED,REVIEW_REQUESTED,REVIEWED,CANCELLED,RETURNED_TO_SHIPPER,ASSIGNED_DELIVERY_AGENT,OUT_FOR_DELIVERY\)/);
    assert.ok(calls.some(c => /current_status_code=in\.\(ON_HOLD,DELIVERY_FAILED\)/.test(c.url)));   // Issues: still every exception
    calls = fake({ role: 'super_admin', branch: 'HO', full_name: 'Boss' }, { '/rest/v1/statuses?': () => STATUS_ROWS, '/rest/v1/bookings?': () => [{ awb: 'L1' }] });
    r = res();
    await bookings(req('GET', { query: { view: 'lastmile' } }), r);
    assert.deepEqual(r.body.bookings, [{ awb: 'L1' }]);
    const bk = calls.filter(c => c.url.includes('/rest/v1/bookings?'));
    assert.equal(bk.length, 1);
    assert.match(bk[0].url, /current_status_code=in\.\(ASSIGNED_DELIVERY_AGENT,OUT_FOR_DELIVERY\)/);
    assert.ok(Object.hasOwn(r.body, 'total'));
});

test('list view=delivered: delivered in the last 30 days, by delivered_at or the Delivered event', async () => {
    const day = 864e5, ago = n => new Date(Date.now() - n * day).toISOString();
    const calls = fake({ role: 'super_admin', branch: 'HO', full_name: 'Boss' }, {
        '/rest/v1/statuses?': () => [{ code: 'DELIVERED' }, { code: 'REVIEWED' }],
        '/rest/v1/bookings?': () => [
            { id: 1, awb: 'POD5', delivered_at: ago(5) },     // proof of delivery 5 days ago
            { id: 2, awb: 'EV10', delivered_at: null },       // only marked Delivered, 10 days ago
            { id: 3, awb: 'OLD40', delivered_at: ago(40) },   // 40 days ago: gone
            { id: 4, awb: 'NOEV', delivered_at: null }        // no recent event: gone
        ],
        '/rest/v1/tracking_events?': () => [{ booking_id: 2, event_at: ago(10) }]
    });
    const r = res();
    await bookings(req('GET', { query: { view: 'delivered' } }), r);
    assert.deepEqual(r.body.bookings.map(b => b.awb), ['POD5', 'EV10']);
    assert.ok(r.body.bookings.every(b => b.delivered_on && b.id === undefined && b.delivered_at === undefined));
    const u = calls.find(c => c.url.includes('/rest/v1/bookings?')).url;
    assert.match(u, /current_stage=gte\.8/);
    assert.match(u, /current_status_code=neq\.CANCELLED/);
    assert.match(calls.find(c => c.url.includes('/rest/v1/tracking_events?')).url, /status_code=in\.\(DELIVERED,REVIEWED\)&event_at=gte\./);
});

test('list with a search and no view: looks through every shipment (old delivered ones too)', async () => {
    const calls = fake({ role: 'super_admin', branch: 'HO', full_name: 'Boss' }, { '/rest/v1/bookings?': () => [{ awb: 'OLD' }] });
    const r = res();
    await bookings(req('GET', { query: { q: 'OLD' } }), r);
    const u = calls.find(c => c.url.includes('/rest/v1/bookings?')).url;
    assert.doesNotMatch(u, /current_stage[.=](lt|gte|is)|CANCELLED/);
    assert.deepEqual(r.body.bookings, [{ awb: 'OLD' }]);
});

test('shipment card: its loads with who may open them, and its packing list; a failed read is not "in no load"', async () => {
    const item = (id, branch, pieces) => ({ pieces, consolidations: { id, kind: 'mawb', mawb: `ALF${id}GR100`, origin_branch: branch } });
    const run = async (items) => {
        fake({ role: 'staff', branch: 'MCT' }, { 'awb.eq.A1': () => [{ id: 'b1', awb: 'A1', branch_code: 'MCT' }], '/rest/v1/consolidation_items?booking_id=eq.b1': items, '/rest/v1/packing_items?booking_id=eq.b1': () => [{ item: 'Milk', qty: 4 }] });
        const out = res(); await bookings(req('GET', { query: { awb: 'A1' } }), out);
        return out.body;
    };
    const two = await run(() => [item(1, 'MCT', []), item(2, 'SLL', [1, 2])]);
    assert.deepEqual(two.loads.map(l => [l.mawb, l.can_open, l.pieces]), [['ALF1GR100', true, []], ['ALF2GR100', false, [1, 2]]]);
    assert.deepEqual(two.packed, [{ item: 'Milk', qty: 4 }]);
    assert.deepEqual((await run(() => [])).loads, []);
    assert.equal((await run(() => ({ __fail: { message: 'down' } }))).loads, null);
});
