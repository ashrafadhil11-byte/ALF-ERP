// File: api/_routes/mcp.js — the ERP as a connector for ChatGPT, Gemini and Claude (Model Context Protocol,
// Streamable HTTP, JSON answers, no server-side sessions). The same reading tools as Farah, run as the signed-in user
// (their role and branch), so the AI app sees exactly what that person may see in the ERP. One tool changes data:
// update_status (one AWB, many AWBs, or every shipment of a MAWB / bag / container) and assign_delivery_agent (one or
// many), with the same checks as the ERP's status update; the AI app asks the user before it calls a tool that is not
// read-only.
// Sign-in: OAuth (api/_routes/oauth.js) → Bearer key on every call. No key / expired key → 401 that points to the sign-in.
import { serviceHeaders, sessionForEmployee } from '../_lib/auth.js';
import { TOOLS, runTool } from '../_lib/assistant.js';
import { propose, runProposal, callRoute } from '../_lib/ai-tasks.js';
import consolidationRoute from './consolidation.js';
import { sha, originOf } from './oauth.js';

const VERSION = '2025-06-18';
const READ = TOOLS.filter(t => !t.jobs && t.name !== 'more_tools');
const enc = encodeURIComponent;

/** "Assigned Delivery Agent" for one shipment or many (bulk), each with its docket / LR number */
export const ASSIGN_TOOL = {
    name: 'assign_delivery_agent',
    description: 'Assign the delivery agent (last mile, e.g. Delhivery, SMSA, DTDC) to one shipment or many at once, with the docket / LR number. '
        + 'One: awbs ["AWB"] + docket. Bulk: items [{awb, docket}] when each has its own docket, or awbs + one docket for all. At most 200. '
        + 'Sets the status "Assigned Delivery Agent" in the ERP as this user (same branch rules). If a docket is missing, ask the user; never invent one.',
    annotations: { title: 'Assign delivery agent', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {
        agent: { type: 'string', description: 'Delivery agent name, e.g. Delhivery' },
        items: { type: 'array', description: 'Bulk, each shipment its own docket', items: { type: 'object', properties: { awb: { type: 'string' }, docket: { type: 'string' } }, required: ['awb', 'docket'] } },
        awbs: { type: 'array', description: 'AWB numbers that share one docket (or a single AWB)', items: { type: 'string' } },
        docket: { type: 'string', description: 'One docket / LR number for every AWB in awbs' },
        remark: { type: 'string' }
    }, required: ['agent'] }
};

async function assignAgent(args, session) {
    const a = args || {};
    try {
        const p = await propose('assign_agent', { agent: a.agent, items: a.items, awbs: a.awbs, docket: a.docket, remark: a.remark, leg: 'delivery' }, session);
        const done = await runProposal(p, session, { session, agent: 'AI connector (MCP)' });
        return text({ done: done.message, assigned: p.title, shipments: p.lines });
    } catch (e) {
        return { ...text(`Not done: ${e.message}`), isError: true };
    }
}

/** a status for one AWB, many AWBs, or every shipment in a MAWB / bag / container */
export const STATUS_TOOL = {
    name: 'update_status',
    description: 'Change the status of shipments: one AWB, many AWBs (bulk, up to 200), or every shipment in a MAWB / bag / container (mawb). '
        + 'status = the status name or code (e.g. "In Transit", "Arrived at Destination Hub", "Out for Delivery", "Delivered"). '
        + 'Some statuses need more: driver (Pickup Assigned), to_branch (In Transit to Hub), mawb (Consolidated), remark (holds, failed, returns, cancel). '
        + 'For "Assigned Delivery Agent" use assign_delivery_agent. Runs as this user with the ERP\'s branch rules; confirm the list with the user first.',
    annotations: { title: 'Update shipment status', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {
        status: { type: 'string' },
        awbs: { type: 'array', items: { type: 'string' }, description: 'One or more AWB numbers' },
        mawb: { type: 'string', description: 'MAWB / bag / container number: updates every shipment in it' },
        location: { type: 'string' }, remark: { type: 'string' }, driver: { type: 'string' }, to_branch: { type: 'string' }
    }, required: ['status'] }
};

async function updateStatus(args, session) {
    const a = args || {};
    const auth = { session, agent: 'AI connector (MCP)' };
    try {
        let awbs = (Array.isArray(a.awbs) ? a.awbs : String(a.awbs || '').split(/[\s,]+/)).map(x => String(x).trim()).filter(Boolean);
        const mawb = String(a.mawb || '').trim();
        if (mawb) {
            // every shipment in that MAWB / bag / container (as this user may see it)
            const r = await callRoute('consolidation', consolidationRoute, { query: { mawb } }, auth);
            if (r.status >= 400) throw new Error(r.body?.error || `No consolidation with MAWB ${mawb}.`);
            const inIt = (r.body?.items || []).map(i => i.awb || i.bookings?.awb).filter(Boolean);
            if (!inIt.length) throw new Error(`MAWB ${mawb} has no shipments.`);
            awbs = [...new Set([...awbs, ...inIt])];
        }
        if (!awbs.length) throw new Error('Give the AWB number(s) or a MAWB.');
        const p = await propose('status', { awbs, status: a.status, location: a.location, remark: a.remark, driver: a.driver, to_branch: a.to_branch, mawb: mawb || a.mawb }, session);
        const done = await runProposal(p, session, auth);
        return text({ done: done.message, update: p.title, ...(mawb ? { mawb } : {}), shipments: p.lines });
    } catch (e) {
        return { ...text(`Not done: ${e.message}`), isError: true };
    }
}

/** the tools the AI app sees: Farah's reading tools + search / fetch (what ChatGPT expects of a connector) + assigning delivery agents */
export function toolList() {
    return [
        ...READ.map(t => ({ name: t.name, description: t.description, inputSchema: t.schema || { type: 'object', properties: {} }, annotations: { readOnlyHint: true } })),
        { name: 'search', description: 'Search the ERP for shipments (AWB, name, phone) and customers. Returns ids to use with fetch.', annotations: { readOnlyHint: true },
            inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
        { name: 'fetch', description: 'Full details of one search result by its id (shipment:AWB or customer:ID).', annotations: { readOnlyHint: true },
            inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
        STATUS_TOOL,
        ASSIGN_TOOL
    ];
}

const text = (v) => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) }] });

async function callTool(name, args, session, origin) {
    const ctx = { auth: { session, agent: 'AI connector (MCP)' }, proposals: [], jobs: false };
    if (name === 'search') {
        const query = String(args?.query || '').slice(0, 80);
        const [ships, custs] = await Promise.all([runTool('find_shipments', { text: query, limit: 10 }, session, ctx), runTool('customer_lookup', { query }, session, ctx)]);
        const s = (ships?.shipments || []).slice(0, 10).map(x => ({ id: `shipment:${x.awb}`, title: `${x.awb} — ${x.consignee || ''} (${x.current_status || x.status || ''})`, url: `${origin}/app/shipments?awb=${enc(x.awb)}` }));
        const c = (custs?.customers || []).slice(0, 5).map(x => ({ id: `customer:${x.customer_no}`, title: `${x.name || ''} ${x.phone || ''}`.trim(), url: `${origin}/app/customers` }));
        return text({ results: [...s, ...c] });
    }
    if (name === 'fetch') {
        const [kind, id] = String(args?.id || '').split(':');
        const d = kind === 'customer' ? await runTool('customer_lookup', { query: id }, session, ctx) : await runTool('shipment_details', { awb: id }, session, ctx);
        return text({ id: args.id, title: args.id, text: JSON.stringify(d), url: kind === 'customer' ? `${origin}/app/customers` : `${origin}/app/shipments?awb=${enc(id)}`, metadata: { source: 'Al-Farha Cargo ERP' } });
    }
    if (name === ASSIGN_TOOL.name) return assignAgent(args, session);
    if (name === STATUS_TOOL.name) return updateStatus(args, session);
    if (!READ.some(t => t.name === name)) return { ...text(`Unknown tool: ${name}`), isError: true };
    const out = await runTool(name, args || {}, session, ctx);
    return out?.error ? { ...text(out), isError: true } : text(out);
}

/** the user behind a connector key (null = sign in again) */
async function keyUser(authHeader) {
    const key = String(authHeader || '').replace(/^Bearer\s+/i, '');
    if (!key.startsWith('alf_at_')) return null;
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    const r = await fetch(`${rest}/mcp_tokens?access_hash=eq.${sha(key)}&revoked_at=is.null&select=id,employee_id,access_expires`, { headers: serviceHeaders() });
    const t = (r.ok ? await r.json() : [])[0];
    if (!t || new Date(t.access_expires) < new Date()) return null;
    fetch(`${rest}/mcp_tokens?id=eq.${t.id}`, { method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=minimal' }, body: JSON.stringify({ last_used_at: new Date().toISOString() }) }).catch(() => {});
    return sessionForEmployee(t.employee_id);
}

export async function answer(msg, session, origin) {
    const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'Invalid request');
    if (msg.id === undefined) return null;   // a notification (e.g. notifications/initialized): nothing to answer
    switch (msg.method) {
        case 'initialize':
            return reply({ protocolVersion: msg.params?.protocolVersion || VERSION, capabilities: { tools: { listChanged: false } },
                serverInfo: { name: 'Al-Farha Cargo ERP', version: '1.0.0' },
                instructions: `Al-Farha Cargo ERP (cargo company, Oman), as ${session.employee?.full_name || 'this user'} (${session.role}${session.branch ? ', branch ' + session.branch : ', all branches'}). Use the tools for live data; never invent numbers. `
                    + `You can change shipment status (update_status: one AWB, many, or a whole MAWB) and assign delivery agents (assign_delivery_agent, one or many, with docket / LR numbers): check the AWBs first and confirm the list with the user. `
                    + `Anything else is changed by the user in the ERP (${origin}/app).` });
        case 'ping': return reply({});
        case 'tools/list': return reply({ tools: toolList() });
        case 'tools/call':
            try { return reply(await callTool(msg.params?.name, msg.params?.arguments, session, origin)); }
            catch (e) { return reply({ ...text(`Error: ${e.message}`), isError: true }); }
        case 'resources/list': return reply({ resources: [] });
        case 'prompts/list': return reply({ prompts: [] });
        default: return fail(-32601, `Method not found: ${msg.method}`);
    }
}

export default async function handler(req, res) {
    const origin = originOf(req);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type, mcp-protocol-version, mcp-session-id');
    res.setHeader('Access-Control-Expose-Headers', 'www-authenticate, mcp-session-id');
    if (req.method === 'OPTIONS') return res.status(204).end();
    const session = await keyUser(req.headers?.authorization);
    if (!session) {
        res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp"`);
        return res.status(401).json({ error: 'Sign in to the Al-Farha Cargo ERP to use this connector.' });
    }
    if (req.method === 'GET') return res.status(405).json({ error: 'This connector answers POST requests only.' });
    if (req.method === 'DELETE') return res.status(200).json({});
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    req.auditUser = { id: session.user.id, name: session.employee?.full_name, role: session.role, branch: session.branch };   // Activity log: who
    const body = req.body;
    const many = Array.isArray(body);
    const out = (await Promise.all((many ? body : [body]).map(m => answer(m, session, origin)))).filter(Boolean);
    if (!out.length) return res.status(202).end();
    return res.status(200).json(many ? out : out[0]);
}
