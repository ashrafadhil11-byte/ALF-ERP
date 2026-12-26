// Package types, and All Shipments by category (counts, several statuses at once)
import test from 'node:test';
import assert from 'node:assert';
import codes from '../api/_routes/codes.js';
import bookings from '../api/_routes/bookings.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';
function fake(employee, routes = {}) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u)), body = opts.body ? JSON.parse(opts.body) : undefined;
        calls.push({ url, opts, body });
        const json = (b, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => b, text: async () => JSON.stringify(b) });
        if (url.includes('/auth/v1/user')) return json({ id: 'u1', email: 'a@b.c' });
        if (url.includes('/rest/v1/employees?id=eq.u1')) return json([employee]);
        for (const [part, fn] of Object.entries(routes)) if (url.includes(part)) { const out = fn(url, opts, body); return out?.__fail ? json(out.__fail, false) : json(out); }
        return json([]);
    };
    return calls;
}
const res = () => ({ code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
const req = (method, { query = {}, body } = {}) => ({ method, query, body, headers: { authorization: 'Bearer t' } });
const who = (role, branch = 'ALFSLL') => ({ id: 'u1', role, branch, full_name: 'Ali' });

test('package types: a manager adds and renames, staff cannot, and a manager still cannot touch cargo types', async () => {
    let calls = fake(who('branch_manager'), { '/rest/v1/package_types': (u, o, b) => [{ id: 9, ...b }] }), r = res();
    await codes(req('POST', { body: { type: 'package', name: '  Heavy   machinery ' } }), r);
    assert.deepEqual(r.body.item, { id: 9, name: 'Heavy machinery', active: true });
    r = res();
    await codes(req('POST', { body: { type: 'package', id: 9, name: 'Machinery', active: false } }), r);
    const patch = calls.find(c => c.opts.method === 'PATCH');
    assert.ok(patch.url.endsWith('package_types?id=eq.9'));
    assert.deepEqual([patch.body.name, patch.body.active, patch.body.sort], ['Machinery', false, undefined]);
    r = res();
    await codes(req('POST', { body: { type: 'cargo', code: '7', name: 'Rail' } }), r);
    assert.equal(r.code, 403);
    r = res(); fake(who('staff'));
    await codes(req('POST', { body: { type: 'package', name: 'X' } }), r);
    assert.equal(r.code, 403);
    r = res(); fake(who('super_admin', null), { '/rest/v1/package_types': () => ({ __fail: { message: 'duplicate key value violates unique constraint' } }) });
    await codes(req('POST', { body: { type: 'package', name: 'Parcel' } }), r);
    assert.match(r.body.error, /already in the list/);
});

test('shipments by category: counts for the own branch, several statuses in one list', async () => {
    const calls = fake(who('staff'), { '/rpc/shipment_status_counts': () => [{ code: 'BOOKED', count: 4 }, { code: null, count: 1 }] });
    let r = res();
    await bookings(req('GET', { query: { view: 'counts', branch: 'ALFSNY' } }), r);
    assert.deepEqual(r.body.counts, { BOOKED: 4 });
    assert.deepEqual(calls.find(c => c.url.includes('shipment_status_counts')).body, { p_branch: 'ALFSLL' });
    await bookings(req('GET', { query: { status: 'ON_HOLD,CUSTOMS_HOLD,x)or(' } }), res());
    assert.ok(calls.at(-1).url.includes('current_status_code=in.(ON_HOLD,CUSTOMS_HOLD)'));
    await bookings(req('GET', { query: { status: 'ON_HOLD' } }), res());
    assert.ok(calls.at(-1).url.includes('current_status_code=eq.ON_HOLD'));
});
