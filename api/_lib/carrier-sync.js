// File: api/_lib/carrier-sync.js — pulls tracking from carriers and updates shipments.
// Which shipments: not archived, not closed, with a forwarding docket ("Assigned Forwarding Agent") or a delivery docket
// ("Assigned Delivery Agent"). The delivery agent's docket wins once set (the last-mile leg, e.g. Delhivery in India).
// Which carrier: carrierForAgent(agent) in connectors.js.
import CONNECTORS, { carrierForAgent, tidyCarrierEvents } from './integrations/connectors.js';
import { callApi } from './integrations/http.js';
import { serviceHeaders } from './auth.js';
import { customerUpdates } from './customerEmail.js';

const CLOSED = ['DELIVERED', 'REVIEW_REQUESTED', 'REVIEWED', 'CANCELLED', 'RETURNED_TO_SHIPPER'];
const CONCURRENCY = 4;

/**
 * @param opts.awb    sync just this AWB
 * @param opts.branch only this branch (non-admin "Sync now")
 * @param opts.limit  max shipments per run (oldest-synced first)
 */
export async function runCarrierSync({ awb, branch, limit = 40 } = {}) {
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    const filters = ['archived=is.false', 'or=(fwd_docket.not.is.null,delivery_docket.not.is.null)', `current_status_code=not.in.(${CLOSED.join(',')})`];
    if (awb) filters.push(`awb=eq.${encodeURIComponent(awb)}`);
    if (branch) filters.push(`branch_code=eq.${encodeURIComponent(branch)}`);
    const br = await fetch(`${rest}/bookings?${filters.join('&')}&select=id,awb,fwd_agent,fwd_docket,delivery_agent,delivery_docket&order=carrier_synced_at.asc.nullsfirst&limit=${limit}`, { headers: serviceHeaders() });
    const bookings = br.ok ? await br.json() : [];

    // One Integrations lookup for all carriers.
    const ir = await fetch(`${rest}/integrations?kind=eq.carrier&select=*`, { headers: serviceHeaders() });
    const rows = Object.fromEntries((ir.ok ? await ir.json() : []).map(r => [r.adapter, r]));

    const summary = { checked: 0, updated: 0, moved: 0, skipped: 0, errors: [] };
    const perCarrier = {};

    async function syncOne(b) {
        const lastMile = Boolean(String(b.delivery_docket || '').trim());
        const agent = lastMile ? b.delivery_agent : b.fwd_agent;
        const docket = lastMile ? b.delivery_docket : b.fwd_docket;
        const carrier = carrierForAgent(agent);
        const conn = CONNECTORS[carrier];
        // a carrier that needs no key (Delhivery) works without an Integrations row; a row switched off stops it
        const row = rows[carrier] || (conn?.noKey ? { adapter: carrier, config: {}, active: true } : null);
        if (!conn?.fetchEvents || !row?.active) {
            summary.skipped++;
            return;
        }
        summary.checked++;
        try {
            const call = (endpoint, params) => callApi(carrier, endpoint, params, row);
            // the carrier's first updates in our words: "Record Created with ...", "Collected by ..." (forwarding leg only)
            const name = String(conn.label || carrier).replace(/\s*\(.*$/, '').replace(/\s+B2B$/i, '');
            const events = tidyCarrierEvents(await conn.fetchEvents({ call }, String(docket).trim()), name, !lastMile);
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

    for (let i = 0; i < bookings.length; i += CONCURRENCY) {
        await Promise.all(bookings.slice(i, i + CONCURRENCY).map(syncOne));
    }

    // Health shown on the dashboard / Integrations page.
    await Promise.all(Object.entries(perCarrier).filter(([carrier]) => rows[carrier]?.id).map(([carrier, s]) => fetch(`${rest}/integrations?id=eq.${rows[carrier].id}`, {
        method: 'PATCH',
        headers: { ...serviceHeaders(), Prefer: 'return=minimal' },
        body: JSON.stringify({ last_sync_at: new Date().toISOString(), last_status: s.ok ? 'ok' : 'error', last_error: s.ok ? null : s.err })
    })));

    return { found: bookings.length, ...summary };
}
