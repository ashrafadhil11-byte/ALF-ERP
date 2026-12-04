// Run: node --test tests/   — assigning a forwarding agent at origin, breaks in work hours
import test from 'node:test';
import assert from 'node:assert';
import status from '../api/_routes/status.js';
import users from '../api/_routes/users.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';
const ADMIN = { id: 'u1', role: 'super_admin', branch: null, full_name: 'Boss' };

function fake(employee, routes = {}) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u));
        const body = opts.body ? JSON.parse(opts.body) : undefined;
        calls.push({ url, opts, body });
        const json = (b, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => b });
        if (url.includes('/auth/v1/user')) return json({ id: 'u1' });
        if (url.includes('/rest/v1/employees?id=eq.u1&')) return json([employee]);
        for (const [part, fn] of Object.entries(routes)) if (url.includes(part)) return json(fn(url, opts, body));
        return json([]);
    };
    return calls;
}
const res = () => ({ code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
const req = (method, body, query = {}) => ({ method, query, body, headers: { authorization: 'Bearer t' } });
const ASSIGNED = { code: 'ASSIGNED_TO_AGENT', label: 'Assigned Forwarding Agent', stage: 3, requires: ['agent_docket'] };
const HANDED = { code: 'HANDED_TO_AGENT', label: 'Handed to Forwarding Agent', stage: 4, requires: [] };

test('status: "Assigned Forwarding Agent" needs agent + docket and saves them on the shipment', async () => {
    let calls = fake(ADMIN, { 'statuses?code=eq.ASSIGNED': () => [ASSIGNED], 'bookings?awb=in.': (u, o) => o.method === 'PATCH' ? [] : [{ awb: 'A1', branch_code: 'SLL' }], 'rpc/set_status': () => 1 });
    let r = res();
    await status(req('POST', { awbs: ['A1'], code: 'ASSIGNED_TO_AGENT', fwd_agent: 'SMSA' }), r);
    assert.equal(r.code, 400); assert.match(r.body.error, /needs the docket number/);
    r = res();
    await status(req('POST', { awbs: ['A1'], code: 'ASSIGNED_TO_AGENT', fwd_agent: 'SMSA', fwd_docket: '290012345' }), r);
    assert.equal(r.body.success, true);
    assert.deepEqual(calls.find(c => c.opts.method === 'PATCH').body, { fwd_agent: 'SMSA', fwd_docket: '290012345' });
});

test('status: "Handed to Forwarding Agent" uses the assigned agent; refused when none assigned', async () => {
    fake(ADMIN, { 'statuses?code=eq.HANDED': () => [HANDED], 'bookings?awb=in.': () => [{ awb: 'A1', branch_code: 'SLL', fwd_agent: null, fwd_docket: null }, { awb: 'A2', branch_code: 'SLL', fwd_agent: 'DHL', fwd_docket: '1' }] });
    let r = res();
    await status(req('POST', { awbs: ['A1', 'A2'], code: 'HANDED_TO_AGENT' }), r);
    assert.equal(r.code, 400); assert.match(r.body.error, /Assign a forwarding agent first.*A1/);
    assert.doesNotMatch(r.body.error, /A2/);
    fake(ADMIN, { 'statuses?code=eq.HANDED': () => [HANDED], 'bookings?awb=in.': () => [{ awb: 'A2', branch_code: 'SLL', fwd_agent: 'DHL', fwd_docket: '1' }], 'rpc/set_status': () => 1 });
    r = res();
    await status(req('POST', { awbs: ['A2'], code: 'HANDED_TO_AGENT' }), r);
    assert.equal(r.body.success, true);
});

test('status list offers saved agents', async () => {
    fake(ADMIN, { '/rest/v1/statuses?active': () => [ASSIGNED, HANDED], '/rest/v1/suppliers?': () => [{ id: 1, name: 'Gulf Express Agent' }] });
    const r = res();
    await status(req('GET'), r);
    assert.deepEqual(r.body.agents, [{ id: 1, name: 'Gulf Express Agent' }]);
});

test('staff & users: break saved, cleared, and half-filled break refused', async () => {
    const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const calls = fake(ADMIN, { [`employees?id=eq.${id}`]: () => [{ id, role: 'staff', branch: 'SLL' }] });
    let r = res();
    await users(req('PATCH', { id, break_start: '13:00', break_end: '16:00' }), r);
    assert.equal(r.body.success, true);
    assert.deepEqual((({ break_start, break_end }) => ({ break_start, break_end }))(calls.filter(c => c.opts.method === 'PATCH')[0].body), { break_start: '13:00', break_end: '16:00' });
    r = res();
    await users(req('PATCH', { id, break_start: '', break_end: '' }), r);
    assert.equal(calls.filter(c => c.opts.method === 'PATCH')[1].body.break_start, null);
    r = res();
    await users(req('PATCH', { id, break_start: '13:00', break_end: '' }), r);
    assert.equal(r.code, 400);
});

import attendance, { remindFor } from '../api/_routes/attendance.js';
test('attendance: Start / End break need no location; past the scheduled break the reminder says end it', async () => {
    const calls = fake({ id: 'u1', role: 'staff', branch: 'SLL', full_name: 'Ali' }, {
        '/rest/v1/branches?branch_code=eq.SLL': () => [{ branch_code: 'SLL', lat: 17, lng: 54, geofence_m: 200 }],
        'rpc/attendance_punch': () => ({ id: 1, break_started_at: new Date().toISOString() })
    });
    const r = res();
    await attendance(req('POST', { action: 'punch', kind: 'break' }), r);   // no GPS sent, branch has a fence
    assert.equal(r.body.success, true);
    assert.equal(calls.find(c => c.url.includes('attendance_punch')).body.p_kind, 'break');
    const shift = { start: '09:00', end: '18:00', break_start: '13:00', break_end: '14:00', weekly_off: [5] };
    const at = new Date('2026-11-17T10:10:00Z');   // 14:10 Muscat, Tuesday
    assert.equal(remindFor({ record: { check_in: 'x', break_started_at: '2026-11-17T09:00:00Z' }, shift, tz: 'Asia/Muscat', at }), 'resume');   // 70 min on break
    assert.equal(remindFor({ record: { check_in: 'x', break_started_at: '2026-11-17T09:30:00Z' }, shift, tz: 'Asia/Muscat', at }), null);      // 40 min
});

import accounts from '../api/_routes/accounts.js';
test('suppliers / agents keep city with the country and the full phone number', async () => {
    const calls = fake({ id: 'u1', role: 'super_admin', branch: null, full_name: 'Boss' }, { '/rest/v1/suppliers': () => [{ id: 9 }] });
    const r = res();
    await accounts(req('POST', { action: 'supplier_save', name: 'Gulf Express', kind: 'agent', phone: '+971 501234567', country: 'United Arab Emirates', city: 'Dubai' }), r);
    const row = calls.find(c => c.url.includes('/rest/v1/suppliers') && c.opts.method === 'POST').body;
    assert.deepEqual([row.phone, row.country, row.city], ['+971 501234567', 'United Arab Emirates', 'Dubai']);
});

test('attendance: undo a check-out made by mistake — head office / super admin only, today only', async () => {
    const STAFF = 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee';
    const routes = (rec) => ({
        [`employees?id=eq.${STAFF}`]: () => [{ id: STAFF, full_name: 'Salim', branch: 'SLL' }],
        'branches?branch_code=eq.SLL': () => [{ branch_code: 'SLL', timezone: 'Asia/Muscat' }],
        [`attendance?employee_id=eq.${STAFF}`]: () => rec ? [rec] : [],
        'rpc/attendance_set': (u, o, b) => ({ id: 9, check_in: b.p_in, check_out: b.p_out })
    });
    // a branch manager cannot
    fake({ id: 'u1', role: 'branch_manager', branch: 'SLL', full_name: 'Mgr' }, routes({ id: 9, check_in: '2026-12-04T04:00:00Z', check_out: '2026-12-04T05:00:00Z' }));
    let r = res();
    await attendance(req('POST', { action: 'undo_checkout', employee_id: STAFF }), r);
    assert.equal(r.code, 403);
    // head office: today's check-out removed, check-in kept, a reason saved
    const calls = fake({ id: 'u1', role: 'head_office', branch: null, full_name: 'HO' }, routes({ id: 9, check_in: '2026-12-04T04:00:00Z', check_out: '2026-12-04T05:00:00Z', branch_code: 'SLL' }));
    r = res();
    await attendance(req('POST', { action: 'undo_checkout', employee_id: STAFF }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    const set = calls.find(c => c.url.includes('attendance_set')).body;
    assert.deepEqual([set.p_in, set.p_out, set.p_branch], ['2026-12-04T04:00:00Z', null, 'SLL']);
    assert.match(set.p_reason, /by mistake/);
    // nothing to undo
    fake({ id: 'u1', role: 'super_admin', branch: null, full_name: 'Boss' }, routes({ id: 9, check_in: '2026-12-04T04:00:00Z', check_out: null }));
    r = res();
    await attendance(req('POST', { action: 'undo_checkout', employee_id: STAFF }), r);
    assert.equal(r.code, 400); assert.match(r.body.error, /has not checked out/);
});
