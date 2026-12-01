// File: api/_routes/oauth.js — sign-in for the AI connector (ChatGPT, Gemini, Claude → /api/mcp). OAuth 2.1 + PKCE.
//   GET  ?wk=oauth-protected-resource[/api/mcp] | oauth-authorization-server | openid-configuration   (from /.well-known/…)
//   POST ?step=register   { redirect_uris, client_name }            dynamic client registration (the AI app registers itself)
//   GET  ?step=client&client_id                                     the consent page: which app is asking
//   POST ?step=approve    { client_id, redirect_uri, code_challenge, state }   signed-in ERP user taps Allow → { redirect }
//   POST ?step=token      grant_type=authorization_code | refresh_token   → access token (1 h) + refresh token (60 days, rotating)
//   GET  ?step=apps                                                 my connected apps;  POST ?step=revoke { id }   disconnect
// Keys are random; only SHA-256 hashes are stored. The connector then sees exactly what this user may see in the ERP.
import { createHash, randomBytes } from 'node:crypto';
import { requireSession, serviceHeaders } from '../_lib/auth.js';

const enc = encodeURIComponent;
const ACCESS_S = 3600, REFRESH_S = 60 * 86400, CODE_S = 600;
export const sha = (v) => createHash('sha256').update(String(v || '')).digest('hex');
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rand = (prefix) => prefix + b64url(randomBytes(32));
export const originOf = (req) => `https://${String(req.headers?.['x-forwarded-host'] || req.headers?.host || 'alf-erp.vercel.app').split(',')[0].trim()}`;
/** PKCE: base64url(sha256(verifier)) must equal the challenge */
export const pkceOk = (verifier, challenge) => Boolean(verifier && challenge) && b64url(createHash('sha256').update(String(verifier)).digest()) === challenge;
const okRedirect = (u) => { try { const x = new URL(u); return x.protocol === 'https:' || (x.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(x.hostname)); } catch { return false; } };

export function metadata(origin) {
    return {
        resource: { resource: `${origin}/api/mcp`, authorization_servers: [origin], bearer_methods_supported: ['header'], resource_name: 'Al-Farha Cargo ERP' },
        server: {
            issuer: origin,
            authorization_endpoint: `${origin}/app/connect`,
            token_endpoint: `${origin}/api/oauth?step=token`,
            registration_endpoint: `${origin}/api/oauth?step=register`,
            revocation_endpoint: `${origin}/api/oauth?step=revoke_token`,
            response_types_supported: ['code'],
            grant_types_supported: ['authorization_code', 'refresh_token'],
            code_challenge_methods_supported: ['S256'],
            token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
            scopes_supported: ['erp.read']
        }
    };
}

export default async function handler(req, res) {
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    const q = req.query || {};
    const origin = originOf(req);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return res.status(204).end();
    const get = async (path) => { const r = await fetch(`${rest}/${path}`, { headers: serviceHeaders() }); return r.ok ? r.json() : []; };
    const post = async (table, row) => { const r = await fetch(`${rest}/${table}`, { method: 'POST', headers: { ...serviceHeaders(), Prefer: 'return=representation' }, body: JSON.stringify(row) }); return r.ok ? (await r.json())[0] : null; };
    const patch = (path, body) => fetch(`${rest}/${path}`, { method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=minimal' }, body: JSON.stringify(body) });
    const oauthErr = (status, error, description) => res.status(status).json({ error, error_description: description });
    const b = req.body && typeof req.body === 'object' ? req.body : {};

    // ---------- discovery (/.well-known/…) ----------
    if (q.wk) {
        const m = metadata(origin);
        if (String(q.wk).startsWith('oauth-protected-resource')) return res.status(200).json(m.resource);
        if (['oauth-authorization-server', 'openid-configuration'].some(k => String(q.wk).startsWith(k))) return res.status(200).json(m.server);
        return res.status(404).json({ error: 'not_found' });
    }

    // ---------- the AI app registers itself ----------
    if (q.step === 'register' && req.method === 'POST') {
        const uris = (Array.isArray(b.redirect_uris) ? b.redirect_uris : []).map(String).slice(0, 10);
        if (!uris.length || !uris.every(okRedirect)) return oauthErr(400, 'invalid_redirect_uri', 'redirect_uris must be https URLs.');
        const client = { client_id: rand('alf_app_'), client_name: String(b.client_name || 'AI app').slice(0, 80), redirect_uris: uris };
        if (!(await post('mcp_clients', client))) return oauthErr(500, 'server_error', 'Could not register.');
        return res.status(201).json({ ...client, client_id_issued_at: Math.floor(Date.now() / 1000), token_endpoint_auth_method: 'none',
            grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] });
    }

    // ---------- token ----------
    if (q.step === 'token' && req.method === 'POST') {
        const client = (await get(`mcp_clients?client_id=eq.${enc(b.client_id || '')}&select=client_id,client_name`))[0];
        if (!client) return oauthErr(401, 'invalid_client', 'Unknown client.');
        let employee = null;
        if (b.grant_type === 'authorization_code') {
            const c = (await get(`mcp_codes?code_hash=eq.${sha(b.code)}&select=*`))[0];
            if (!c || c.used_at || new Date(c.expires_at) < new Date() || c.client_id !== client.client_id) return oauthErr(400, 'invalid_grant', 'Code expired or already used.');
            if (b.redirect_uri && b.redirect_uri !== c.redirect_uri) return oauthErr(400, 'invalid_grant', 'redirect_uri does not match.');
            if (!pkceOk(b.code_verifier, c.code_challenge)) return oauthErr(400, 'invalid_grant', 'PKCE check failed.');
            await patch(`mcp_codes?id=eq.${c.id}`, { used_at: new Date().toISOString() });
            employee = c.employee_id;
        } else if (b.grant_type === 'refresh_token') {
            const t = (await get(`mcp_tokens?refresh_hash=eq.${sha(b.refresh_token)}&revoked_at=is.null&select=*`))[0];
            if (!t || t.client_id !== client.client_id || new Date(t.refresh_expires) < new Date()) return oauthErr(400, 'invalid_grant', 'Refresh token expired — connect again.');
            await patch(`mcp_tokens?id=eq.${t.id}`, { revoked_at: new Date().toISOString() });   // rotating: the old pair stops working
            employee = t.employee_id;
        } else return oauthErr(400, 'unsupported_grant_type', 'Use authorization_code or refresh_token.');
        const emp = (await get(`employees?id=eq.${enc(employee)}&select=id,active`))[0];
        if (!emp || emp.active === false) return oauthErr(400, 'invalid_grant', 'This ERP user is not active.');
        const access = rand('alf_at_'), refresh = rand('alf_rt_');
        const now = Date.now();
        const saved = await post('mcp_tokens', { access_hash: sha(access), refresh_hash: sha(refresh), client_id: client.client_id, client_name: client.client_name, employee_id: employee,
            access_expires: new Date(now + ACCESS_S * 1000).toISOString(), refresh_expires: new Date(now + REFRESH_S * 1000).toISOString() });
        if (!saved) return oauthErr(500, 'server_error', 'Could not issue a token.');
        return res.status(200).json({ access_token: access, token_type: 'Bearer', expires_in: ACCESS_S, refresh_token: refresh, scope: 'erp.read' });
    }
    if (q.step === 'revoke_token' && req.method === 'POST') {
        const h = sha(b.token);
        await patch(`mcp_tokens?or=(access_hash.eq.${h},refresh_hash.eq.${h})`, { revoked_at: new Date().toISOString() });
        return res.status(200).json({});
    }

    // ---------- the consent page (signed-in ERP user) ----------
    if (q.step === 'client' && req.method === 'GET') {
        const c = (await get(`mcp_clients?client_id=eq.${enc(q.client_id || '')}&select=client_id,client_name,redirect_uris`))[0];
        if (!c) return res.status(404).json({ error: 'This app is not registered — start again from the AI app.' });
        return res.status(200).json({ client: { client_id: c.client_id, client_name: c.client_name, redirect_ok: c.redirect_uris.includes(String(q.redirect_uri || '')) } });
    }
    const session = await requireSession(req, res);
    if (!session) return;
    if (q.step === 'approve' && req.method === 'POST') {
        const c = (await get(`mcp_clients?client_id=eq.${enc(b.client_id || '')}&select=client_id,redirect_uris`))[0];
        if (!c) return res.status(404).json({ error: 'This app is not registered — start again from the AI app.' });
        if (!c.redirect_uris.includes(String(b.redirect_uri || ''))) return res.status(400).json({ error: 'The return address does not match this app.' });
        if (!/^[A-Za-z0-9_-]{43,128}$/.test(String(b.code_challenge || ''))) return res.status(400).json({ error: 'Missing PKCE code challenge — start again from the AI app.' });
        const code = rand('alf_code_');
        await post('mcp_codes', { code_hash: sha(code), client_id: c.client_id, redirect_uri: b.redirect_uri, code_challenge: b.code_challenge, employee_id: session.user.id,
            expires_at: new Date(Date.now() + CODE_S * 1000).toISOString() });
        const u = new URL(b.redirect_uri);
        u.searchParams.set('code', code);
        if (b.state) u.searchParams.set('state', String(b.state));
        return res.status(200).json({ redirect: u.toString() });
    }
    if (q.step === 'apps' && req.method === 'GET') {
        const rows = await get(`mcp_tokens?employee_id=eq.${enc(session.user.id)}&revoked_at=is.null&refresh_expires=gt.${enc(new Date().toISOString())}&select=id,client_name,created_at,last_used_at&order=created_at.desc`);
        return res.status(200).json({ apps: rows, url: `${origin}/api/mcp` });
    }
    if (q.step === 'revoke' && req.method === 'POST') {
        await patch(`mcp_tokens?id=eq.${enc(b.id)}&employee_id=eq.${enc(session.user.id)}`, { revoked_at: new Date().toISOString() });
        return res.status(200).json({ success: true });
    }
    return res.status(400).json({ error: 'Unknown step.' });
}
