import test from 'node:test';
import assert from 'node:assert/strict';
import { splitJourney } from '../api/_lib/customerJourney.js';

// 31216342: 3 boxes; box 1 handed to the delivery agent, boxes 2 and 3 still in transit
const events = () => [
    { status_code: 'BOOKED', event_at: '2026-12-12T13:45:00Z', location: 'ALFSLL' },
    { status_code: 'ASSIGNED_DELIVERY_AGENT', event_at: '2026-12-20T06:53:00Z', location: 'India', remark: 'Boxes 1 of 3 • Delivery agent: Delhivery / 324804593', pieces: [1] },
    { status_code: 'IN_TRANSIT', event_at: '2026-12-20T07:00:00Z', location: 'Muscat', pieces: [2, 3] }
];
const boxes = () => [
    { piece_no: 1, weight: 6.4, status_code: 'ASSIGNED_DELIVERY_AGENT' },
    { piece_no: 2, weight: 16.7, status_code: 'IN_TRANSIT' },
    { piece_no: 3, weight: 10.2, status_code: 'IN_TRANSIT' }
];
const b = { current_status_code: 'IN_TRANSIT', current_stage: 5, origin_city: 'Salalah', dest_city: 'Tiruvallur', delivery_agent: null };

test('boxes at one status: no split', () => {
    assert.equal(splitJourney(b, events(), boxes().map(x => ({ ...x, status_code: 'IN_TRANSIT' }))), null);
    assert.equal(splitJourney(b, events(), [boxes()[0]]), null);
});

test('moving separately: groups furthest first, step = the box furthest behind, box counts on the steps', () => {
    const s = splitJourney(b, events(), boxes(), { ALFSLL: 'Salalah' });
    assert.equal(s.status, 'Moving separately');
    assert.match(s.headline, /3 boxes are travelling separately: 1 box with our local delivery team, 2 boxes in transit/);
    assert.deepEqual(s.boxes.groups.map(g => [g.boxes, g.weight, g.step]), [[[1], 6.4, 'lastmile'], [[2, 3], 26.9, 'transit']]);
    assert.equal(s.journey.current.key, 'transit');
    const m = Object.fromEntries(s.journey.milestones.map(x => [x.key, x]));
    assert.equal(m.transit.boxes, 2);
    assert.equal(m.lastmile.boxes, 1);
    assert.equal(m.lastmile.ahead, true);
    assert.equal(m.lastmile.done, false);
    assert.deepEqual(m.lastmile.updates.map(u => [u.title, u.boxes]), [['With our local delivery team', [1]]]);
    // never the delivery agent or its docket
    assert.doesNotMatch(JSON.stringify(s), /Delhivery|324804593/);
});

test('partially delivered: one box delivered, the other two on their way', () => {
    const p = boxes(); p[0].status_code = 'DELIVERED';
    const ev = [...events(), { status_code: 'DELIVERED', event_at: '2026-12-21T10:00:00Z', location: 'Tiruvallur', pieces: [1] }];
    const s = splitJourney({ ...b, current_status_code: 'PARTIALLY_DELIVERED' }, ev, p);
    assert.equal(s.status, 'Partially delivered');
    assert.equal(s.headline, '1 of your 3 boxes has been delivered. The other 2 are on their way.');
    assert.equal(s.boxes.delivered, 1);
    assert.equal(s.journey.current.key, 'transit');
    assert.equal(s.journey.milestones.find(x => x.key === 'delivered').boxes, 1);
});

test('a hold on some boxes sits at the step those boxes had reached', () => {
    const p = boxes(); p[1].status_code = 'ON_HOLD'; p[2].status_code = 'ON_HOLD';
    const s = splitJourney(b, [...events(), { status_code: 'ON_HOLD', event_at: '2026-12-20T09:00:00Z', pieces: [2, 3] }], p);
    const held = s.boxes.groups.find(g => g.boxes.includes(2));
    assert.equal(held.step, 'transit');
    assert.equal(held.alert, true);
});
