// Run: node --test tests/
// Al-Jazeera Cargo + Cargo Track carriers, and the five customer steps the tracking site shows.
import test from 'node:test';
import assert from 'node:assert';
import CONNECTORS, { carrierForAgent } from '../api/_lib/integrations/connectors.js';
import { customerJourney, placeOf } from '../api/_lib/customerJourney.js';
import { buildEmail } from '../api/_lib/customerEmail.js';

const callWith = (reply) => async () => reply;

test('carriers are picked by agent name', () => {
    assert.equal(carrierForAgent('AL JAZEERA CARGO'), 'aljazeera');
    assert.equal(carrierForAgent('Al-Jazira Cargo LLC'), 'aljazeera');
    assert.equal(carrierForAgent('Cargo Track'), 'cargotrack');
    assert.equal(carrierForAgent('Eagle Freight'), 'cargotrack');
});

test('Al-Jazeera: booking, history and the current status, in UTC', async () => {
    const ev = await CONNECTORS.aljazeera.fetchEvents({ call: callWith([{
        invoice_number: 'MBL-01357', booking_date: '2026-11-20', origin: 'Salalah', destination: 'BUJUMBURA', destination_country: 'Burundi',
        status: 'Out for Delivery', updated_date: '2026-11-30T10:00:00', tracking_number: 'T1',
        status_history: [{ status: 'Departed in Transit', at: '2026-11-24T04:00:00' }] }]) }, 'MBL-01357');
    assert.equal(ev.length, 3);
    assert.equal(ev[0].description, 'Booked with Al-Jazeera Cargo');
    assert.equal(ev[1].at, '2026-11-24T04:00:00.000Z');
    assert.equal(ev[2].code, 'OUT_FOR_DELIVERY');
    assert.equal(ev[2].location, 'BUJUMBURA, Burundi');
    await assert.rejects(CONNECTORS.aljazeera.fetchEvents({ call: callWith([]) }, 'X'), /does not know invoice/);
});

test('Cargo Track: India time, delivered kept after out-for-delivery, no address as a place', async () => {
    const ev = await CONNECTORS.cargotrack.fetchEvents({ call: callWith({ status: true, current_status: {
        lr_no: 'CT18479', company: 'Eagle Freight', sending_date: '11/20/2026', received_date: '2026-11-22 09:30:00',
        out_for_delivery: '2026-11-23 10:00:00', delivered: '2026-11-23 09:00:00', receiver_address: '12 Main Road, Kannur' } }) }, 'CT18479');
    assert.deepEqual(ev.map(e => e.code), [null, 'ARRIVED_DEST_HUB', 'OUT_FOR_DELIVERY', 'DELIVERED']);
    assert.equal(ev[1].at, '2026-11-22T04:00:00.000Z');                          // 09:30 IST
    assert.ok(ev[3].at > ev[2].at);
    assert.equal(ev[3].location, null);
    assert.match(ev[3].remark, /Kannur/);
});

test('customer journey: five steps, each once, internal steps hidden', () => {
    const j = customerJourney(
        { current_status_code: 'IN_TRANSIT', current_stage: 5, booked_at: '2026-11-20T08:00:00Z', origin_city: 'Salalah', dest_city: 'Bujumbura' },
        [{ status_code: 'BOOKED', location: 'ALFSLL', event_at: '2026-11-20T08:00:00Z' },
         { status_code: 'RECEIVED_BRANCH', location: 'ALFSLL', event_at: '2026-11-20T09:00:00Z' },
         { status_code: 'SORTING', location: 'Global', event_at: '2026-11-21T09:00:00Z' },
         { status_code: 'CONSOLIDATED', location: 'ALFSLL', event_at: '2026-11-21T10:00:00Z' },
         { status_code: 'IN_TRANSIT', location: 'DUBAI', event_at: '2026-11-24T04:00:00Z' },
         { status_code: 'DEPARTED_ORIGIN', location: 'MUSCAT', event_at: '2026-11-23T22:00:00Z' }],
        { ALFSLL: 'Salalah' });
    assert.deepEqual(j.milestones.map(m => m.title), ['Booked', 'Origin', 'In transit', 'Last mile', 'Delivered']);
    assert.equal(j.stage, 3);
    assert.deepEqual(j.milestones.map(m => m.done), [true, true, true, false, false]);
    assert.equal(j.milestones[0].place, 'Salalah');                             // branch code -> town
    assert.equal(j.milestones[2].place, 'Muscat');                              // first time in transit, title case
    assert.equal(j.milestones[2].at, '2026-11-23T22:00:00Z');
    assert.equal(j.milestones[3].at, null);
    const text = JSON.stringify(j);
    assert.ok(!/ALFSLL|SORTING|CONSOLIDATED|Global/.test(text));
});

test('customer journey: a scan recorded by our branch never places a later step in that branch', () => {
    const j = customerJourney({ current_status_code: 'ARRIVED_DEST_HUB', current_stage: 6, origin_city: 'Salalah', dest_city: 'Bujumbura' },
        [{ status_code: 'ARRIVED_DEST_HUB', location: 'ALFSLL', event_at: '2026-12-01T05:41:00Z' }], { ALFSLL: 'Salalah' });
    assert.equal(j.current.key, 'lastmile');
    assert.equal(j.milestones[3].place, 'Bujumbura');
});

test('customer journey: problems show as one calm notice; out for delivery gets its own line', () => {
    const hold = customerJourney({ current_status_code: 'CUSTOMS_HOLD', current_stage: null }, [{ status_code: 'IMPORT_CUSTOMS', event_at: '2026-11-29T08:00:00Z' }]);
    assert.equal(hold.notice.title, 'With customs');
    assert.equal(hold.current.key, 'transit');
    const ofd = customerJourney({ current_status_code: 'OUT_FOR_DELIVERY', current_stage: 7 }, []);
    assert.match(ofd.headline, /on its way to your door/);
    const done = customerJourney({ current_status_code: 'REVIEWED', current_stage: 9, delivered_at: '2026-11-18T12:30:00Z' }, []);
    assert.equal(done.stage, 5);
    assert.equal(done.milestones[4].at, '2026-11-18T12:30:00Z');
});

test('placeOf: codes and "Global" vanish, real places stay', () => {
    assert.equal(placeOf('Global'), null);
    assert.equal(placeOf('ALF123'), null);
    assert.equal(placeOf('Kochi'), 'Kochi');
    assert.equal(placeOf('BUJUMBURA, BURUNDI'), 'Bujumbura, Burundi');
    assert.equal(placeOf('ALFSLL', { ALFSLL: 'Salalah' }, false), null);
});

test('customer emails link to the tracking site, never the ERP', () => {
    const m = buildEmail({ awb: '311000045', shipper: 'Ali' }, 'BOOKED');
    assert.match(m.html, /https:\/\/track-alf\.vercel\.app\/t\/311000045/);
    assert.ok(!m.html.includes('alf-erp'));
});

test('customer journey: each step carries its own updates in plain words, internal ones hidden', () => {
    const j = customerJourney({ current_status_code: 'CUSTOMS_HOLD' }, [
        { status_code: 'BOOKED', location: 'ALFSLL', event_at: '2026-11-20T08:00:00Z' },
        { status_code: 'PICKUP_ASSIGNED', location: 'ALFSLL', event_at: '2026-11-20T08:30:00Z' },
        { status_code: 'RECEIVED_BRANCH', location: 'ALFSLL', event_at: '2026-11-20T09:00:00Z' },
        { status_code: 'SORTING', location: 'Global', event_at: '2026-11-21T09:00:00Z' },
        { status_code: 'CONSOLIDATED', location: 'ALFSLL', event_at: '2026-11-21T10:00:00Z' },
        { status_code: 'DEPARTED_ORIGIN', location: 'MUSCAT', event_at: '2026-11-23T22:00:00Z' },
        { status_code: 'IMPORT_CUSTOMS', location: 'KOCHI', event_at: '2026-11-25T08:00:00Z' },
        { status_code: 'CUSTOMS_HOLD', location: 'ALFSLL', event_at: '2026-11-26T08:00:00Z' }], { ALFSLL: 'Salalah' });
    const by = Object.fromEntries(j.milestones.map(m => [m.key, m.updates.map(u => u.title)]));
    assert.deepEqual(by.booked, ['Booking confirmed']);
    assert.deepEqual(by.origin, ['Received at our branch', 'Packed and prepared for shipping']);   // sorting + consolidation: once
    assert.deepEqual(by.transit, ['Departed', 'In customs clearance', 'Held for a customs check']);
    assert.deepEqual(by.lastmile, []);
    const hold = j.milestones[2].updates[2];
    assert.equal(hold.alert, true);
    assert.equal(hold.place, null);                                             // our branch recorded it: no place
    assert.ok(!/ALFSLL|Global|PICKUP|Pickup/.test(JSON.stringify(j)));
});

test('carrier place names are cleaned for customers', () => {
    assert.equal(placeOf('Muscat GW'), 'Muscat');
    assert.equal(placeOf('Muscat - OM'), 'Muscat');
    assert.equal(placeOf('Chiplun_Walope_D (Maharashtra)'), 'Chiplun');
    assert.equal(placeOf('BathaBorder GW'), 'Batha Border');
    assert.equal(placeOf('Kochi Hub'), 'Kochi');
    assert.equal(placeOf('BUJUMBURA, Burundi'), 'Bujumbura, Burundi');
    assert.equal(placeOf('Dubai, UAE'), 'Dubai, UAE');
    assert.equal(placeOf('GW'), null);
});

test('ERP tracking API: with TRACK_KEY set, only the tracking site (same key) gets an answer', async () => {
    const { default: track } = await import('../api/_routes/track.js');
    const out = () => { const r = { code: 0, body: null, headers: {} }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; r.setHeader = (k, v) => { r.headers[k] = v; }; return r; };
    process.env.TRACK_KEY = 'k'.repeat(40);
    try {
        let r = out(); await track({ method: 'GET', query: { awb: '1' }, headers: {} }, r);
        assert.equal(r.code, 404);
        r = out(); await track({ method: 'GET', query: { awb: '1' }, headers: { 'x-track-key': 'wrong' } }, r);
        assert.equal(r.code, 404);
        globalThis.fetch = async () => ({ ok: true, json: async () => [] });
        r = out(); await track({ method: 'GET', query: { awb: '1' }, headers: { 'x-track-key': 'k'.repeat(40) } }, r);
        assert.equal(r.code, 404);
        assert.match(r.body.error, /No shipment found/);                          // got through to the lookup
    } finally { delete process.env.TRACK_KEY; }
});

test('tracking shows the Al-Farha Online order date, not the day the order reached the ERP', async () => {
    const { bookedDay, withOrderDate } = await import('../api/_lib/customerJourney.js');
    const b = { booked_at: '2026-12-02T06:59:07Z', order_date: '2026-08-23' };
    assert.equal(bookedDay(b), '2026-08-23');
    assert.equal(bookedDay({ booked_at: '2026-12-02T06:59:07Z', order_date: '2026-12-02' }), null);   // same day: keep the exact time
    assert.equal(bookedDay({ booked_at: '2026-12-02T06:59:07Z' }), null);                             // booked in the ERP
    assert.equal(bookedDay({ booked_at: '2026-12-02T06:59:07Z', order_date: 'soon' }), null);
    const j = { milestones: [
        { key: 'booked', at: '2026-12-02T06:59:07Z', updates: [{ title: 'Booking confirmed', at: '2026-12-02T06:59:07Z' }] },
        { key: 'delivered', at: '2026-10-02T00:32:00Z', updates: [] }] };
    const out = withOrderDate(j, b);
    assert.equal(out.milestones[0].at, '2026-08-23');
    assert.equal(out.milestones[0].updates[0].at, '2026-08-23');
    assert.equal(out.milestones[1].at, '2026-10-02T00:32:00Z');                                      // other steps untouched
    assert.equal(withOrderDate(j, { booked_at: '2026-12-02T06:59:07Z' }), j);
});
