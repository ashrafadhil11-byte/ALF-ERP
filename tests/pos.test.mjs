// POS tablets: code on the tablet, activated by the branch manager. Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import pos from '../api/_routes/pos.js';
process.env.SUPABASE_URL = 'https://x.supabase.co';

// a small in-memory database for the two tables; everything else is canned
function world(role = 'branch_manager', branch = 'ALFSLL') {
    const db = { pos_tablets: [], pos_staff: [] }, rpcs = [];
    let n = 0;
    const match = (row, k, v) => {
        const [, op, x] = v.match(/^(eq|gt|lt|is|not\.is)\.(.*)$/s), c = row[k] ?? null;
        if (op === 'is') return x === 'null' ? c === null : String(c) === x;
        if (op === 'not.is') return c !== null;
        return op === 'eq' ? String(c) === x : c !== null && (op === 'gt' ? c > x : c < x);
    };
    globalThis.fetch = async (u, o = {}) => {
        const url = new URL(u), path = url.pathname.replace('/rest/v1/', ''), body = o.body ? JSON.parse(o.body) : null;
        const ok = (v, s = 200) => ({ ok: s < 400, status: s, json: async () => v, text: async () => '' });
        if (path === '/auth/v1/user') return ok({ id: 'u1', email: 'a@b.c' });
        if (path === 'employees') return ok([{ id: 'u1', role, branch, full_name: 'Manager' }]);
        if (path === 'branches') { const c = url.searchParams.get('branch_code')?.slice(3); return ok([{ branch_code: c, branch_name: `Branch ${c}`, currency: 'OMR', branch_type: c === 'ALFHO' ? 'main_office' : 'branch' }].filter(b => b.branch_code)); }
        if (path === 'branch_products') return ok([{ product_id: 5, sell_price: 2.2, qty: 9, products: { name: 'JUMBO', unit: 'pcs', track_stock: true } }]);
        if (path.startsWith('rpc/')) { rpcs.push([path.slice(4), body]); return ok(path === 'rpc/receive_accounts' ? [{ account_code: '1021', name: 'BM', pos: true }] : path === 'rpc/invoice_create' ? { invoice_no: 'INV-1', total: 4.4 } : { sale_no: 'CTN-1', total: 4.4 }); }
        const rows = db[path];
        if (!rows) return ok([]);
        const hit = rows.filter(r => [...url.searchParams].every(([k, v]) => ['select', 'order', 'limit'].includes(k) || match(r, k, v)));
        if (o.method === 'POST') { const r = { id: path === 'pos_staff' ? ++n : `t${++n}`, active: true, created_at: new Date().toISOString(), ...body }; rows.push(r); return ok([r]); }
        if (o.method === 'PATCH') hit.forEach(r => Object.assign(r, body));
        if (o.method === 'DELETE') db[path] = rows.filter(r => !hit.includes(r));
        return ok(hit.map(r => ({ ...r })));
    };
    return { db, rpcs };
}
async function call(method, { query = {}, body, token, signed, ip = '1.1.1.1', headers = {} } = {}) {
    const req = { method, query, body, headers: { 'x-forwarded-for': ip, 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/140 Safari', 'x-vercel-ip-city': 'Salalah', 'x-vercel-ip-country': 'OM', ...headers, ...(token && { cookie: `a=1; alf_pos=${token}` }), ...(signed && { authorization: 'Bearer t' }) } };
    const r = { code: 200, req, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, set: {}, setHeader(k, v) { this.set[k] = v; } };
    await pos(req, r); return r;
}
const start = async () => { const r = await call('POST', { body: { action: 'start' } }); return { ...r.body, cookie: r.set['Set-Cookie'], token: r.set['Set-Cookie'].match(/=([0-9a-f]{64});/)[1] }; };
const manage = (body) => call('POST', { signed: true, body });
const view = (token) => call('GET', { token, query: { view: 'tablet' } });
const SALE = { action: 'sale', kind: 'invoice', pay_method: 'cash', lines: [{ kind: 'material', product_id: 5, qty: 2, rate: 0.001 }] };
async function active(w) { const t = await start(); await manage({ action: 'activate', code: t.code, name: 'Front' }); return { ...t, w }; }

test('tablet: waits, then is active for the manager\'s own branch; the key is stored only as a hash', async () => {
    const { db } = world();
    const t = await start();
    assert.match(t.code, /^\d{6}$/);
    assert.ok(!JSON.stringify(db.pos_tablets).includes(t.token));
    assert.equal((await view(t.token)).body.status, 'waiting');
    const a = await manage({ action: 'activate', code: `${t.code.slice(0, 3)} ${t.code.slice(3)}`, name: 'Front', branch: 'ALFSNY' });
    assert.equal(a.code, 200, JSON.stringify(a.body));
    assert.equal(db.pos_tablets[0].branch_code, 'ALFSLL');            // not the branch that was sent
    const v = (await view(t.token)).body;
    assert.deepEqual([v.status, v.branch, v.tablet, v.products[0].sell_price, v.accounts[0].account_code], ['active', 'ALFSLL', 'Front', 2.2, '1021']);
    assert.ok(!v.branches);
    assert.equal((await manage({ action: 'activate', code: t.code })).code, 400);     // a code works once
});
test('tablet: wrong, expired and unknown', async () => {
    const { db } = world();
    const t = await start();
    assert.equal((await manage({ action: 'activate', code: t.code === '000000' ? '000001' : '000000' })).code, 400);
    assert.equal((await manage({ action: 'activate', code: '12' })).code, 400);
    db.pos_tablets[0].code_expires_at = new Date(Date.now() - 1000).toISOString();
    assert.equal((await manage({ action: 'activate', code: t.code })).code, 400);
    assert.equal((await view(t.token)).body.status, 'expired');
    for (const k of ['', 'x', 'f'.repeat(64)]) assert.equal((await view(k)).body.status, 'removed');
});
test('tablet sale: branch price, name of who is serving, nothing extra; not before activation or after removal', async () => {
    const w = world(), t = await start();
    assert.equal((await call('POST', { token: t.token, body: SALE })).code, 403);
    await manage({ action: 'activate', code: t.code, name: 'Front' });
    await manage({ action: 'staff_add', name: ' Aisha ' });
    assert.equal((await call('POST', { token: t.token, body: SALE })).code, 400);      // who is serving?
    const r = await call('POST', { token: t.token, body: { ...SALE, staff_id: w.db.pos_staff[0].id, branch: 'ALFSNY', notes: 'x', due_days: 90 } });
    assert.equal(r.code, 200, JSON.stringify(r.body));
    const [, sent] = w.rpcs.find(x => x[0] === 'invoice_create');
    assert.equal(sent.p_branch, 'ALFSLL'); assert.equal(sent.p_user_name, 'Aisha'); assert.equal(sent.p_notes, null);
    assert.equal(sent.p_lines[0].rate, 2.2);
    assert.deepEqual(r.req.auditUser, { id: null, name: 'Aisha', role: 'pos_tablet', branch: 'ALFSLL' });
    const n = w.rpcs.length;
    for (const kind of ['carton_void', 'payment', 'expense', undefined]) assert.equal((await call('POST', { token: t.token, body: { ...SALE, kind, staff_id: 1 } })).code, 400);
    assert.equal((await manage({ action: 'remove', id: w.db.pos_tablets[0].id })).code, 200);
    const after = await call('POST', { token: t.token, body: { ...SALE, staff_id: w.db.pos_staff[0].id } });
    assert.equal(after.code, 403); assert.ok(after.body.removed);
    assert.equal((await view(t.token)).body.status, 'removed');
    assert.equal(w.rpcs.length, n);
});
test('a tablet key or no sign-in cannot manage; staff cannot; a manager cannot touch another branch', async () => {
    let w = world(); const t = await active(w);
    assert.equal((await call('GET', { token: t.token, query: { view: 'manage' } })).code, 401);
    assert.equal((await call('POST', { token: t.token, body: { action: 'staff_add', name: 'Bob' } })).code, 401);
    w.db.pos_tablets[0].branch_code = 'ALFSNY';
    assert.equal((await manage({ action: 'remove', id: w.db.pos_tablets[0].id, branch: 'ALFSNY' })).code, 404);
    world('staff');
    assert.equal((await manage({ action: 'activate', code: '123456' })).code, 403);
});
test('head office chooses the branch, never the Main Office', async () => {
    const w = world('head_office', null), t = await start();
    assert.equal((await manage({ action: 'activate', code: t.code })).code, 400);
    assert.equal((await manage({ action: 'activate', code: t.code, branch: 'ALFHO' })).code, 400);
    assert.equal((await manage({ action: 'activate', code: t.code, branch: 'alfsny' })).code, 200);
    assert.equal(w.db.pos_tablets[0].branch_code, 'ALFSNY');
});
test('too many new codes from one address are refused', async () => {
    world();
    for (let i = 0; i < 12; i++) assert.equal((await call('POST', { body: { action: 'start' } })).code, 200);
    assert.equal((await call('POST', { body: { action: 'start' } })).code, 429);
    assert.equal((await call('POST', { ip: '2.2.2.2', body: { action: 'start' } })).code, 200);
});

test('the key: only in a cookie no script can read, for this address only, never in the answer', async () => {
    world(); const t = await start();
    assert.match(t.cookie, /; Path=\/api\/pos; HttpOnly; Secure; SameSite=Strict/);
    const { cookie, token, ...answer } = t;
    assert.ok(!JSON.stringify(answer).includes(token));
    assert.equal((await call('POST', { headers: { 'sec-fetch-site': 'cross-site' }, body: { action: 'start' } })).code, 403);
});
test('the manager sees which device is asking; a stranger cannot look codes up', async () => {
    world(); const t = await start();
    const r = await manage({ action: 'lookup', code: t.code });
    assert.deepEqual(r.body, { device: 'Android tablet · Chrome', place: 'Salalah, OM', minutes: 0, same_network: true });
    assert.equal((await call('POST', { ip: '9.9.9.9', signed: true, body: { action: 'lookup', code: t.code } })).body.same_network, false);
    assert.equal((await call('POST', { token: t.token, body: { action: 'lookup', code: t.code } })).code, 401);
});
test('an unused tablet stops after 30 days; a huge quantity is refused', async () => {
    const w = world(), t = await active(w);
    const big = await call('POST', { token: t.token, body: { ...SALE, lines: [{ kind: 'material', product_id: 5, qty: 201 }] } });
    assert.equal(big.code, 400); assert.equal(w.rpcs.filter(r => r[0] === 'invoice_create').length, 0);
    w.db.pos_tablets[0].last_seen_at = new Date(Date.now() - 31 * 864e5).toISOString();
    assert.equal((await view(t.token)).body.status, 'removed');
    assert.equal((await call('POST', { token: t.token, body: SALE })).code, 403);
});
test('an active tablet opens nothing else: every other route still asks for a sign-in', async () => {
    const { default: router } = await import('../api/router.js');
    const { readdirSync } = await import('node:fs');
    const w = world(), t = await active(w);
    // countries: names only · track, portal: customers' own checks · login, oauth, mcp: they are the sign-in
    const PUBLIC = new Set(['pos', 'countries', 'login', 'oauth', 'mcp', 'track', 'portal']);
    for (const f of readdirSync(new URL('../api/_routes', import.meta.url))) {
        const name = f.replace('.js', '');
        if (PUBLIC.has(name)) continue;
        for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
            const r = { code: 200, statusCode: 200, status(c) { this.code = this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, end() { return this; }, setHeader() {} };
            await router({ method, query: { __route: name }, body: { action: 'list' }, headers: { cookie: `alf_pos=${t.token}`, 'x-pos-token': t.token } }, r);
            assert.ok([401, 403, 405].includes(r.code), `${method} ${name} answered ${r.code}`);
        }
    }
});
