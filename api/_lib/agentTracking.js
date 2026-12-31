// File: api/_lib/agentTracking.js — how a delivery / forwarding agent is tracked (table agent_tracking, migration 079).
// Our own couriers are known by name (carrierForAgent). Any other name is asked about once: a manager answers
// "17TRACK" or "by hand". Until then its shipments are updated by hand.
import { carrierForAgent } from './integrations/connectors.js';
import { serviceHeaders } from './auth.js';

const enc = encodeURIComponent;
const table = () => `${process.env.SUPABASE_URL}/rest/v1/agent_tracking`;

/** "DP World", "dp-world" and "DPWORLD" are the same agent */
export const agentKey = (name) => String(name ?? '').normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '').slice(0, 60);

/** every answered or waiting agent: { KEY: row } */
export async function agentRows() {
    const r = await fetch(`${table()}?select=*&limit=1000`, { headers: serviceHeaders() });
    if (!r.ok) throw new Error('The agents could not be read');
    return Object.fromEntries((await r.json()).map(a => [a.key, a]));
}

/** An agent's tracking: { carrier: 'smsa' … } our own connection · { carrier: '17track', code } · 'manual' · 'ask' (no answer yet) */
export function trackingOf(name, rows) {
    const own = carrierForAgent(name);
    if (own) return { carrier: own };
    const key = agentKey(name);
    if (!key) return { carrier: 'manual' };
    const row = rows[key];
    if (row?.method === '17track') return { carrier: '17track', code: row.carrier_code || null };
    return { carrier: row?.method === 'manual' ? 'manual' : 'ask' };
}

/**
 * Remembers agent names that were not used before, so a manager can be asked about them.
 * @param used [{ name, kind: 'delivery' | 'forwarding' }]
 * @returns the ones still without an answer: [{ key, name, kind }]. Never fails the save it belongs to.
 */
export async function noteAgents(used, { branch, by } = {}) {
    try {
        const list = used.map(u => ({ key: agentKey(u.name), name: String(u.name ?? '').trim().slice(0, 60), kind: u.kind }))
            .filter((u, i, all) => u.key && !carrierForAgent(u.name) && all.findIndex(x => x.key === u.key) === i);
        if (!list.length) return [];
        await fetch(`${table()}?on_conflict=key`, {
            method: 'POST',
            headers: { ...serviceHeaders(), Prefer: 'resolution=ignore-duplicates,return=minimal' },
            body: JSON.stringify(list.map(u => ({ ...u, branch_code: branch || null, created_by_name: by || null })))
        });
        const r = await fetch(`${table()}?key=in.(${list.map(u => enc(`"${u.key}"`)).join(',')})&method=is.null&select=key,name,kind`, { headers: serviceHeaders() });
        const waiting = r.ok ? await r.json() : [];
        return Array.isArray(waiting) ? waiting : [];
    } catch { return []; }
}

// ---------- 17TRACK's list of couriers (public, about 3,700 names), kept while the server is warm ----------
const LIST = 'https://res.17track.net/asset/carrier/info/apicarrier.all.json';
let couriers = null;
async function courierList() {
    if (couriers) return couriers;
    const r = await fetch(LIST, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('17TRACK\'s courier list did not open');
    couriers = (await r.json()).filter(c => c?.key && c._name).map(c => ({ code: c.key, name: String(c._name).trim(), country: c._country_iso || null, site: String(c._url || '').replace(/^https?:\/\/(www\.)?/i, '').replace(/\/.*$/, '') || null }));
    return couriers;
}
export function rankCouriers(list, q, max = 6) {
    const words = String(q || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean), whole = agentKey(q);
    if (!whole) return [];
    const score = (c) => {
        const k = agentKey(c.name), n = c.name.toLowerCase();
        return k === whole ? 0 : k.startsWith(whole) ? 1 : words.every(w => n.includes(w)) ? 2 : 9;
    };
    return list.map(c => ({ c, s: score(c) })).filter(x => x.s < 9).sort((a, b) => a.s - b.s || a.c.name.length - b.c.name.length).slice(0, max)
        .map(x => ({ ...x.c, exact: x.s === 0 }));
}
export const findCouriers = async (q) => rankCouriers(await courierList(), q);
export const courierByCode = async (code) => (await courierList()).find(c => c.code === Number(code)) || null;
