import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pkceOk, metadata, originOf } from '../api/_routes/oauth.js';
import { toolList, answer } from '../api/_routes/mcp.js';

const session = { user: { id: 'u1' }, employee: { full_name: 'Test User' }, role: 'super_admin', branch: null };

test('PKCE: only the matching verifier passes', () => {
    const verifier = 'a'.repeat(50);
    const challenge = createHash('sha256').update(verifier).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    assert.equal(pkceOk(verifier, challenge), true);
    assert.equal(pkceOk('b'.repeat(50), challenge), false);
    assert.equal(pkceOk('', challenge), false);
});

test('discovery: the resource points to this site as its sign-in server', () => {
    const o = originOf({ headers: { host: 'alf-erp.vercel.app' } });
    const m = metadata(o);
    assert.equal(m.resource.resource, 'https://alf-erp.vercel.app/api/mcp');
    assert.deepEqual(m.resource.authorization_servers, ['https://alf-erp.vercel.app']);
    assert.equal(m.server.authorization_endpoint, 'https://alf-erp.vercel.app/app/connect');
    assert.deepEqual(m.server.code_challenge_methods_supported, ['S256']);
});

test('tools: read-only only, with search and fetch; no job tools', () => {
    const t = toolList();
    const names = t.map(x => x.name);
    assert.ok(names.includes('find_shipments') && names.includes('search') && names.includes('fetch'));
    assert.ok(!names.some(n => n.startsWith('propose_') || n === 'add_todo' || n === 'more_tools'));
    assert.ok(t.every(x => x.annotations?.readOnlyHint === true && x.inputSchema?.type === 'object'));
});

test('protocol: initialize, tools/list, notifications, unknown method', async () => {
    const init = await answer({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, session, 'https://x');
    assert.equal(init.result.serverInfo.name, 'Al-Farha Cargo ERP');
    assert.ok(init.result.capabilities.tools);
    const list = await answer({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, session, 'https://x');
    assert.ok(list.result.tools.length > 5);
    assert.equal(await answer({ jsonrpc: '2.0', method: 'notifications/initialized' }, session, 'https://x'), null);
    const bad = await answer({ jsonrpc: '2.0', id: 3, method: 'nope' }, session, 'https://x');
    assert.equal(bad.error.code, -32601);
    const unknownTool = await answer({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'propose_status_update', arguments: {} } }, session, 'https://x');
    assert.equal(unknownTool.result.isError, true);
});
