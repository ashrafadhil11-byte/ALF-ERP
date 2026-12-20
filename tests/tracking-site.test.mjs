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
    assert.equal(ev[0].description, 'Record Created with Al-Jazeera Cargo');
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
    assert.equal(j.milestones[2].place, 'Dubai');                               // the step it is in: its latest scan, title case
    assert.equal(j.milestones[2].at, '2026-11-24T04:00:00Z');
    assert.equal(j.milestones[1].place, 'Salalah');                             // a step it has passed: when it got there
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

test('customer journey: In Transit to Hub shows with our hub town; agents, carriers and notes never show', async () => {
    const { customerJourney, tidyPlace } = await import('../api/_lib/customerJourney.js');
    const b = { current_status_code: 'CARRIER_COLLECTED', current_stage: 4, origin_city: 'Duqm', dest_city: 'Rabigh', fwd_agent: 'SMSA', delivery_agent: 'Eagle Freight Express MCT' };
    const j = customerJourney(b, [
        { status_code: 'RECEIVED_BRANCH', location: 'Duqm, OM', event_at: '2026-11-30T08:48:00Z' },
        { status_code: 'OUTBOUND_HUB', location: 'Duqm, OM', remark: 'To: Muscat', event_at: '2026-12-02T02:00:00Z' },
        { status_code: 'ASSIGNED_TO_AGENT', location: 'Oman', remark: 'Agent: SMSA / 291755885323', event_at: '2026-12-02T08:54:00Z' },
        { status_code: 'CARRIER_COLLECTED', location: 'SMSA Sorting Facility Muscat', remark: 'Collected by SMSA Express • SMSA', event_at: '2026-12-02T12:00:00Z' },
        { status_code: null, location: 'Muscat', remark: 'Record Created with SMSA Express', event_at: '2026-12-02T11:00:00Z' }
    ]);
    const origin = j.milestones[1], transit = j.milestones[2];
    assert.deepEqual(origin.updates.map(u => u.title), ['Received at our branch', 'On its way to our Muscat hub', 'Prepared for departure']);
    assert.equal(origin.updates[0].place, 'Duqm');                                  // "Duqm, OM" cleaned
    assert.deepEqual(transit.updates.map(u => u.title), ['Arrived at sorting hub']);
    assert.equal(transit.updates[0].place, 'Muscat');                              // carrier name taken out of the place
    assert.equal(j.stage, 3);
    const all = JSON.stringify(j);
    for (const bad of ['SMSA', 'Eagle', '291755885323', 'Agent', 'Record Created', 'Collected by']) assert.ok(!all.includes(bad), bad);
    assert.equal(tidyPlace('Duqm, OM'), 'Duqm');
    // a place naming this shipment's agent is dropped
    const k = customerJourney(b, [{ status_code: 'ARRIVED_DEST_HUB', location: 'Eagle Freight Hub', event_at: '2026-12-05T00:00:00Z' }]);
    assert.ok(!JSON.stringify(k).includes('Eagle'));
    // "To:" notes with anything but a town are ignored
    const m = customerJourney(b, [{ status_code: 'OUTBOUND_HUB', location: 'Duqm', remark: 'To: Muscat via SMSA 12345', event_at: '2026-12-02T02:00:00Z' }]);
    assert.equal(m.milestones[1].updates[0].title, 'On its way to our hub');
});

test('carrier updates: first records are "Record Created with", the first pick-up scan is "Collected by" (forwarding leg only)', async () => {
    const { tidyCarrierEvents } = await import('../api/_lib/integrations/connectors.js');
    const ev = [
        { at: '2026-12-01T01:00:00Z', description: 'Shipment information received', code: null },
        { at: '2026-12-01T02:00:00Z', description: 'Not received yet from shipper', code: null },
        { at: '2026-12-01T03:00:00Z', description: 'Shipment Received at SMSA Sorting Facility', location: 'Muscat', code: null },
        { at: '2026-12-01T04:00:00Z', description: 'Shipment Received at SMSA Sorting Facility', code: null },
        { at: '2026-12-01T05:00:00Z', description: 'Delivered', code: 'DELIVERED' }
    ];
    const out = tidyCarrierEvents(ev, 'SMSA Express', true).map(e => [e.description, e.code]);
    assert.deepEqual(out, [
        ['Record Created with SMSA Express', null], ['Record Created with SMSA Express', null],
        ['Collected by SMSA Express', 'CARRIER_COLLECTED'], ['Shipment Received at SMSA Sorting Facility', null], ['Delivered', 'DELIVERED']]);
    const last = tidyCarrierEvents(ev, 'Cargo Track', false);                       // last-mile partner: no "collected" step
    assert.ok(!last.some(e => e.code === 'CARRIER_COLLECTED'));
    assert.equal(last[0].description, 'Record Created with Cargo Track');
});

test('customer emails never name the forwarding or delivery agent, or show internal status names', async () => {
    const { buildEmail, wording } = await import('../api/_lib/customerEmail.js');
    const b = { awb: '0650105', shipper: 'Sajidali', consignee: 'Sakthivel', dest_city: 'Rabigh', dest_country: 'Saudi Arabia', pieces: 1, weight: 28.4,
        delivery_agent: 'Eagle Freight Express MCT', delivery_docket: 'LR998877', fwd_agent: 'SMSA', fwd_docket: '291755885323', status_label: 'Assigned Forwarding Agent' };
    for (const code of ['ASSIGNED_DELIVERY_AGENT', 'OUT_FOR_DELIVERY', 'HANDED_TO_AGENT', 'CARRIER_COLLECTED', 'ASSIGNED_TO_AGENT']) {
        const m = buildEmail(b, code);
        const text = JSON.stringify(m);
        for (const bad of ['Eagle', 'LR998877', 'SMSA', '291755885323', 'Forwarding Agent']) assert.ok(!text.includes(bad), `${code}: ${bad}`);
    }
    assert.equal(wording('ASSIGNED_TO_AGENT', b)[0], 'Your shipment has moved on');
});

test('carrier updates reach customers in our own words; internal ones and carrier text never show', async () => {
    const { carrierSay } = await import('../api/_lib/customerJourney.js');
    const b = { awb: 'X1', current_status_code: 'OUT_FOR_DELIVERY', current_stage: 7, booked_at: '2026-11-01T08:00:00Z', fwd_agent: 'DHL EXPRESS', dest_city: 'London' };
    const C = (status, location, event_at, status_code = null) => ({ source: 'carrier_api', status, location, event_at, status_code });
    const ev = [
        { status_code: 'BOOKED', status: 'Shipment Booked', source: 'system', event_at: '2026-11-01T08:00:00Z' },
        { status_code: 'HANDED_TO_AGENT', status: 'Handed to Forwarding Agent', source: 'scan', event_at: '2026-11-02T08:00:00Z' },
        C('Record Created with DHL', 'SALALAH - OMAN', '2026-11-02T09:00:00Z'),
        C('Collected by DHL', 'SALALAH - OMAN', '2026-11-02T10:00:00Z', 'CARRIER_COLLECTED'),
        C('Shipment has departed from a DHL facility SALALAH - OMAN', 'SALALAH - OMAN', '2026-11-02T19:00:00Z'),
        C('Processed at DUBAI - UNITED ARAB EMIRATES', 'DUBAI - UNITED ARAB EMIRATES', '2026-11-03T01:00:00Z'),
        C('Clearance Event', 'LONDON - UK', '2026-11-04T01:00:00Z'),
        C('Clearance Event', 'LONDON - UK', '2026-11-04T02:00:00Z'),
        C('Customer Contacted - Delivery Address Updated', 'SMSA Network', '2026-11-04T03:00:00Z'),
        C('Clearance processing complete at LONDON - UK', 'LONDON - UK', '2026-11-04T05:00:00Z'),
        C('Arrived at DHL Delivery Facility  EAST HAM - UK', 'EAST HAM - UK', '2026-11-04T09:00:00Z'),
        C('Shipment is out with courier for delivery', 'EAST HAM - UK', '2026-11-04T10:00:00Z', 'OUT_FOR_DELIVERY')
    ];
    const j = customerJourney(b, ev);
    const by = Object.fromEntries(j.milestones.map(m => [m.key, m.updates.map(u => u.title)]));
    assert.deepEqual(by.transit, ['Handed over for the flight', 'Arrived at sorting hub', 'Departed the hub', 'Processed at a sorting hub', 'In customs clearance', 'Cleared customs']);
    assert.deepEqual(by.lastmile, ['Arrived at the delivery hub', 'Out for delivery']);
    const text = JSON.stringify(j);
    for (const bad of ['DHL', 'Record Created', 'Clearance Event', 'Customer Contacted', 'SMSA']) assert.ok(!text.includes(bad), bad);
    // a few carrier texts from the field
    assert.equal(carrierSay('Shipment Is Not Received Yet From Shipper - When Shipment Received'), null);
    assert.equal(carrierSay('Sent to the delivery partner (EAGLE FREIGHT EXPRESS MCT)').say, 'With our local delivery team');
    assert.equal(carrierSay('Shipment Arrived  SMSA Branch  X   -  Customer Must Collect it Within 5 Days Before Returning To Shipper').say, 'Ready for collection at the local branch');
    assert.equal(carrierSay('Attempted Delivery - Consignee Mobile Off').alert, true);
    assert.equal(carrierSay('On hold awaiting for payment of shipment related fees').say, 'On hold until import duties are paid');
    assert.equal(carrierSay('Under processing at operations facility').say, 'Processed at a sorting hub');
    assert.equal(carrierSay('Shipment Departed Origin Country').say, 'Departed on its international journey');
});

test('hub arrivals say sorting / transit / destination hub by country, and the same arrival shows once', async () => {
    const { countryOf } = await import('../api/_lib/customerJourney.js');
    const b = { current_status_code: 'IMPORT_CLEARED', current_stage: 6, origin_country: 'Oman', dest_country: 'Saudi Arabia', fwd_agent: 'SMSA' };
    const C = (status, location, event_at) => ({ source: 'carrier_api', status, location, event_at, status_code: null });
    const j = customerJourney(b, [
        { status_code: 'HANDED_TO_AGENT', status: 'Handed to Forwarding Agent', source: 'scan', location: 'Muscat - OM', event_at: '2026-11-18T09:29:00Z' },
        C('Shipment Picked up from the shipper', 'Muscat St', '2026-11-18T10:00:00Z'),
        C('Shipment Received at SMSA Sorting Facility', 'Muscat GW', '2026-11-18T14:23:00Z'),
        C('Shipment Departed Origin Country', 'Muscat GW', '2026-11-18T14:24:00Z'),
        C('Shipment Received at SMSA Sorting Facility', 'Jafza Hub', '2026-11-19T11:38:00Z'),
        C('Shipment Departed Origin Country', 'Dubai', '2026-11-19T20:24:00Z'),
        C('Shipment Received at SMSA Sorting Facility', 'Riyadh', '2026-11-22T04:01:00Z')
    ]);
    assert.deepEqual(j.milestones[2].updates.map(u => u.title), ['Handed over for the flight', 'Arrived at sorting hub', 'Departed on its international journey',
        'Arrived at transit hub', 'Departed the transit hub', 'Arrived at destination hub']);
    assert.equal(countryOf('BathaBorder GW'), 'saudi arabia');
    assert.equal(countryOf('Gurgaon Tauru GW (Haryana)'), 'india');
    assert.equal(countryOf('DUBAI - UNITED ARAB EMIRATES'), 'united arab emirates');
    assert.equal(countryOf('Somewhere'), null);
});
