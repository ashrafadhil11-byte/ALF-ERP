// File: api/_routes/mcp.js — the ERP as a connector for ChatGPT, Gemini and Claude (Model Context Protocol,
// Streamable HTTP, JSON answers, no server-side sessions). The same reading tools as Farah, run as the signed-in user
// (their role and branch), so the AI app sees exactly what that person may see in the ERP. Three tools change data:
// update_status (some boxes of a shipment, one AWB, many AWBs, or every shipment of a MAWB / bag / container),
// assign_delivery_agent (some boxes, one AWB or many) and create_consolidation (a new MAWB / bag / container / truck,
// optionally loaded) and update_packing_list (items in one box, several boxes or every box), with the same checks as the
// ERP's pages; the AI app asks the user before it calls a tool that is
// not read-only.
// Sign-in: OAuth (api/_routes/oauth.js) → Bearer key on every call. No key / expired key → 401 that points to the sign-in.
import { serviceHeaders, sessionForEmployee } from '../_lib/auth.js';
import { TOOLS, runTool } from '../_lib/assistant.js';
import { propose, runProposal, callRoute } from '../_lib/ai-tasks.js';
import consolidationRoute from './consolidation.js';
import { readPacking, changePacking, listOf } from '../_lib/packing-ops.js';
import { sha, originOf } from './oauth.js';

const VERSION = '2025-06-18';
const READ = TOOLS.filter(t => !t.jobs && t.name !== 'more_tools');
const enc = encodeURIComponent;

/** "Assigned Delivery Agent" for one shipment or many (bulk), each with its docket / LR number */
export const ASSIGN_TOOL = {
    name: 'assign_delivery_agent',
    description: 'Assign the delivery agent (last mile, e.g. Delhivery, SMSA, DTDC) with the docket / LR number: to some boxes of a shipment, a whole shipment, or many shipments at once. '
        + 'Whole shipment: awbs ["AWB"] + docket. Some boxes only: awbs ["AWB"] + boxes [box numbers] + docket (get the box numbers and weights from shipment_details first; e.g. "the 6.4 kg box"). '
        + 'Bulk: items [{awb, docket, boxes?}] when each has its own docket, or awbs + one docket for all. At most 200. '
        + 'Sets the status "Assigned Delivery Agent" (for those boxes only, when boxes are given) as this user (same branch rules). event_at: when it happened, if not now (Oman time unless a zone is given). If a docket is missing, ask the user; never invent one.',
    annotations: { title: 'Assign delivery agent', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {
        agent: { type: 'string', description: 'Delivery agent name, e.g. Delhivery' },
        items: { type: 'array', description: 'Bulk, each shipment its own docket (and optionally only some of its boxes)', items: { type: 'object', properties: { awb: { type: 'string' }, docket: { type: 'string' }, boxes: { type: 'array', items: { type: 'integer' } } }, required: ['awb', 'docket'] } },
        awbs: { type: 'array', description: 'AWB numbers that share one docket (or a single AWB)', items: { type: 'string' } },
        boxes: { type: 'array', items: { type: 'integer' }, description: 'With one AWB: only these box numbers (1, 2, …). Leave out for the whole shipment.' },
        docket: { type: 'string', description: 'One docket / LR number for every AWB in awbs' },
        remark: { type: 'string' },
        event_at: { type: 'string', description: 'When it happened, if not now: YYYY-MM-DD HH:MM in Oman time (e.g. 2026-12-18 14:30), or with a zone (2026-12-18T14:30+05:30). Not in the future. Leave out for now.' }
    }, required: ['agent'] }
};

async function assignAgent(args, session) {
    const a = args || {};
    try {
        const p = await propose('assign_agent', { agent: a.agent, items: a.items, awbs: a.awbs, boxes: a.boxes, docket: a.docket, remark: a.remark, event_at: a.event_at, leg: 'delivery' }, session);
        const done = await runProposal(p, session, { session, agent: 'AI connector (MCP)' });
        return text({ done: done.message, assigned: p.title, shipments: p.lines });
    } catch (e) {
        return { ...text(`Not done: ${e.message}`), isError: true };
    }
}

/** a status for one AWB, many AWBs, or every shipment in a MAWB / bag / container */
export const STATUS_TOOL = {
    name: 'update_status',
    description: 'Change the status of shipments: some boxes of one shipment (awbs ["AWB"] + boxes [box numbers]; items [{awb, boxes}] for several), one AWB, many AWBs (bulk, up to 200), or every shipment in a MAWB / bag / container (mawb). '
        + 'Boxes of one shipment can move separately; shipment_details lists each box (number, weight, status). '
        + 'status = the status name or code (e.g. "In Transit", "Arrived at Destination Hub", "Out for Delivery", "Delivered"). '
        + 'Some statuses need more: driver (Pickup Assigned), to_branch (In Transit to Hub), mawb (Consolidated), remark (holds, failed, returns, cancel). '
        + 'event_at: when it happened, if not now (e.g. the time on the carrier\'s scan or the driver\'s report; Oman time unless a zone is given). '
        + 'For "Assigned Delivery Agent" use assign_delivery_agent. Runs as this user with the ERP\'s branch rules; confirm the list with the user first.',
    annotations: { title: 'Update shipment status', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {
        status: { type: 'string' },
        awbs: { type: 'array', items: { type: 'string' }, description: 'One or more AWB numbers' },
        boxes: { type: 'array', items: { type: 'integer' }, description: 'With one AWB: only these box numbers. Leave out for the whole shipment.' },
        items: { type: 'array', description: 'Several shipments, each only some boxes', items: { type: 'object', properties: { awb: { type: 'string' }, boxes: { type: 'array', items: { type: 'integer' } } }, required: ['awb', 'boxes'] } },
        mawb: { type: 'string', description: 'MAWB / bag / container number: updates every shipment in it' },
        location: { type: 'string' }, remark: { type: 'string' }, driver: { type: 'string' }, to_branch: { type: 'string' },
        event_at: { type: 'string', description: 'When it happened, if not now: YYYY-MM-DD HH:MM in Oman time (e.g. 2026-12-18 14:30), or with a zone (2026-12-18T14:30+05:30). Not in the future. Leave out for now.' }
    }, required: ['status'] }
};

async function updateStatus(args, session) {
    const a = args || {};
    const auth = { session, agent: 'AI connector (MCP)' };
    try {
        let awbs = (Array.isArray(a.awbs) ? a.awbs : String(a.awbs || '').split(/[\s,]+/)).map(x => String(x).trim()).filter(Boolean);
        for (const i of Array.isArray(a.items) ? a.items : []) if (i?.awb && !awbs.includes(String(i.awb).trim())) awbs.push(String(i.awb).trim());
        const mawb = String(a.mawb || '').trim();
        if (mawb) {
            // every shipment in that MAWB / bag / container (as this user may see it)
            const r = await callRoute('consolidation', consolidationRoute, { query: { mawb, for: 'status' } }, auth);
            if (r.status >= 400) throw new Error(r.body?.error || `No consolidation with MAWB ${mawb}.`);
            const inIt = (r.body?.items || []).map(i => i.awb || i.bookings?.awb).filter(Boolean);
            if (!inIt.length) throw new Error(`MAWB ${mawb} has no shipments.`);
            awbs = [...new Set([...awbs, ...inIt])];
        }
        if (!awbs.length) throw new Error('Give the AWB number(s) or a MAWB.');
        if (mawb && (a.boxes?.length || a.items?.length)) throw new Error('Boxes go with AWBs, not with a whole MAWB.');
        const p = await propose('status', { awbs, boxes: a.boxes, items: a.items, status: a.status, location: a.location, remark: a.remark, driver: a.driver, to_branch: a.to_branch, mawb: mawb || a.mawb, event_at: a.event_at }, session);
        const done = await runProposal(p, session, auth);
        return text({ done: done.message, update: p.title, ...(mawb ? { mawb } : {}), shipments: p.lines });
    } catch (e) {
        return { ...text(`Not done: ${e.message}`), isError: true };
    }
}

/** a new MAWB / bag / container / truck, empty or with shipments (all boxes, or some boxes) loaded */
export const CONSOLIDATION_TOOL = {
    name: 'create_consolidation',
    description: 'Create a consolidation: a new MAWB (air), bag, container (sea) or truck (road), empty or with shipments loaded in it. '
        + 'mawb = the MAWB / bag / container / truck number (ask the user; never invent one). Optional: carrier, flight_no, departure_date (YYYY-MM-DD), dest_country, box_start (e.g. 401 or D1), notes; '
        + 'container: container_size, seal_no, vessel, voyage, bl_no, eta. Load: awbs (all their boxes) and/or items [{awb, boxes}] for some boxes only. '
        + 'Same rules as the Consolidation page, as this user. Confirm the number and the shipment list with the user first.',
    annotations: { title: 'Create consolidation', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: { type: 'object', properties: {
        mawb: { type: 'string' }, kind: { type: 'string', enum: ['mawb', 'bag', 'container', 'truck'] }, mode: { type: 'string', enum: ['air', 'sea', 'road'] },
        carrier: { type: 'string' }, flight_no: { type: 'string' }, departure_date: { type: 'string' }, dest_country: { type: 'string' },
        box_start: { type: 'string' }, notes: { type: 'string' },
        container_size: { type: 'string' }, seal_no: { type: 'string' }, vessel: { type: 'string' }, voyage: { type: 'string' }, bl_no: { type: 'string' }, eta: { type: 'string' },
        awbs: { type: 'array', items: { type: 'string' }, description: 'Shipments to load, all their boxes' },
        items: { type: 'array', description: 'Shipments to load with only some boxes', items: { type: 'object', properties: { awb: { type: 'string' }, boxes: { type: 'array', items: { type: 'integer' } } }, required: ['awb', 'boxes'] } }
    }, required: ['mawb'] }
};

async function createConsolidation(args, session) {
    try {
        const p = await propose('consolidation_create', args || {}, session);
        const done = await runProposal(p, session, { session, agent: 'AI connector (MCP)' });
        return { ...text({ done: done.message, created: p.title, details: p.lines }), ...(done.ok ? {} : { isError: true }) };
    } catch (e) {
        return { ...text(`Not done: ${e.message}`), isError: true };
    }
}

/** the packing list of a shipment: each box and its items */
export const PACKING_READ_TOOL = {
    name: 'get_packing_list',
    description: 'The packing list of a shipment: each box (1, 2, …) and the items in it (item, qty, optional value). Read it before changing it.',
    annotations: { title: 'Packing list', readOnlyHint: true },
    inputSchema: { type: 'object', properties: { awb: { type: 'string' } }, required: ['awb'] }
};

/** add / change / remove packing list items: one box, several boxes or every box; one shipment or several */
export const PACKING_TOOL = {
    name: 'update_packing_list',
    description: 'Create or change the packing list of shipments, box by box. changes = a list, each: op add | set | remove | clear, '
        + 'boxes [box numbers] or "all" (or box: one number), item, qty (default 1), value (optional, for customs), awb (or the call\'s awb). '
        + 'add: puts the item in each of those boxes (the same item again adds to its quantity). set: makes that item\'s quantity / value exactly this in each box (adds it if missing). '
        + 'remove: takes the item out of those boxes. clear: empties those boxes. Several shipments: give awb on each change. At most 200 changes. '
        + 'Box numbers come from get_packing_list / shipment_details. Everything is checked before anything is saved; runs as this user (same branch rules). Confirm the list with the user first.',
    annotations: { title: 'Update packing list', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: { type: 'object', properties: {
        awb: { type: 'string', description: 'The shipment, when every change is for the same one' },
        changes: { type: 'array', items: { type: 'object', properties: {
            op: { type: 'string', enum: ['add', 'set', 'remove', 'clear'] },
            awb: { type: 'string' },
            boxes: { description: 'Box numbers, or "all"', anyOf: [{ type: 'array', items: { type: 'integer' } }, { type: 'string', enum: ['all'] }] },
            box: { type: 'integer', description: 'One box' },
            item: { type: 'string' }, qty: { type: 'number' }, value: { type: 'number' }
        }, required: ['op'] } }
    }, required: ['changes'] }
};

async function packing(name, args, session) {
    const auth = { session, agent: 'AI connector (MCP)' };
    try {
        if (name === PACKING_READ_TOOL.name) return text(listOf(await readPacking(args?.awb, auth)));
        const r = await changePacking(args, auth);
        return text({ done: r.done, packing_lists: r.lists });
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
        ASSIGN_TOOL,
        CONSOLIDATION_TOOL,
        PACKING_READ_TOOL,
        PACKING_TOOL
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
    if (name === CONSOLIDATION_TOOL.name) return createConsolidation(args, session);
    if (name === PACKING_TOOL.name || name === PACKING_READ_TOOL.name) return packing(name, args, session);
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
                    + `You can change shipment status (update_status: some boxes of a shipment, one AWB, many, or a whole MAWB), assign delivery agents (assign_delivery_agent: some boxes, one AWB or many, with docket / LR numbers), both at a past date and time when the user gives one (event_at), create consolidations (create_consolidation: a new MAWB / bag / container / truck, optionally loaded) and fill in packing lists (get_packing_list, update_packing_list: items in one box, several boxes or every box). `
                    + `The boxes of one shipment can move separately: shipment_details lists each box (number, weight, status, its own delivery agent). Check the AWBs first and confirm with the user. `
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
