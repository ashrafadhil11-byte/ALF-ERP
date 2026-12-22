// Online signing of the booking Declaration (shipper not in the office): link rules, "changed after signing",
// what the shipper may see, the printed line. Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert';
import { esignState, hashOf, maskPhone, printLine, sendMessage, snapshotOf, validToken, newToken, signLink, shipperPhone } from '../api/_lib/esign.js';
import bookings from '../api/_routes/bookings.js';
import track from '../api/_routes/track.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';

const BOOKING = { id: 'b-1', awb: '3220215', cargo_type_code: '2', booked_at: '2026-12-22T09:05:00Z', shipper: 'Mohammed Al-Balushi', shipper_phone: '+968 9123 5432',
    consignee: 'Abdul Rahman K.', dest_city: 'Kozhikode', dest_country: 'India', pieces: 3, weight: 64.5, chargeable_weight: null, amount: 38.5,
    branch_code: 'ALFSEB', fwd_agent: 'SECRET FWD', delivery_agent: 'SECRET DLV', notes: 'staff only', consignee_phone: '+91 99999 00000' };
const MONEY = { status: 'unpaid', invoice: { currency: 'OMR', total: 38.5, paid: 0, balance: 38.5 } };

test('esign: the shipper sees the booking, never agents, branch codes, notes or the receiver\'s phone', () => {
    const s = snapshotOf(BOOKING, MONEY);
    assert.deepEqual(s, { awb: '3220215', mode: 'SEA', booked_at: '2026-12-22T09:05:00Z', shipper: 'Mohammed Al-Balushi', receiver: 'Abdul Rahman K.',
        destination: 'Kozhikode, India', pieces: 3, weight: 64.5, total: 38.5, currency: 'OMR' });
    const text = JSON.stringify(s);
    for (const secret of ['SECRET', 'ALFSEB', 'staff only', '99999']) assert.ok(!text.includes(secret), secret);
    assert.equal(snapshotOf({ ...BOOKING, cargo_type_code: '1' }, MONEY).mode, 'AIR');
    assert.equal(snapshotOf({ ...BOOKING, cargo_type_code: '3' }, MONEY).mode, 'LAND');
    assert.equal(snapshotOf({ ...BOOKING, amount: null }, null).total, null);
});

test('esign: the fingerprint changes when boxes, weight, total or destination change, not when the status moves', () => {
    const h = hashOf(snapshotOf(BOOKING, MONEY));
    assert.equal(hashOf(snapshotOf({ ...BOOKING, current_status: 'In transit' }, MONEY)), h);
    assert.notEqual(hashOf(snapshotOf({ ...BOOKING, pieces: 4 }, MONEY)), h);
    assert.notEqual(hashOf(snapshotOf({ ...BOOKING, weight: 70 }, MONEY)), h);
    assert.notEqual(hashOf(snapshotOf({ ...BOOKING, dest_city: 'Kannur' }, MONEY)), h);
    assert.notEqual(hashOf(snapshotOf(BOOKING, { invoice: { ...MONEY.invoice, total: 40 } })), h);
});

test('esign: link codes, phones and the printed line', () => {
    const t = newToken();
    assert.ok(validToken(t));
    assert.ok(!validToken('abc') && !validToken('G'.repeat(32)) && !validToken(null));
    assert.equal(signLink(t), `https://track-alf.vercel.app/s/${t}`);
    assert.equal(maskPhone('+968 9123 5432'), '+968 •••• 5432');
    assert.equal(maskPhone('91235432'), '•••• 5432');
    assert.equal(maskPhone(''), '');
    assert.equal(shipperPhone({ ...BOOKING, shipper_whatsapp: '+968 7777 1111' }), '+968 7777 1111');
    assert.equal(shipperPhone(BOOKING), '+968 9123 5432');
    assert.equal(printLine({ signed_at: '2026-12-22T10:32:00Z', phone: '+968 9123 5432', method: 'whatsapp_link' }), 'Accepted online · 22 Dec 2026 14:32 · WhatsApp +968 •••• 5432');
    assert.equal(printLine({ signed_at: '2026-12-22T10:32:00Z', phone: '+968 9123 5432', method: 'whatsapp_otp' }), 'Accepted online · 22 Dec 2026 14:32 · OTP +968 •••• 5432');
});

test('esign: the WhatsApp message has the booking, the link and the end day, then Arabic', () => {
    const m = sendMessage(snapshotOf(BOOKING, MONEY), 'https://track-alf.vercel.app/s/abc', '2026-12-25T09:00:00Z');
    const lines = m.split('\n');
    assert.equal(lines[0], 'Al-Farha Cargo: please check your booking SEA 3220215 (3 boxes, to Kozhikode, India, OMR 38.500) and sign the Declaration here:');
    assert.equal(lines[1], 'https://track-alf.vercel.app/s/abc');
    assert.equal(lines[2], 'This link works once and ends on 25 Dec.');
    assert.match(lines[3], /الإقرار/);
});

test('esign: staff state: waiting, signed, changed after signing, ended', () => {
    const now = Date.parse('2026-12-23T00:00:00Z');
    const sent = { status: 'sent', sent_at: '2026-12-22T09:00:00Z', sent_by: 'Aisha', expires_at: '2026-12-25T09:00:00Z', phone: '+968 9123 5432', snapshot_hash: 'h1' };
    const signed = { ...sent, status: 'signed', signed_at: '2026-12-22T10:32:00Z', signer_name: 'Mohammed', signature: 'data:image/png;base64,AA', method: 'whatsapp_link' };
    assert.deepEqual(esignState([], 'h1', now), { state: 'none' });
    assert.equal(esignState([sent], 'h1', now).state, 'waiting');
    assert.equal(esignState([{ ...sent, expires_at: '2026-12-22T10:00:00Z' }], 'h1', now).state, 'ended');
    assert.equal(esignState([{ ...sent, status: 'cancelled' }], 'h1', now).state, 'ended');
    const ok = esignState([signed], 'h1', now);
    assert.equal(ok.state, 'signed');
    assert.equal(ok.print_line, 'Accepted online · 22 Dec 2026 14:32 · WhatsApp +968 •••• 5432');
    assert.equal(ok.phone, '+968 •••• 5432');
    assert.equal(esignState([signed], 'h2', now).state, 'changed');
    // "Send again" pressed after the shipper had already signed: the signature still stands
    assert.equal(esignState([{ ...sent, sent_at: '2026-12-22T15:00:00Z' }, signed], 'h1', now).state, 'signed');
    // the booking was changed, then a new link sent: waiting again, the old signature kept as "previous"
    const again = esignState([{ ...sent, sent_at: '2026-12-22T15:00:00Z' }, signed], 'h2', now);
    assert.equal(again.state, 'waiting');
    assert.equal(again.previous.signer_name, 'Mohammed');
});

// ---- routes, with a fake database ----
function fake(routes) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u));
        const body = opts.body ? JSON.parse(opts.body) : undefined;
        calls.push({ url, method: opts.method || 'GET', body });
        const reply = (b, status = 200) => ({ ok: status < 300, status, json: async () => b, text: async () => JSON.stringify(b) });
        for (const [part, fn] of Object.entries(routes)) if (url.includes(part)) { const out = fn(url, body); return Array.isArray(out) && out[0] === 'ERR' ? reply(out[2], out[1]) : reply(out); }
        return reply([]);
    };
    return calls;
}
const res = () => ({ code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, setHeader() {} });
const STAFF = { id: 'u1', role: 'staff', branch: 'ALFSEB', full_name: 'Aisha' };
const staffRoutes = (extra = {}) => ({
    '/auth/v1/user': () => ({ id: 'u1', email: 'a@b.c' }),
    '/rest/v1/employees?id=eq.u1': () => [STAFF],
    '/rest/v1/bookings?or=(awb.eq.3220215': () => [BOOKING],
    '/rest/v1/invoices?awb=eq.3220215': () => [{ id: 1, invoice_no: 'I-1', currency: 'OMR', total: 38.5, paid: 0, balance: 38.5, status: 'open' }],
    ...extra
});

test('esign route: staff make a link; the message goes to the shipper\'s number; no agents in what is saved', async () => {
    const calls = fake(staffRoutes({ 'rpc/esign_send': () => ({ id: 7, awb: '3220215', expires_at: '2026-12-25T09:00:00Z' }) }));
    const r = res();
    await bookings({ method: 'POST', query: {}, body: { action: 'esign_send', awb: '3220215' }, headers: { authorization: 'Bearer t' } }, r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.equal(r.body.phone, '+968 9123 5432');
    assert.match(r.body.link, /^https:\/\/track-alf\.vercel\.app\/s\/[a-f0-9]{32}$/);
    assert.ok(r.body.message.includes(r.body.link));
    const sent = calls.find(c => c.url.includes('rpc/esign_send')).body;
    assert.equal(sent.p_booking_id, 'b-1');
    assert.equal(sent.p_user_name, 'Aisha');
    assert.equal(sent.p_days, 3);
    assert.equal(sent.p_hash, hashOf(sent.p_snapshot));
    assert.ok(!JSON.stringify(sent.p_snapshot).includes('SECRET'));
});

test('esign route: a booking already signed gets no new link', async () => {
    const hash = hashOf(snapshotOf(BOOKING, MONEY));
    const calls = fake(staffRoutes({ '/rest/v1/booking_signatures?booking_id=eq.b-1': () => [{ status: 'signed', snapshot_hash: hash, signed_at: '2026-12-22T10:32:00Z', phone: '+968 9123 5432' }] }));
    const r = res();
    await bookings({ method: 'POST', query: {}, body: { action: 'esign_send', awb: '3220215' }, headers: { authorization: 'Bearer t' } }, r);
    assert.equal(r.code, 409);
    assert.match(r.body.error, /already signed/);
    assert.ok(!calls.some(c => c.url.includes('rpc/esign_send')));
});

test('print again: the booking, its invoice lines and the branch that booked it; another branch cannot', async () => {
    const routes = (b) => staffRoutes({ '/rest/v1/bookings?or=(awb.eq.3220215': () => [{ ...BOOKING, raw: { api: 1 }, ...b }],
        '/rest/v1/invoices?awb=eq.3220215': () => [{ invoice_no: 'I-1', currency: 'OMR', total: 38.5, lines: [{ description: 'Freight', qty: 1, rate: 38.5, amount: 38.5 }] }],
        '/rest/v1/branches?branch_code=eq.ALFSEB': () => [{ branch_name: 'Al-Farha Cargo Seeb' }] });
    const get = async () => { const r = res(); await bookings({ method: 'GET', query: { print: '3220215' }, headers: { authorization: 'Bearer t' } }, r); return r; };
    const calls = fake(routes({ branch_code: 'ALFHUB', booked_branch: 'ALFSEB' }));
    const r = await get();
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.equal(r.body.invoice.lines[0].description, 'Freight');
    assert.equal(r.body.branch.branch_name, 'Al-Farha Cargo Seeb');
    assert.ok(!('raw' in r.body.booking));
    assert.ok(calls.some(c => c.url.includes('invoices?') && c.url.includes('status=neq.void')));
    fake(routes({ branch_code: 'ALFSLL', booked_branch: 'ALFSLL' }));
    assert.equal((await get()).code, 404);
});

test('esign route: a booking with no shipper phone cannot be sent', async () => {
    fake(staffRoutes({ '/rest/v1/bookings?or=(awb.eq.3220215': () => [{ ...BOOKING, shipper_phone: '', shipper_whatsapp: null }] }));
    const r = res();
    await bookings({ method: 'POST', query: {}, body: { action: 'esign_send', awb: '3220215' }, headers: { authorization: 'Bearer t' } }, r);
    assert.equal(r.code, 400);
    assert.match(r.body.error, /no shipper phone/);
});

const TOKEN = 'a'.repeat(32);
const linkRow = (over = {}) => ({ booking_id: 'b-1', status: 'sent', snapshot: snapshotOf(BOOKING, MONEY), snapshot_hash: hashOf(snapshotOf(BOOKING, MONEY)), expires_at: new Date(Date.now() + 864e5).toISOString(), ...over });
const publicRoutes = (row, extra = {}) => ({
    [`booking_signatures?token=eq.${TOKEN}`]: () => (row ? [row] : []),
    '/rest/v1/bookings?id=eq.b-1': () => [BOOKING],
    '/rest/v1/invoices?awb=eq.3220215': () => [{ id: 1, invoice_no: 'I-1', currency: 'OMR', total: 38.5, paid: 0, balance: 38.5, status: 'open' }],
    ...extra
});

test('esign public: an open link shows the booking; used, cancelled, expired, changed or unknown links show "ended"', async () => {
    const view = async (row, booking = BOOKING) => {
        fake(publicRoutes(row, { '/rest/v1/bookings?id=eq.b-1': () => [booking] }));
        const r = res(); await track({ method: 'GET', query: { s: TOKEN }, headers: {} }, r); return r.body;
    };
    const open = await view(linkRow());
    assert.equal(open.state, 'open');
    assert.equal(open.booking.awb, '3220215');
    assert.equal((await view(linkRow({ status: 'cancelled' }))).state, 'ended');
    assert.equal((await view(linkRow({ expires_at: '2020-01-01T00:00:00Z' }))).state, 'ended');
    assert.equal((await view(linkRow(), { ...BOOKING, pieces: 5 })).state, 'ended');
    assert.equal((await view(null)).state, 'ended');
    assert.equal((await view(linkRow({ status: 'signed', signed_at: '2026-12-22T10:32:00Z', signer_name: 'M' }))).state, 'signed');
    const r = res(); await track({ method: 'GET', query: { s: 'not-a-token' }, headers: {} }, r);
    assert.equal(r.body.state, 'ended');
});

test('esign public: signing sends name, picture, language and the shipper\'s device; database answers become plain messages', async () => {
    const calls = fake(publicRoutes(linkRow(), { 'rpc/esign_accept': () => ({ awb: '3220215', signed_at: '2026-12-22T10:32:00Z' }) }));
    let r = res();
    await track({ method: 'POST', query: {}, body: { action: 'sign', token: TOKEN, name: ' Mohammed ', signature: 'data:image/png;base64,AAAA', lang: 'ml', client_ip: '5.6.7.8', client_ua: 'Phone' }, headers: {} }, r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    const sent = calls.find(c => c.url.includes('rpc/esign_accept')).body;
    assert.equal(sent.p_hash, hashOf(snapshotOf(BOOKING, MONEY)));
    assert.equal(sent.p_lang, 'ml');
    assert.equal(sent.p_ip, '5.6.7.8');
    assert.equal(sent.p_user_agent, 'Phone');

    for (const [code, status, msg] of [['ENDED', 410, /ended/], ['SIGNED', 409, /already signed/], ['CHANGED', 410, /changed/], ['SIGNATURE', 400, /sign in the box/]]) {
        fake(publicRoutes(linkRow(), { 'rpc/esign_accept': () => ['ERR', 400, { message: code }] }));
        r = res();
        await track({ method: 'POST', query: {}, body: { action: 'sign', token: TOKEN, name: 'M', signature: 'x' }, headers: {} }, r);
        assert.equal(r.code, status, code);
        assert.match(r.body.error, msg);
    }
});

test('esign public: with TRACK_KEY set, only the tracking site may sign', async () => {
    process.env.TRACK_KEY = 'k'.repeat(40);
    try {
        fake(publicRoutes(linkRow()));
        const r = res();
        await track({ method: 'POST', query: {}, body: { action: 'sign', token: TOKEN }, headers: { 'x-track-key': 'nope' } }, r);
        assert.equal(r.code, 404);
    } finally { delete process.env.TRACK_KEY; }
});
