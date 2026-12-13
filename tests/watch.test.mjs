// Notify me (056): staff follow a shipment; each update saved after that reaches their bell (and phone alerts).
// Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert';
import bookings from '../api/_routes/bookings.js';
import { notificationItems } from '../api/_routes/notifications.js';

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
const STAFF = { id: 'w1', role: 'staff', branch: 'SLL', full_name: 'Ali' };
const BOOKING = { id: 'b-1', awb: 'A1', branch_code: 'SLL', booked_branch: 'SLL' };

test('watch: Notify me saves / removes me as a watcher of that shipment', async () => {
    let calls = fake(STAFF, { '/rest/v1/bookings?or=': () => [BOOKING] });
    let r = res();
    await bookings(req('POST', { body: { action: 'watch', awb: 'A1', on: true } }), r);
    assert.deepEqual(r.body, { success: true, watching: true, awb: 'A1' });
    const add = calls.find(c => c.url.includes('/shipment_watchers') && c.method === 'POST');
    assert.deepEqual(add.body, { employee_id: 'w1', booking_id: 'b-1' });

    calls = fake(STAFF, { '/rest/v1/bookings?or=': () => [BOOKING] });
    r = res();
    await bookings(req('POST', { body: { action: 'watch', awb: 'A1', on: false } }), r);
    assert.equal(r.body.watching, false);
    assert.ok(calls.some(c => c.method === 'DELETE' && c.url.includes('shipment_watchers?employee_id=eq.w1&booking_id=eq.b-1')));
});

test('watch: another branch\'s shipment cannot be followed by staff', async () => {
    fake(STAFF, { '/rest/v1/bookings?or=': () => [{ ...BOOKING, branch_code: 'SNY', booked_branch: 'SNY' }] });
    const r = res();
    await bookings(req('POST', { body: { action: 'watch', awb: 'A1' } }), r);
    assert.equal(r.code, 404);
});

test('watch: the shipment shows whether I follow it', async () => {
    fake(STAFF, { '/rest/v1/bookings?or=': () => [BOOKING], '/rest/v1/shipment_watchers?booking_id=eq.b-1&employee_id=eq.w1': () => [{ created_at: '2026-12-01T00:00:00Z' }] });
    const r = res();
    await bookings(req('GET', { query: { awb: 'A1' } }), r);
    assert.equal(r.body.watching, true);
});

test('watch: updates saved after I asked reach my bell (not my own, not older ones); a back-dated one counts when saved', async () => {
    const now = Date.now(), iso = (h) => new Date(now + h * 3600e3).toISOString();
    const calls = fake(STAFF, {
        '/rest/v1/shipment_watchers?employee_id=eq.w1': () => [{ booking_id: 'b-1', created_at: iso(-5), bookings: { awb: 'A1', consignee: 'Fathima', dest_country: 'India' } }],
        '/rest/v1/tracking_events?booking_id=in.(b-1)': () => [
            { id: 11, booking_id: 'b-1', status: 'Departed Origin', location: 'Muscat', event_at: iso(-30), recorded_at: iso(-1), created_by_name: 'Sara', source: 'scan' },   // back-dated, saved after I asked
            { id: 10, booking_id: 'b-1', status: 'Arrived at Hub', event_at: iso(-6), recorded_at: iso(-6), created_by_name: 'Sara', source: 'scan' }                      // before I asked
        ]
    });
    const items = await notificationItems({ user: { id: 'w1', email: 'a@b.c' }, role: 'staff', branch: 'SLL', employee: STAFF });
    const mine = items.filter(n => n.id.startsWith('sw-'));
    assert.deepEqual(mine.map(n => [n.id, n.title, n.at, n.href]), [['sw-11', 'Departed Origin · A1', iso(-1), 'shipments.html?awb=A1']]);
    assert.match(mine[0].body, /Fathima · Muscat · .* · Sara/);
    // my own updates are left out
    assert.ok(calls.find(c => c.url.includes('/tracking_events?booking_id=in.(b-1)')).url.includes('created_by.neq.w1'));
});
