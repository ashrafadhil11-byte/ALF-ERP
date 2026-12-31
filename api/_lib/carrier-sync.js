// File: api/_lib/carrier-sync.js — pulls tracking from carriers and updates shipments.
// Which shipments: not archived, not closed, with a forwarding docket ("Assigned Forwarding Agent") or a delivery docket
// ("Assigned Delivery Agent"). The delivery agent's docket wins once set (the last-mile leg, e.g. Delhivery in India).
// A carrier that tracks each piece (DHL): its scans are matched to our boxes, so boxes that travel separately each show their own progress.
// Which carrier: our own connection by the agent's name, or 17TRACK / by hand as a manager answered (agentTracking.js).
// By hand, or no answer yet: left out here, and shown so on the shipment (bookings.carrier 'manual' / 'ask').
import CONNECTORS, { tidyCarrierEvents, matchCarrierPieces } from './integrations/connectors.js';
import { callApi } from './integrations/http.js';
import { serviceHeaders } from './auth.js';
import { agentRows, noteAgents, trackingOf } from './agentTracking.js';
import { customerUpdates } from './customerEmail.js';

const CLOSED = ['DELIVERED', 'REVIEW_REQUESTED', 'REVIEWED', 'CANCELLED', 'RETURNED_TO_SHIPPER'];
// a shipment marked "Returned to Shipper" is still checked for 30 days after the carrier's last update: the carrier may
// still deliver it, hold it for collection, or the return may have been read from a warning
const RETURN_WATCH_DAYS = 30;
const CONCURRENCY = 4;
const READ = 500;            // open shipments looked at per run (the ones by hand are among them)
const MAX_17TRACK = 200;     // asked 40 at a time, so many cost little

/**
 * @param opts.awb    sync just this AWB
 * @param opts.branch only this branch (non-admin "Sync now")
 * @param opts.limit  max shipments per run (oldest-synced first)
 */
/** A carrier that tracks each piece (DHL): which of our boxes each piece is. Saves new links. → { pieceId: boxNo } | null */
async function carrierBoxes(rest, bookingId, ids) {
    if (!Array.isArray(ids) || ids.length < 2) return null;
    const r = await fetch(`${rest}/booking_pieces?booking_id=eq.${bookingId}&select=piece_no,carrier_piece_id&order=piece_no.asc`, { headers: serviceHeaders() });
    const m = matchCarrierPieces(ids, r.ok ? await r.json() : []);
    if (!m) return null;
    await Promise.all(m.assign.map(a => fetch(`${rest}/booking_pieces?booking_id=eq.${bookingId}&piece_no=eq.${a.piece_no}`, {
        method: 'PATCH',
        headers: { ...serviceHeaders(), Prefer: 'return=minimal' },
        body: JSON.stringify({ carrier_piece_id: a.carrier_piece_id })
    })));
    return m.map;
}

export async function runCarrierSync({ awb, branch, limit = 40 } = {}) {
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    const filters = ['archived=is.false', 'or=(fwd_docket.not.is.null,delivery_docket.not.is.null)', `current_status_code=not.in.(${CLOSED.join(',')})`];
    if (awb) filters.push(`awb=eq.${encodeURIComponent(awb)}`);
    if (branch) filters.push(`branch_code=eq.${encodeURIComponent(branch)}`);
    const cols = 'select=id,awb,branch_code,carrier,carrier_error,fwd_agent,fwd_docket,delivery_agent,delivery_docket&order=carrier_synced_at.asc.nullsfirst';
    const since = new Date(Date.now() - RETURN_WATCH_DAYS * 864e5).toISOString();
    // the same filters, but only returned shipments whose carrier updated in the last 30 days (a second "or" goes inside "and")
    const returned = filters.map(f => f.startsWith('current_status_code=') ? 'current_status_code=eq.RETURNED_TO_SHIPPER' : f)
        .concat(`and=(or(carrier_last_event_at.gte.${since},carrier_last_event_at.is.null))`);
    const [br, rr] = await Promise.all([
        fetch(`${rest}/bookings?${filters.join('&')}&${cols}&limit=${READ}`, { headers: serviceHeaders() }),
        fetch(`${rest}/bookings?${returned.join('&')}&${cols}&limit=${Math.max(5, Math.ceil(limit / 4))}`, { headers: serviceHeaders() })
    ]);
    const all = [...(br.ok ? await br.json() : []), ...(rr.ok ? await rr.json() : [])];

    // One Integrations lookup for all carriers.
    const ir = await fetch(`${rest}/integrations?kind=eq.carrier&select=*`, { headers: serviceHeaders() });
    const rows = Object.fromEntries((ir.ok ? await ir.json() : []).map(r => [r.adapter, r]));

    const summary = { checked: 0, updated: 0, moved: 0, skipped: 0, manual: 0, waiting: 0, errors: [] };
    const perCarrier = {};

    // ---------- how each one is tracked ----------
    for (const b of all) {
        b.lastMile = Boolean(String(b.delivery_docket || '').trim());
        b.agent = b.lastMile ? b.delivery_agent : b.fwd_agent;
        b.docket = String((b.lastMile ? b.delivery_docket : b.fwd_docket) || '').trim();
    }
    // the answers could not be read: our own connections still run, the rest waits for the next sync
    const agents = await agentRows().catch(() => null);
    for (const b of all) { b.way = trackingOf(b.agent, agents || {}); if (!agents && ['ask', 'manual'].includes(b.way.carrier)) b.way = { carrier: 'later' }; }
    const asked = all.filter(b => b.way.carrier === 'ask');
    await noteAgents(asked.map(b => ({ name: b.agent, kind: b.lastMile ? 'delivery' : 'forwarding' })), { branch: asked[0]?.branch_code });   // names that came another way
    summary.waiting = asked.length;
    summary.manual = all.filter(b => b.way.carrier === 'manual').length;
    for (const way of ['manual', 'ask']) {
        const change = all.filter(b => b.way.carrier === way && (b.carrier !== way || b.carrier_error));
        for (let i = 0; i < change.length; i += 100) await fetch(`${rest}/bookings?id=in.(${change.slice(i, i + 100).map(b => b.id).join(',')})`, {
            method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=minimal' }, body: JSON.stringify({ carrier: way, carrier_error: null })
        });
    }
    const by17 = all.filter(b => b.way.carrier === '17track').slice(0, MAX_17TRACK);
    const own = all.filter(b => !['manual', 'ask', 'later', '17track'].includes(b.way.carrier));
    const bookings = own.slice(0, limit);

    /** saves one shipment's updates, or why there are none. `read` gives the carrier's events. */
    async function save(b, carrier, conn, read) {
        const { lastMile } = b;
        try {
            // the carrier's first updates in our words: "Record Created with ...", "Collected by ..." (forwarding leg only)
            const name = String(conn.label || carrier).replace(/\s*\(.*$/, '').replace(/\s+B2B$/i, '');
            const raw = await read();
            const boxOf = await carrierBoxes(rest, b.id, raw?.pieceIds);
            const events = tidyCarrierEvents(raw, name, !lastMile).map(({ carrierPieces, ...e }) => {
                // the carrier's pieces → our box numbers (no pieces, or pieces we can't match = the whole shipment)
                const nos = boxOf && carrierPieces?.length ? carrierPieces.map(id => boxOf[id]).filter(Boolean) : [];
                return nos.length ? { ...e, pieces: nos } : e;
            });
            const r = await fetch(`${rest}/rpc/apply_carrier_events`, {
                method: 'POST',
                headers: serviceHeaders(),
                body: JSON.stringify({ p_booking_id: b.id, p_carrier: carrier, p_events: events })
            });
            const out = await r.json();
            if (!r.ok) throw new Error(out.message || 'Could not save events');
            if (out.added) summary.updated++;
            summary.moved += out.moved || 0;
            if (out.moved) await customerUpdates([b.awb]);   // the carrier moved it to a new status: email when it is a chosen one
            perCarrier[carrier] = perCarrier[carrier] || { ok: 0, err: null };
            perCarrier[carrier].ok++;
        } catch (e) {
            const msg = String(e.message || e).slice(0, 300);
            summary.errors.push({ awb: b.awb, carrier, error: msg });
            perCarrier[carrier] = perCarrier[carrier] || { ok: 0, err: null };
            perCarrier[carrier].err = msg;
            await fetch(`${rest}/bookings?id=eq.${b.id}`, {
                method: 'PATCH',
                headers: { ...serviceHeaders(), Prefer: 'return=minimal' },
                body: JSON.stringify({ carrier, carrier_synced_at: new Date().toISOString(), carrier_error: msg })
            });
        }
    }

    async function syncOne(b) {
        const carrier = b.way.carrier;
        const conn = CONNECTORS[carrier];
        // a carrier that needs no key (Delhivery) works without an Integrations row; a row switched off stops it
        const row = rows[carrier] || (conn?.noKey ? { adapter: carrier, config: {}, active: true } : null);
        if (!conn?.fetchEvents || !row?.active) {
            summary.skipped++;
            return;
        }
        summary.checked++;
        const call = (endpoint, params) => callApi(carrier, endpoint, params, row);
        await save(b, carrier, conn, () => conn.fetchEvents({ call }, b.docket));
    }

    /** all 17TRACK shipments together. Our own AWB or load number is never sent: it cannot be known there, and may use the quota. */
    async function sync17() {
        if (!by17.length) return;
        const conn = CONNECTORS['17track'], row = rows['17track'];
        if (!row?.active) { summary.skipped += by17.length; return; }
        summary.checked += by17.length;
        const dockets = [...new Set(by17.map(b => b.docket))];
        const lr = await fetch(`${rest}/consolidations?mawb=in.(${dockets.map(d => encodeURIComponent(`"${d.replace(/["\\]/g, '')}"`)).join(',')})&select=mawb`, { headers: serviceHeaders() });
        const loads = new Set((lr.ok ? await lr.json() : []).map(l => l.mawb));
        const ours = (b) => b.docket.toUpperCase() === String(b.awb).toUpperCase() || loads.has(b.docket);
        const send = by17.filter(b => !ours(b));
        const got = send.length ? await conn.fetchMany({ call: (endpoint, params) => callApi('17track', endpoint, params, row) }, send.map(b => ({ number: b.docket, carrier: b.way.code }))) : new Map();
        for (let i = 0; i < by17.length; i += CONCURRENCY) await Promise.all(by17.slice(i, i + CONCURRENCY).map(b => save(b, '17track', conn, () => {
            if (ours(b)) throw new Error('This is our own number. Enter the tracking number the agent gave');
            const r = got.get(b.docket);
            if (r.error) throw new Error(r.error);
            return r.events;
        })));
    }

    await Promise.all([sync17(), (async () => {
        for (let i = 0; i < bookings.length; i += CONCURRENCY) await Promise.all(bookings.slice(i, i + CONCURRENCY).map(syncOne));
    })()]);

    // Health shown on the dashboard / Integrations page.
    await Promise.all(Object.entries(perCarrier).filter(([carrier]) => rows[carrier]?.id).map(([carrier, s]) => fetch(`${rest}/integrations?id=eq.${rows[carrier].id}`, {
        method: 'PATCH',
        headers: { ...serviceHeaders(), Prefer: 'return=minimal' },
        body: JSON.stringify({ last_sync_at: new Date().toISOString(), last_status: s.ok ? 'ok' : 'error', last_error: s.ok ? null : s.err })
    })));

    return { found: bookings.length + by17.length + summary.manual + summary.waiting, ...summary };
}
