// The installed phone app's PIN sign-in (057): POST /api/login actions pin_setup / pin / pin_renew / pin_change / pin_forget.
// Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert';
import login, { sealToken, openToken, hashPin, pinMatches } from '../api/_routes/login.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';
process.env.SUPABASE_ANON_KEY = 'anon';
const EMP = { id: 'e1', role: 'staff', branch: 'ALFSLL', full_name: 'Ali', active: true, is_cashier: false };
const req = (body, auth = true) => ({ method: 'POST', body, headers: auth ? { authorization: 'Bearer t', 'user-agent': 'Phone' } : {} });
const res = () => ({ code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });

function fakeDb(state) {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u)), method = opts.method || 'GET';
        const body = opts.body ? JSON.parse(opts.body) : undefined;
        calls.push({ url, method, body });
        const json = (b, ok = true, status = 200) => ({ ok, status, json: async () => b, text: async () => JSON.stringify(b) });
        if (url.includes('/auth/v1/user')) return json({ id: 'e1', email: 'a@b.c' });
        if (url.includes('/auth/v1/token?grant_type=password')) return body.password === 'right-pass' ? json({ access_token: 'x' }) : json({ error: 'invalid' }, false, 400);
        if (url.includes('/auth/v1/token?grant_type=refresh_token')) return body.refresh_token === state.refresh ? json({ access_token: 'new-access', refresh_token: 'rt-2', user: { id: 'e1' } }) : json({ error: 'invalid' }, false, 400);
        if (url.includes('/rest/v1/employees?id=eq.e1')) return json([EMP]);
        if (url.includes('/rest/v1/app_devices') && method === 'POST') { state.dev = { id: '11111111-2222-3333-4444-555555555555', pin_failed: 0, ...body }; return json([state.dev]); }
        if (url.includes('/rest/v1/app_devices') && method === 'GET') return json(state.dev ? [state.dev] : []);
        if (url.includes('/rest/v1/app_devices') && method === 'PATCH') { Object.assign(state.dev, body); return json([]); }
        if (url.includes('/rest/v1/app_devices') && method === 'DELETE') { state.dev = null; return json([]); }
        return json([]);
    };
    return calls;
}

test('pin: the renewal token is sealed with the phone\'s secret; PINs are hashed', () => {
    const sealed = sealToken('rt-1', 'secret-A');
    assert.equal(openToken(sealed, 'secret-A'), 'rt-1');
    assert.throws(() => openToken(sealed, 'secret-B'));
    const h = hashPin('482913');
    assert.ok(pinMatches('482913', h));
    assert.ok(!pinMatches('482914', h));
    assert.ok(!h.includes('482913'));
});

test('pin: set up on a phone, then sign in with it; the database never holds the secret or the token as they are', async () => {
    const state = { refresh: 'rt-1' };
    const calls = fakeDb(state);
    let r = res();
    await login(req({ action: 'pin_setup', pin: '123456', refresh_token: 'rt-1' }), r);
    assert.equal(r.code, 400);                                                    // too easy to guess
    r = res();
    await login(req({ action: 'pin_setup', pin: '482913', refresh_token: 'rt-1' }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    const { device_id, device_secret } = r.body;
    const saved = calls.find(c => c.method === 'POST' && c.url.includes('app_devices')).body;
    assert.ok(!JSON.stringify(saved).includes(device_secret) && !JSON.stringify(saved).includes('rt-1') && !JSON.stringify(saved).includes('482913'));

    r = res();
    await login(req({ action: 'pin', device_id, device_secret, pin: '482913' }, false), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.access_token, r.body.role], ['new-access', 'staff']);
    assert.equal(openToken(state.dev.enc_refresh, device_secret), 'rt-2');      // the new renewal token replaces the old one
});

test('pin: 5 wrong PINs forget the phone; a wrong secret cannot try PINs', async () => {
    const state = { refresh: 'rt-1' };
    fakeDb(state);
    let r = res();
    await login(req({ action: 'pin_setup', pin: '482913', refresh_token: 'rt-1' }), r);
    const { device_id, device_secret } = r.body;

    r = res();
    await login(req({ action: 'pin', device_id, device_secret: 'stolen', pin: '482913' }, false), r);
    assert.deepEqual([r.code, r.body.forget], [410, true]);

    for (let i = 1; i <= 4; i++) {
        r = res();
        await login(req({ action: 'pin', device_id, device_secret, pin: '000001' }, false), r);
        assert.equal(r.code, 401);
        assert.match(r.body.error, new RegExp(`${5 - i} tr`));
    }
    r = res();
    await login(req({ action: 'pin', device_id, device_secret, pin: '000001' }, false), r);
    assert.deepEqual([r.code, r.body.forget], [410, true]);
    assert.equal(state.dev, null);
});

test('pin: sign out forgets the phone', async () => {
    const state = { refresh: 'rt-1' };
    fakeDb(state);
    let r = res();
    await login(req({ action: 'pin_setup', pin: '482913', refresh_token: 'rt-1' }), r);
    const { device_id, device_secret } = r.body;
    r = res();
    await login(req({ action: 'pin_forget', device_id, device_secret }, false), r);
    assert.equal(state.dev, null);
});

test('pin: set once — a password sign-in on the same phone keeps the PIN; someone else\'s phone does not', async () => {
    const state = { refresh: 'rt-1' };
    fakeDb(state);
    let r = res();
    await login(req({ action: 'pin_setup', pin: '482913', refresh_token: 'rt-1' }), r);
    const { device_id, device_secret } = r.body;
    const pinHash = state.dev.pin_hash;

    r = res();
    await login(req({ action: 'pin_renew', device_id, device_secret, refresh_token: 'rt-9' }), r);
    assert.deepEqual([r.code, r.body.kept], [200, true]);
    assert.equal(state.dev.pin_hash, pinHash);                                     // same PIN
    assert.equal(openToken(state.dev.enc_refresh, device_secret), 'rt-9');        // new sign-in behind it

    r = res();
    await login(req({ action: 'pin_renew', device_id, device_secret, refresh_token: 'rt-9' }, false), r);
    assert.equal(r.code, 401);                                                     // must be signed in

    state.dev.employee_id = 'someone-else';
    r = res();
    await login(req({ action: 'pin_renew', device_id, device_secret, refresh_token: 'rt-9' }), r);
    assert.deepEqual([r.code, r.body.forget], [410, true]);
});

test('pin: change it with the current PIN, or with the password when forgotten', async () => {
    const state = { refresh: 'rt-1' };
    fakeDb(state);
    let r = res();
    await login(req({ action: 'pin_setup', pin: '482913', refresh_token: 'rt-1' }), r);
    const { device_id, device_secret } = r.body;

    r = res();
    await login(req({ action: 'pin_change', device_id, device_secret, pin: '000001', new_pin: '730518' }), r);
    assert.equal(r.code, 401);                                                     // wrong current PIN
    assert.match(r.body.error, /4 tries left/);
    r = res();
    await login(req({ action: 'pin_change', device_id, device_secret, pin: '482913', new_pin: '111111' }), r);
    assert.equal(r.code, 400);                                                     // new PIN too easy
    r = res();
    await login(req({ action: 'pin_change', device_id, device_secret, pin: '482913', new_pin: '730518' }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.ok(pinMatches('730518', state.dev.pin_hash) && !pinMatches('482913', state.dev.pin_hash));
    assert.equal(state.dev.pin_failed, 0);

    r = res();
    await login(req({ action: 'pin_change', device_id, device_secret, password: 'wrong', new_pin: '265104' }), r);
    assert.equal(r.code, 401);
    r = res();
    await login(req({ action: 'pin_change', device_id, device_secret, password: 'right-pass', new_pin: '265104' }), r);
    assert.equal(r.code, 200);
    assert.ok(pinMatches('265104', state.dev.pin_hash));

    r = res();
    await login(req({ action: 'pin', device_id, device_secret, pin: '265104' }, false), r);
    assert.equal(r.code, 200);                                                     // signs in with the new PIN
});
