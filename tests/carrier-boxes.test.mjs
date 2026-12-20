// Run: node --test tests/
// DHL tracks each piece: its scans are matched to our boxes (0620407: 2 pieces held in Denver, 1 piece via Canada).
import test from 'node:test';
import assert from 'node:assert';
import CONNECTORS, { matchCarrierPieces } from '../api/_lib/integrations/connectors.js';
import { runCarrierSync } from '../api/_lib/carrier-sync.js';

process.env.SUPABASE_URL = 'https://x.supabase.co';
const P1 = 'JD014600012928995870', P2 = 'JD014600012928995871', P3 = 'JD014600012928995872';
const dhlReply = { shipments: [{ details: { pieceIds: [P2, P3, P1] }, events: [
    { timestamp: '2026-12-16T15:52:00+04:00', description: 'Shipment picked up', pieceIds: [P1, P2, P3], location: { address: { addressLocality: 'MUSCAT - OMAN' } } },
    { timestamp: '2026-12-16T09:27:00-05:00', description: 'Customs clearance status updated. Note - The Customs clearance process may start while the shipment is in transit to the destination.' },
    { timestamp: '2026-12-18T09:23:00-07:00', description: 'On hold awaiting for payment of shipment related fees', pieceIds: [P2, P3], location: { address: { addressLocality: 'DENVER - Colorado - USA' } } },
    { timestamp: '2026-12-19T08:02:00-05:00', description: 'Clearance processing complete at CINCINNATI HUB - USA', pieceIds: [P1] }
] }] };

test('DHL: each scan keeps its piece IDs; the shipment lists every piece', async () => {
    const ev = await CONNECTORS.dhl.fetchEvents({ call: async () => dhlReply }, '6422861141');
    assert.deepEqual(ev.pieceIds, [P2, P3, P1]);
    assert.deepEqual(ev.map(e => e.carrierPieces.length), [3, 0, 2, 1]);
    assert.deepEqual(ev.map(e => e.code), [null, 'CUSTOMS_DOCS_UPDATED', 'ON_HOLD', 'IMPORT_CLEARED']);
});

test('pieces → boxes: kept links stay, new pieces fill the free boxes, counts must match', () => {
    const boxes = [{ piece_no: 1 }, { piece_no: 2 }, { piece_no: 3 }];
    assert.deepEqual(matchCarrierPieces([P2, P3, P1], boxes).map, { [P2]: 1, [P3]: 2, [P1]: 3 });
    const kept = matchCarrierPieces([P2, P3, P1], [{ piece_no: 1, carrier_piece_id: P1 }, { piece_no: 2 }, { piece_no: 3 }]);
    assert.deepEqual([kept.map, kept.assign], [{ [P1]: 1, [P2]: 2, [P3]: 3 }, [{ piece_no: 2, carrier_piece_id: P2 }, { piece_no: 3, carrier_piece_id: P3 }]]);
    assert.equal(matchCarrierPieces([P1, P2], boxes), null);            // DHL has 2 pieces, we have 3 boxes: whole shipment
    assert.equal(matchCarrierPieces([P1], [{ piece_no: 1 }]), null);    // one box: nothing to split
});

test('sync: DHL scans are sent with our box numbers; new links saved; whole-shipment scans have none', async () => {
    const calls = [];
    globalThis.fetch = async (u, opts = {}) => {
        const url = decodeURIComponent(String(u));
        calls.push({ url, opts });
        const json = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
        if (url.includes('/rest/v1/bookings?archived')) return json(url.includes('eq.RETURNED_TO_SHIPPER') ? [] : [{ id: 'b1', awb: '0620407', fwd_agent: 'DHL Express', fwd_docket: '6422861141' }]);
        if (url.includes('/rest/v1/integrations?kind=eq.carrier')) return json([{ id: 'i1', adapter: 'dhl', kind: 'carrier', active: true, secret: { api_key: 'k' }, config: {} }]);
        if (url.includes('/rest/v1/booking_pieces?booking_id=eq.b1&select')) return json([{ piece_no: 1, carrier_piece_id: null }, { piece_no: 2, carrier_piece_id: null }, { piece_no: 3, carrier_piece_id: null }]);
        if (url.includes('api-eu.dhl.com')) return json(dhlReply);
        if (url.includes('rpc/apply_carrier_events')) return json({ added: 4, moved: 2 });
        return json([]);
    };
    const r = await runCarrierSync();
    assert.deepEqual([r.checked, r.errors], [1, []]);
    const ev = JSON.parse(calls.find(c => c.url.includes('apply_carrier_events')).opts.body).p_events;
    assert.deepEqual(ev.map(e => e.pieces || null), [[3, 1, 2], null, [1, 2], [3]]);
    assert.equal(ev[0].code, 'CARRIER_COLLECTED');
    assert.ok(ev.every(e => !('carrierPieces' in e)));
    const links = calls.filter(c => c.opts.method === 'PATCH' && c.url.includes('booking_pieces')).map(c => [c.url.match(/piece_no=eq\.(\d)/)[1], JSON.parse(c.opts.body).carrier_piece_id]);
    assert.deepEqual(links.sort(), [['1', P2], ['2', P3], ['3', P1]]);
});

test('DHL: arriving at the shipment\'s destination facility is "Arrived at Destination Hub"', async () => {
    const ev = await CONNECTORS.dhl.fetchEvents({ call: async () => ({ shipments: [{ destination: { address: { addressLocality: 'DENVER - Colorado - USA' } }, events: [
        { timestamp: '2026-12-18T08:08:00-07:00', description: 'Arrived at DHL Sort Facility DENVER - USA', location: { address: { addressLocality: 'DENVER - Colorado - USA' } } },
        { timestamp: '2026-12-18T01:05:00-05:00', description: 'Arrived at DHL Sort Facility CINCINNATI HUB - USA', location: { address: { addressLocality: 'CINCINNATI HUB - Ohio - USA' } } }
    ] }] }) }, '6422861141');
    assert.deepEqual(ev.map(e => e.code), ['ARRIVED_DEST_HUB', null]);
});

test('journey: the fee hold sits in Last mile in our words; the other box\'s later scans stay in transit', async () => {
    const { splitJourney } = await import('../api/_lib/customerJourney.js');
    const b = { awb: '0620407', current_status_code: 'ON_HOLD', current_stage: 6, booked_at: '2026-12-09T13:22:00Z', dest_country: 'United States' };
    const ev = (at, code, status, location, pieces, remark) => ({ event_at: at, status_code: code, status, location, pieces, remark: remark || 'DHL', source: 'carrier_api' });
    const events = [
        ev('2026-12-16T17:25:00Z', 'IN_TRANSIT', 'In Transit', 'MUSCAT - OMAN', null, 'Shipment has departed • DHL'),
        ev('2026-12-18T15:08:00Z', 'ARRIVED_DEST_HUB', 'Arrived at Destination Hub', 'DENVER - Colorado - USA', [1, 2], 'Arrived at DHL Sort Facility DENVER - USA • DHL'),
        ev('2026-12-18T16:23:00Z', 'ON_HOLD', 'On Hold', 'DENVER - Colorado - USA', [1, 2], 'On hold awaiting for payment of shipment related fees • DHL'),
        ev('2026-12-19T06:07:00Z', null, 'Arrived at DHL Sort Facility CINCINNATI HUB - USA', 'CINCINNATI HUB - Ohio - USA', [3]),
        ev('2026-12-19T13:02:00Z', 'IMPORT_CLEARED', 'Import Customs Cleared', 'CINCINNATI HUB - Ohio - USA', [3], 'Clearance processing complete • DHL')
    ];
    const pieces = [{ piece_no: 1, weight: 20.8, status_code: 'ON_HOLD' }, { piece_no: 2, weight: 20.8, status_code: 'ON_HOLD' }, { piece_no: 3, weight: 10.8, status_code: 'IMPORT_CLEARED' }];
    const s = splitJourney(b, events, pieces);
    const g = s.boxes.groups;
    assert.deepEqual(g.map(x => [x.boxes, x.step, x.title]), [[[1, 2], 'lastmile', 'On hold until import duties are paid'], [[3], 'transit', 'Cleared customs']]);
    const ms = Object.fromEntries(s.journey.milestones.map(m => [m.key, m]));
    assert.deepEqual(ms.lastmile.updates.map(u => [u.title, u.boxes]), [['Arrived at the delivery hub', [1, 2]], ['On hold until import duties are paid', [1, 2]]]);
    assert.ok(ms.transit.updates.some(u => u.boxes?.join() === '3' && /Cincinnati/i.test(u.place || '')));
    assert.deepEqual([ms.lastmile.boxes, ms.transit.boxes], [2, 1]);
});
