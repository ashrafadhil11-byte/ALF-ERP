// Agent / supplier statement of account: GET /api/accounts?view=statement
// Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert';
import accounts from '../api/_routes/accounts.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';

function fake(employee, routes = {}) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u));
        calls.push({ url, method: opts.method || 'GET' });
        const json = (b, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => b, text: async () => JSON.stringify(b) });
        if (url.includes('/auth/v1/user')) return json({ id: employee.id, email: 'a@b.c' });
        if (url.includes(`/rest/v1/employees?id=eq.${employee.id}`)) return json([employee]);
        for (const [part, fn] of Object.entries(routes)) if (url.includes(part)) return json(fn(url));
        return json([]);
    };
    return calls;
}
const req = (query) => ({ method: 'GET', query, headers: { authorization: 'Bearer t' } });
const res = () => ({ code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
const ADMIN = { id: 'a1', role: 'super_admin', branch: null, full_name: 'Boss' };
const MGR = { id: 'm1', role: 'branch_manager', branch: 'SLL', full_name: 'Mgr' };

const ROUTES = {
    '/rest/v1/suppliers?id=eq.7': () => [{ id: 7, name: 'Emirates Agent', kind: 'agent', phone: '+968 9000' }],
    '/rest/v1/cost_bills?supplier_id=eq.7': () => [
        { id: 1, bill_no: 'CST-SLL-1', branch_code: 'SLL', cost_type: 'opening', description: 'Opening balance', currency: 'OMR', amount: 100, bill_date: '2026-10-01' },
        { id: 2, bill_no: 'CST-SLL-2', branch_code: 'SLL', cost_type: 'freight', currency: 'OMR', amount: 250, status: 'partial', bill_ref: 'EK-77', bill_date: '2026-11-05', consolidations: { mawb: '176-1', kind: 'mawb' } },
        { id: 3, bill_no: 'CST-SNY-3', branch_code: 'SNY', cost_type: 'customs', currency: 'OMR', amount: 40, bill_date: '2026-11-10' },
        { id: 4, bill_no: 'CST-SLL-4', branch_code: 'SLL', cost_type: 'freight', currency: 'INR', amount: 5000, bill_date: '2026-11-12' }
    ],
    '/rest/v1/purchases?supplier_id=eq.7': () => [],
    '/rest/v1/supplier_payments?supplier_id=eq.7': () => [
        { id: 9, payment_no: 'SP-1', branch_code: 'MO', paid_from_branch: 'MO', currency: 'OMR', amount: 60, method: 'bank', reference: 'TT-1', paid_at: '2026-10-20T08:00:00Z', cost_bill_id: 1 },
        { id: 10, payment_no: 'SP-2', branch_code: 'SLL', currency: 'OMR', amount: 200, method: 'cash', paid_at: '2026-11-08T08:00:00Z', cost_bill_id: 2 },
        { id: 11, payment_no: 'SP-3', branch_code: 'SNY', currency: 'OMR', amount: 40, method: 'cash', paid_at: '2026-11-11T08:00:00Z', cost_bill_id: 3 }
    ]
};

test('statement: opening balance before the period, then bills and payments with a running balance, per currency', async () => {
    fake(ADMIN, ROUTES);
    const r = res();
    await accounts(req({ view: 'statement', party: '7', from: '2026-11-01', to: '2026-11-30' }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.equal(r.body.party.name, 'Emirates Agent');
    const omr = r.body.currencies.find(c => c.currency === 'OMR');
    assert.equal(omr.opening, 40);                          // 100 opening − 60 paid in October
    assert.deepEqual(omr.lines.map(l => [l.ref, l.billed, l.paid, l.balance]),
        [['CST-SLL-2', 250, 0, 290], ['SP-2', 0, 200, 90], ['CST-SNY-3', 40, 0, 130], ['SP-3', 0, 40, 90]]);
    assert.deepEqual([omr.billed, omr.paid, omr.closing], [290, 240, 90]);
    assert.match(omr.lines[0].what, /Freight · MAWB 176-1/);
    assert.equal(omr.lines[0].their_ref, 'EK-77');
    assert.match(omr.lines[1].what, /for CST-SLL-2/);
    assert.deepEqual(r.body.currencies.map(c => c.currency), ['INR', 'OMR']);
    assert.equal(omr.oldest_unpaid, '2026-11-05');                      // the oldest bill not fully paid
});

test('statement: a branch manager sees their own branch only (payments on their bills, also when Main Office paid)', async () => {
    const calls = fake(MGR, { ...ROUTES, '/rest/v1/cost_bills?supplier_id=eq.7': (u) => ROUTES['/rest/v1/cost_bills?supplier_id=eq.7']().filter(b => !u.includes('branch_code=eq.SLL') || b.branch_code === 'SLL') });
    const r = res();
    await accounts(req({ view: 'statement', party: '7', from: '2026-10-01', to: '2026-11-30', branch: 'SNY' }), r);
    assert.ok(calls.find(c => c.url.includes('/cost_bills?supplier_id=eq.7')).url.includes('branch_code=eq.SLL'));   // asked SNY, got own
    const omr = r.body.currencies.find(c => c.currency === 'OMR');
    assert.deepEqual(omr.lines.map(l => l.ref), ['CST-SLL-1', 'SP-1', 'CST-SLL-2', 'SP-2']);
    assert.equal(omr.closing, 90);
});

test('statement: needs an agent / supplier', async () => {
    fake(ADMIN, ROUTES);
    const r = res();
    await accounts(req({ view: 'statement', party: 'x' }), r);
    assert.equal(r.code, 400);
});
