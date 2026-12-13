// The Al-Farha Online review form: what staff corrected is what gets saved (boxes, packed items, contacts, address parts).
// Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert';
import bookings from '../api/_routes/bookings.js';
import CONNECTORS from '../api/_lib/integrations/connectors.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';

function fake(employee, routes = {}) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u));
        const body = opts.body ? JSON.parse(opts.body) : undefined;
        calls.push({ url, method: opts.method || 'GET', body });
        const json = (b, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => b, text: async () => JSON.stringify(b) });
        if (url.includes('/auth/v1/user')) return json({ id: employee.id, email: 'a@b.c' });
        if (url.includes(`/rest/v1/employees?id=eq.${employee.id}`)) return json([employee]);
        for (const [part, fn] of Object.entries(routes)) if (url.includes(part)) return json(fn(url, opts, body));
        return json([]);
    };
    return calls;
}
const req = (method, { query = {}, body } = {}) => ({ method, query, body, headers: { authorization: 'Bearer t' } });
const res = () => ({ code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
const STAFF = { id: 'u1', role: 'staff', branch: 'ALFSLL', full_name: 'Ali' };

test('review: the order\'s contacts and address come as separate fields to edit', () => {
    const row = CONNECTORS.alfarhaonline.toBooking({
        data: [{ o_unique_id: 'AFD-1', order_from: 'Oman', sender_name: 'A', sender_whatsappno: '91607441', receiver_name: 'B', receiver_mobile: '6201902617', receiver_whatsapp: '7644938605',
            receiver_aadhar_id: '', receiver_housename: 'X', receiver_street: 'DHUMNAGAR', receiver_postoffice: 'MATIARIYA', receiver_pincode: 845455, receiver_district: 'WEST CHAMPARAN', receiver_state: 'Bihar', receiver_country: 'India', receiver_landmark: '' }]
    }, 'AFD-1', { branch_code: 'ALFSLL', location: 'Salalah' });
    assert.equal(row.shipper_whatsapp, '+968 91607441');
    assert.equal(row.receiver_whatsapp, '+91 7644938605');
    assert.equal(row.receiver_id_no, null);
    assert.deepEqual(row.receiver_parts, { house: '', street: 'Dhumnagar', landmark: '', po: 'Matiariya', district: 'West Champaran', state: 'Bihar', pin: '845455', id_no: '' });
});

test('review: boxes, packed items and contacts as staff corrected them are saved', async () => {
    const calls = fake(STAFF, {
        '/rest/v1/branches?branch_code': () => [{ branch_code: 'ALFSLL', currency: 'OMR' }],
        'rpc/import_booking': () => ({ result: 'imported', awb: 'AFD-1' }),
        '/rest/v1/bookings?awb=eq.AFD-1&select=id,boxes': () => [{ id: 'b-1', boxes: [{ weight: 49 }, { weight: 40 }] }]
    });
    const r = res();
    await bookings(req('POST', { body: {
        action: 'create', source: 'alfarhaonline', awb: 'AFD-1', external_ref: 'AFD-1',
        raw: { sender_id: '76927146', order_box: [{ box_num: 1, o_box_weight: '32.40', o_box_packed_items: null }] },
        fields: { shipper: 'A', consignee: 'B', shipper_whatsapp: '+968 91607441', receiver_id_no: '1234 5678', receiver_state: 'Bihar', receiver_district: 'West Champaran',
            contents: 'Cloths, Utensils', boxes: [{ weight: '49' }, { weight: '40' }] },
        receiver_parts: { house: 'Rose villa', street: 'Dhumnagar', po: 'Matiariya', district: 'West Champaran', state: 'Bihar', pin: '845455', id_no: '1234 5678' },
        box_items: [{ weight: 49, packed: 'Cloths, Blanket set' }, { weight: 40, packed: '' }]
    } }), r);
    assert.equal(r.body.result, 'imported', JSON.stringify(r.body));
    const row = calls.find(c => c.url.includes('rpc/import_booking')).body.p_row;
    assert.deepEqual(row.boxes.map(b => b.weight), [49, 40]);          // the corrected boxes, not the order's one 32.4 kg box
    assert.equal(row.contents, 'Cloths, Utensils');
    const packing = calls.find(c => c.url.includes('/packing_items') && c.method === 'POST').body;
    assert.deepEqual(packing.map(p => [p.piece_no, p.item]), [[1, 'Cloths'], [1, 'Blanket set']]);
    const extra = calls.find(c => c.method === 'PATCH' && c.body?.shipper_whatsapp).body;
    assert.deepEqual(extra, { shipper_whatsapp: '+968 91607441', receiver_id_no: '1234 5678', receiver_state: 'Bihar', receiver_district: 'West Champaran' });
    assert.equal(calls.find(c => c.method === 'PATCH' && c.body?.receiver_parts).body.receiver_parts.house, 'Rose villa');
});
